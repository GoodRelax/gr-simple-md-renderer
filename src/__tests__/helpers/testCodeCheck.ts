// Spec: 5.16.8, AT-TCD-01, AT-TCD-02, AT-TCD-03, AT-TCD-04, AT-TCD-05, AT-TCD-06, AT-TCD-08.
import { parseAst } from "vite";
import { isTestCallee, nameText } from "../../../tools/testIds.mjs";
import { commentLines, extractComments, judgeComment, literalRanges, maskRanges, segmentsOf, specIdExists } from "./commentCheck.ts";
import type { collectSpecIds } from "./commentCheck.ts";

// Section: items and forms

/** Spec: 5.16.8. */
export const TEST_CODE_ITEMS = ["name", "parent", "always-true", "not-awaited", "one-read", "fixed-wait", "restated"] as const;

export type TestCodeItem = (typeof TEST_CODE_ITEMS)[number];
export type Finding = { line: number; item: TestCodeItem; reason: string };

type Known = ReturnType<typeof collectSpecIds>;
type Node = { type: string; start: number; end: number; [key: string]: unknown };
type Comment = { first: number; last: number; isOwnLine: boolean; text: string; kinds: string[] };

const SPEC_ID = /\b(?:INV|CON|SC|FS|OS|AT|PRT)(?:-[A-Za-z0-9]+)+/g;
const SECTION = /(?<![\w.-])(?:\d+(?:\.\d+)+|\d+-[a-z])(?![\w-])/g;
const CITED_SECTION = /\bspec (\d+(?:\.\d+)+|\d+-[a-z])(?![\w-])/g;
// Why: "(performance)" picks the timed tests of tools/e2ePerf.mjs, and a range such as AT-SSM-03..06a is one ID.
const HEAD_WORDS = /\.\.\d+[a-z]*|\((?:performance|\d{1,2}|[a-z]{1,3}|[a-z]-\d{1,2}|step \d{1,2})\)|\b(?:and|to|spec|steps?|\d{1,2})\b/g;
const SHOULD = /(?:^|\s)should\s+(.*)$/s;
const ADVERBS = /^(?:(?:not|never|only|still|also|always)\s+)+/;
const VERB = /^[a-z]+(?:-[a-z]+)*(?![\w'])/;
const NO_VERBS = new Set(["a", "an", "the", "it", "its", "each", "every", "all", "any", "no", "one", "this", "that", "when", "while", "after", "for", "in", "on", "at", "of", "with"]);

// Why: These numbers of the page are never below 0, so a check of ">= 0" says nothing about them.
const NEVER_NEGATIVE = new Set(["length", "size", "duration", "scrollTop", "scrollLeft", "scrollWidth", "scrollHeight", "childElementCount", "offsetWidth", "offsetHeight", "clientWidth", "clientHeight"]);

// Why: The specs quote a test name in Japanese brackets behind the file name in backticks, and this file stays ASCII.
const QUOTED_TESTS = /`([\w.]+\.(?:e2e\.js|test\.ts))`[^|`\u3002\u300c]{0,12}((?:\u300c[^\u300d]+\u300d)+)/g;

const PAGE_MATCHERS = new Set(
  ("toBeAttached toBeChecked toBeDisabled toBeEditable toBeEmpty toBeEnabled toBeFocused toBeHidden toBeInViewport toBeVisible toContainText toContainClass toHaveAccessibleName " +
    "toHaveAttribute toHaveClass toHaveCount toHaveCSS toHaveId toHaveJSProperty toHaveRole toHaveText toHaveValue toHaveValues toHaveTitle toHaveURL toPass").split(" "),
);

// Section: the tree

const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && typeof (value as Node).type === "string";

/** Summary: The function shall visit each node with its ancestors, the nearest one last. */
function walk(node: Node, visit: (node: Node, ancestors: Node[]) => void, ancestors: Node[] = []) {
  visit(node, ancestors);
  const below = [...ancestors, node];
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) walk(child, visit, below);
  }
}

const isCallOf = (node: Node | undefined, name: string) => node?.type === "CallExpression" && (node.callee as Node).type === "Identifier" && (node.callee as { name?: string }).name === name;

const memberName = (node: Node | undefined) => (node?.type === "MemberExpression" && !node.computed ? (node.property as { name?: string }).name : undefined);

const isDescribe = (node: Node): boolean => {
  const callee = node.type === "CallExpression" ? (node.callee as Node) : node;
  if (callee.type === "Identifier") return (callee as { name?: string }).name === "describe";
  if (memberName(callee) === "describe") return true;
  if (callee.type === "MemberExpression") return isDescribe(callee.object as Node);
  return callee.type === "CallExpression" && isDescribe(callee);
};

/** Summary: The function shall return the call of expect that a chain such as expect(x).not.toBe(1) starts with, and the matcher that ends the chain. */
function expectChain(node: Node): { call: Node | null; matcher: string | null; expected: Node[] } {
  const matcherNode = node.type === "CallExpression" ? (node.callee as Node) : undefined;
  const matcher = memberName(matcherNode) ?? null;
  for (let at: Node | undefined = node; at; at = (at.type === "CallExpression" ? at.callee : at.type === "MemberExpression" ? at.object : undefined) as Node | undefined) {
    if (isCallOf(at, "expect")) return { call: at, matcher: at === node ? null : matcher, expected: at === node ? [] : (node.arguments as Node[]) };
  }
  return { call: null, matcher: null, expected: [] };
}

// Section: comments

function commentsWithLines(src: string, ast: Node): Comment[] {
  const lines = src.split("\n");
  return extractComments(maskRanges(src, literalRanges(ast))).map(({ line, text }) => {
    const last = line + text.split("\n").length - 1;
    return { first: line, last, isOwnLine: /^\s*(?:\/\/|\/\*)/.test(lines[line - 1]), text, kinds: segmentsOf(commentLines(text)).segments.map((segment) => segment.kind) };
  });
}

/** Summary: The function shall return the comments right above a line, and the comment behind the code of its first or last line. */
const commentsAt = (comments: Comment[], first: number, last: number) =>
  comments.filter((c) => (c.isOwnLine ? c.last === first - 1 : c.first === first || c.first === last));

// Section: names

/** Summary: The function shall return null for a name in the form of 5.16.8, and the reason for any other name. */
export function nameFault(name: string): string | null {
  const match = SHOULD.exec(name);
  if (!match) return 'the name holds no "should"';
  const head = name.slice(0, match.index);
  const rest = head.replace(SPEC_ID, " ").replace(SECTION, " ").replace(HEAD_WORDS, " ").replace(/[\s,;:.()\-/]+/g, "");
  if (rest !== "") return `words before "should": "${head.trim()}"`;
  const said = match[1].replace(ADVERBS, "");
  const verb = VERB.exec(said)?.[0];
  if (!verb || NO_VERBS.has(verb)) return `no verb after "should": "${said.slice(0, 20)}"`;
  if (/[^s]s$/.test(verb) && !/(?:us|is)$/.test(verb)) return `the verb after "should" has no base form: "${verb}"`;
  if (said.trim() === verb && said === match[1]) return `nothing after the verb "${verb}"`;
  return null;
}

/** Summary: The function shall tell whether a text cites an ID or a section that the specs hold. */
function citesParent(text: string, known: Known, isSpecComment = false): boolean {
  const sections = isSpecComment ? [...text.matchAll(SECTION)].map((m) => m[0]) : [...text.matchAll(CITED_SECTION)].map((m) => m[1]);
  const ids = [...text.matchAll(SPEC_ID)].map((m) => m[0].replace(/^(AT(?:-[A-Z]+)+-\d+)[a-z]*$/, "$1"));
  return [...ids, ...sections].some((id) => specIdExists(id, known));
}

// Section: comments that say the code again

// Why: These words carry no content of their own, so they count neither for nor against a comment.
const SMALL_WORDS = new Set(
  ("a an the and or but of to in on at by for from with without as is are was were be been it its this that these those then than so not no do does did has have had will would can could may " +
    "here there when while after before each every all both one two into out up down off over under again same shall function return returns").split(" "),
);
const RESTATED_SHARE = 0.8;
const RESTATED_MIN_WORDS = 3;

/** Summary: The function shall return the words of a text or of code in lower case, with a camel case name cut into its words and the common endings taken off. */
const stemsOf = (text: string) =>
  (text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().match(/[a-z]{2,}/g) ?? []).map((word) => word.replace(/(?:ing|ed|es|s|e)$/, ""));

/** Summary: The function shall tell whether nearly every word of a comment stands in the code too. */
export function saysCodeAgain(comment: string, code: string): boolean {
  const words = [...new Set((comment.toLowerCase().match(/[a-z]{2,}/g) ?? []).filter((word) => !SMALL_WORDS.has(word)))].flatMap((word) => stemsOf(word));
  if (words.length < RESTATED_MIN_WORDS) return false;
  const inCode = new Set(stemsOf(code));
  return words.filter((word) => inCode.has(word)).length / words.length >= RESTATED_SHARE;
}

// Section: one file

/**
 * Spec: 5.16.8.
 * Summary: The function shall return the findings of one test file or helper file, in line order.
 * @param isInBrowser - true for a file of e2e, where the page can change after a check
 */
export function judgeTestCode(src: string, known: Known, isInBrowser: boolean): Finding[] {
  const ast = parseAst(src, { lang: "ts" }) as unknown as Node;
  const lineOf = lineFinder(src);
  const lines = src.split("\n");
  const comments = commentsWithLines(src, ast);
  const findings: Finding[] = [];
  const add = (node: Node, item: TestCodeItem, reason: string) => findings.push({ line: lineOf(node.start), item, reason });
  const specsAt = (node: Node) => commentsAt(comments, lineOf(node.start), lineOf(node.start)).filter((c) => c.kinds.includes("Spec"));
  const firstTest = { line: Infinity };
  walk(ast, (node) => {
    if (node.type === "CallExpression" && (isTestCallee(node.callee) || isDescribe(node))) firstTest.line = Math.min(firstTest.line, lineOf(node.start));
  });
  const isParentInHeader = comments.some((c) => c.isOwnLine && c.last < firstTest.line && c.kinds.includes("Spec") && /^\S/.test(lines[c.first - 1]) && citesParent(c.text, known, true));
  const reasoned = reasonedStatements(ast, comments, lineOf);

  walk(ast, (node, ancestors) => {
    if (node.type !== "CallExpression") return;
    const args = node.arguments as Node[];
    if (isTestCallee(node.callee) && isTestItself(node)) {
      const name = nameText(args[0]);
      const fault = name === null ? "the name is no text at the test" : nameFault(fullText(args[0], src));
      if (fault) add(node, "name", fault);
      const groups = ancestors.filter((a) => a.type === "CallExpression" && isDescribe(a));
      const texts = [args[0], ...groups.map((g) => (g.arguments as Node[])[0])].filter(Boolean).map((a) => fullText(a, src));
      const isCited = isParentInHeader || texts.some((text) => citesParent(text, known)) || [node, ...groups].some((n) => specsAt(n).some((c) => citesParent(c.text, known, true)));
      if (!isCited) add(node, "parent", "no parent ID in the name, the describe names or a Spec comment");
    }
    if (memberName(node.callee as Node) === "waitForTimeout" && !reasoned.own(node, ancestors)) add(node, "fixed-wait", "a fixed wait with no Why");
    if (!isCallOf(node, "expect")) return;
    const parent = ancestors.at(-1);
    if (parent?.type === "ExpressionStatement") add(node, "always-true", "expect without a check");
    const chainEnd = topOfChain(node, ancestors);
    const { matcher, expected } = expectChain(chainEnd.node);
    const checked = args[0];
    if (checked?.type === "Literal" && matcher !== null) add(node, "always-true", "a check of a constant");
    if (isAlwaysAbove(checked, matcher, expected)) add(node, "always-true", `${matcher} of a number that is never negative`);
    if (!isInBrowser) return;
    if (matcher !== null && PAGE_MATCHERS.has(matcher) && chainEnd.parent?.type === "ExpressionStatement") add(node, "not-awaited", `${matcher} without await`);
    const isRead = checked?.type === "AwaitExpression";
    if (isRead && !isInRetry(ancestors) && !reasoned.shared(node, ancestors)) add(node, "one-read", "the page is read once, with no Why");
  });

  for (const c of comments) {
    if (!c.isOwnLine || !(c.kinds.includes("Why") || c.kinds.includes("Summary"))) continue;
    const said = segmentsOf(commentLines(c.text)).segments.filter((s) => s.kind === "Why" || s.kind === "Summary").map((s) => s.text).join(" ");
    if (saysCodeAgain(said, lines.slice(c.last, c.last + 2).join("\n"))) findings.push({ line: c.first, item: "restated", reason: `the comment says the code again: "${said.slice(0, 60)}"` });
  }
  return findings.sort((a, b) => a.line - b.line);
}

/** Summary: The function shall return the names of the tests and of the describe groups of one source, with each place that a template fills made "x". */
export function testAndGroupNames(src: string): string[] {
  const names: string[] = [];
  walk(parseAst(src, { lang: "ts" }) as unknown as Node, (node) => {
    if (node.type === "CallExpression" && (isTestCallee(node.callee) || isDescribe(node)) && isTestItself(node)) names.push(fullText((node.arguments as Node[])[0], src));
  });
  return names;
}

/** Summary: The function shall return each part of a test name that a spec quotes behind the name of its file, without the revision lines. */
export function quotedTestNames(spec: string): { file: string; quote: string }[] {
  return spec
    .split("\n")
    .filter((line) => !line.startsWith("> "))
    .flatMap((line) => [...line.matchAll(QUOTED_TESTS)])
    .flatMap((match) => [...match[2].matchAll(/\u300c([^\u300d]+)\u300d/g)].map((quote) => ({ file: match[1], quote: quote[1] })));
}

/** Summary: The function shall return the findings of the comment lint (5.16.3) of one source. */
export function judgeComments(src: string, known: Known): { line: number; item: string; reason: string }[] {
  const comments = extractComments(maskRanges(src, literalRanges(parseAst(src, { lang: "ts" }))));
  return comments.flatMap(({ line, text }) => judgeComment(text, known).map((v) => ({ line, ...v })));
}

/** Summary: The function shall return a function that gives the line of an offset. */
function lineFinder(src: string): (offset: number) => number {
  const starts = [0];
  for (let i = src.indexOf("\n"); i >= 0; i = src.indexOf("\n", i + 1)) starts.push(i + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (starts[middle] <= offset) low = middle;
      else high = middle;
    }
    return low + 1;
  };
}

/** Why: test.skip(condition, "reason") and test.slow() change the test around them; a test has a function behind its name. */
function isTestItself(call: Node): boolean {
  const args = call.arguments as Node[];
  const isFactory = ["each", "skipIf", "runIf"].includes(memberName(call.callee as Node) ?? "");
  return !isFactory && args.slice(1).some((a) => a.type === "ArrowFunctionExpression" || a.type === "FunctionExpression" || a.type === "Identifier" || a.type === "CallExpression");
}

/** Summary: The function shall return the text of a name, with each place that a template fills made "x". */
function fullText(node: Node, src: string): string {
  if (node.type === "TemplateLiteral") return (node.quasis as { value: { cooked?: string } }[]).map((quasi) => quasi.value.cooked ?? "").join("x");
  if (node.type === "Literal") return String(node.value);
  return src.slice(node.start, node.end);
}

/** Summary: The function shall return the last call or member of the chain that an expect call starts, and the node around that chain. */
function topOfChain(call: Node, ancestors: Node[]): { node: Node; parent: Node | undefined } {
  let node = call;
  let i = ancestors.length - 1;
  while (i >= 0 && ((ancestors[i].type === "MemberExpression" && ancestors[i].object === node) || (ancestors[i].type === "CallExpression" && ancestors[i].callee === node))) node = ancestors[i--];
  return { node, parent: ancestors[i] };
}

function isAlwaysAbove(checked: Node | undefined, matcher: string | null, expected: Node[]): boolean {
  const limit = expected[0];
  const read = checked?.type === "AwaitExpression" ? (checked.argument as Node) : checked;
  const value = limit?.type === "UnaryExpression" && limit.operator === "-" ? -1 : limit?.value;
  if (!NEVER_NEGATIVE.has(memberName(read) ?? "")) return false;
  return (matcher === "toBeGreaterThanOrEqual" && (value === 0 || value === -1)) || (matcher === "toBeGreaterThan" && value === -1);
}

/** Summary: The function shall tell whether a check stands inside expect(...).toPass(), expect.poll(...) or page.waitForFunction(...), which read again until the check holds. */
function isInRetry(ancestors: Node[]): boolean {
  return ancestors.some((node, i) => {
    if (node.type !== "ArrowFunctionExpression" && node.type !== "FunctionExpression") return false;
    const call = ancestors[i - 1];
    if (call?.type !== "CallExpression" || !(call.arguments as Node[]).includes(node)) return false;
    if (memberName(call.callee as Node) === "poll") return true;
    return isCallOf(call, "expect") && memberName(ancestors[i - 2]) === "toPass";
  });
}

const isWaitCall = (node: Node) => node.type === "CallExpression" && memberName(node.callee as Node) === "waitForTimeout";

/**
 * Spec: 5.16.8.
 * Summary: The function shall find which statements a Why explains: the statement with the Why above it or behind it, a call of a wait that the file names with its Why, and the one-time reads that follow such a statement line by line.
 */
function reasonedStatements(ast: Node, comments: Comment[], lineOf: (offset: number) => number) {
  const isStatement = (node: Node) => /Statement$|^VariableDeclaration$/.test(node.type) && node.type !== "BlockStatement";
  const hasWhy = (node: Node) => commentsAt(comments, lineOf(node.start), lineOf(node.end - 1)).some((c) => c.kinds.includes("Why"));
  const previous = new Map<Node, Node>();
  walk(ast, (node) => {
    const body = Array.isArray(node.body) ? (node.body as Node[]) : [];
    for (let i = 1; i < body.length; i++) previous.set(body[i], body[i - 1]);
  });
  const namedWaits = new Set<string>();
  walk(ast, (node) => {
    if (node.type !== "VariableDeclaration" || !hasWhy(node)) return;
    for (const { id, init } of node.declarations as { id: Node & { name?: string }; init: Node | null }[]) {
      if (init?.type === "ArrowFunctionExpression" && id.name && isWaitCall(init.body as Node)) namedWaits.add(id.name);
    }
  });
  const isNamedWait = (call: Node) => namedWaits.has((call.callee as { name?: string } | undefined)?.name ?? "");
  const statementOf = (ancestors: Node[]) => ancestors.findLast(isStatement);
  const isReadOrWait = (node: Node) => {
    if (node.type !== "ExpressionStatement") return false;
    const expression = node.expression as Node;
    if (expression.type === "AwaitExpression") return isWaitCall(expression.argument as Node) || isNamedWait(expression.argument as Node);
    return (expectChain(expression).call?.arguments as Node[] | undefined)?.[0]?.type === "AwaitExpression";
  };
  const isShared = (statement: Node | undefined): boolean => {
    if (!statement) return false;
    if (hasWhy(statement)) return true;
    const awaited = statement.type === "ExpressionStatement" && (statement.expression as Node).type === "AwaitExpression" ? ((statement.expression as Node).argument as Node) : null;
    if (awaited && isNamedWait(awaited)) return true;
    const before = previous.get(statement);
    return before !== undefined && isReadOrWait(statement) && isReadOrWait(before) && lineOf(before.end - 1) === lineOf(statement.start) - 1 && isShared(before);
  };
  return {
    own: (_node: Node, ancestors: Node[]) => {
      const statement = statementOf(ancestors);
      return statement !== undefined && hasWhy(statement);
    },
    shared: (_node: Node, ancestors: Node[]) => isShared(statementOf(ancestors)),
  };
}
