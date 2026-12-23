import type { ESTree } from "vite";
import { isAstNode, parseRuntimeAst } from "./runtimeAst.ts";
import type { AstNode } from "./runtimeAst.ts";

// Why: The review standard (R3 "Boundaries and Indexes") wants every walk as an iterator, a slice or a range, and no index moved by hand.
// Why: A count or a sum kept beside a walk is no index, so the check looks only at a variable or a field that ends the loop, that reads a sequence, or that a loop with a condition hands to a function.

type CountingLoop = ESTree.ForStatement | ESTree.WhileStatement | ESTree.DoWhileStatement;
type FunctionNode = ESTree.Function | ESTree.ArrowFunctionExpression;

const COUNTING_LOOPS = new Set(["ForStatement", "WhileStatement", "DoWhileStatement"]);
const ITERATOR_LOOPS = new Set(["ForOfStatement", "ForInStatement"]);
const FUNCTIONS = new Set(["FunctionExpression", "ArrowFunctionExpression"]);
const READS_AT = new Set(["at", "charAt", "charCodeAt", "codePointAt", "indexOf", "startsWith", "item", "slice", "substring"]);
const RANGES_MODULE = /(^|\/)ranges\.ts$/;

/** Summary: The type shall hold how a name moved: by one or another fixed number ("fixed"), by a sum with something else ("sum"), or to what a function gave for it ("call"). */
type Step = "fixed" | "sum" | "call";
type Move = { name: string; step: Step };

/** Summary: The function shall visit a node and all nodes below it, without the ones where enters is false. */
function visitTree(node: unknown, visit: (node: AstNode) => void, enters: (node: AstNode) => boolean = () => true): void {
  if (Array.isArray(node)) {
    for (const child of node) visitTree(child, visit, enters);
    return;
  }
  if (!isAstNode(node) || !enters(node)) return;
  visit(node);
  for (const child of Object.values(node)) visitTree(child, visit, enters);
}

/** Summary: The function shall return "i", "s.at" or "this.i" for a variable or a field, and null for anything else. */
function nameOf(node: AstNode | null | undefined): string | null {
  if (node?.type === "Identifier") return node.name;
  if (node?.type === "ThisExpression") return "this";
  if (node?.type !== "MemberExpression" || node.computed) return null;
  const owner = nameOf(node.object);
  return owner === null ? null : `${owner}.${(node.property as { name: string }).name}`;
}

/** Summary: The function shall return the names of the variables and fields a node holds, each owner of a field too. */
function namesIn(root: unknown): Set<string> {
  const names = new Set<string>();
  const properties = new Set<AstNode>();
  visitTree(root, (node) => {
    if (node.type === "MemberExpression" && !node.computed) properties.add(node.property);
    const name = properties.has(node) ? null : nameOf(node);
    if (name !== null) names.add(name);
  });
  return names;
}

const isNumber = (node: AstNode) => node.type === "Literal" && typeof node.value === "number";
const isSum = (node: AstNode): node is ESTree.BinaryExpression => node.type === "BinaryExpression" && (node.operator === "+" || node.operator === "-");

/** Summary: The function shall return the names that a program gets from ranges.ts, whose functions are allowed to move a position. */
function rangeFunctions(program: ESTree.Program): Set<string> {
  const names = new Set<string>();
  for (const node of program.body) {
    if (node.type !== "ImportDeclaration" || !RANGES_MODULE.test(node.source.value)) continue;
    for (const { local } of node.specifiers) names.add(local.name);
  }
  return names;
}

/** Summary: The function shall return the names declared below a node, which start anew at each turn of a loop. */
function declaredIn(root: unknown): Set<string> {
  const names = new Set<string>();
  visitTree(root, (node) => {
    if (node.type === "VariableDeclarator") for (const name of namesIn(node.id)) names.add(name);
    if (FUNCTIONS.has(node.type)) for (const name of namesIn((node as FunctionNode).params)) names.add(name);
  });
  return names;
}

/** Summary: The function shall return the names that read a sequence below a node: as a[i], but not as the place to write to, or as text.at(i). */
function readPositionsIn(root: unknown): Set<string> {
  const names = new Set<string>();
  const written = new Set<AstNode>();
  const add = (node: unknown) => {
    for (const name of namesIn(node)) names.add(name);
  };
  visitTree(root, (node) => {
    if (node.type === "AssignmentExpression") written.add(node.left);
    if (node.type === "MemberExpression" && node.computed && !written.has(node)) add(node.property);
    if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return;
    if (node.callee.property.type === "Identifier" && READS_AT.has(node.callee.property.name)) add(node.arguments);
  });
  return names;
}

const COMPARES_ORDER = new Set(["<", "<=", ">", ">="]);

/** Summary: The function shall return the names that a condition compares with a limit: each is a position, wherever its next value comes from. */
function limitedIn(test: unknown): Set<string> {
  const names = new Set<string>();
  visitTree(test, (node) => {
    if (node.type !== "BinaryExpression" || !COMPARES_ORDER.has(node.operator)) return;
    for (const side of [node.left, node.right]) {
      const name = nameOf(side);
      if (name !== null) names.add(name);
    }
  });
  return names;
}

/** Summary: The function shall return the names below a node that get a new value. */
function assignedIn(root: unknown): string[] {
  const names: string[] = [];
  visitTree(root, (node) => {
    const name = node.type === "AssignmentExpression" ? nameOf(node.left) : null;
    if (name !== null) names.push(name);
  });
  return names;
}

/** Summary: The function shall return the names that a node hands to a function as they are. */
function handedOnIn(root: unknown): Set<string> {
  const names = new Set<string>();
  visitTree(root, (node) => {
    if (node.type !== "CallExpression") return;
    for (const argument of node.arguments) {
      const name = nameOf(argument);
      if (name !== null) names.add(name);
    }
  });
  return names;
}

/** Summary: The function shall return the moves of variables and fields below a node, also a move through other names (const next = i + 1; i = next) and one that a function gives (i = after(i)). */
function movesIn(roots: unknown[], ranges: Set<string>): Move[] {
  const moves: Move[] = [];
  const values: { name: string; value: AstNode }[] = [];
  const read = (node: AstNode) => {
    if (node.type === "VariableDeclarator" && node.init) for (const name of namesIn(node.id)) values.push({ name, value: node.init });
    if (node.type === "UpdateExpression") moves.push({ name: nameOf(node.argument) ?? "", step: "fixed" });
    if (node.type !== "AssignmentExpression") return;
    const name = nameOf(node.left) ?? "";
    const isPlusOrMinus = node.operator === "+=" || node.operator === "-=";
    if (node.operator === "=") values.push({ name, value: node.right });
    else moves.push({ name, step: isPlusOrMinus && isNumber(node.right) ? "fixed" : "sum" });
  };
  for (const root of roots) visitTree(root, read);

  // Summary: The function shall return how a value starts from where the name was: as a sum with it, as a call that gets it, or as a name whose own value does so, and null when it does not.
  const stepFrom = (value: AstNode, name: string, seen: Set<string>): Step | null => {
    let found: Step | null = null;
    const isAllowed = (node: AstNode) => node.type === "CallExpression" && node.callee.type === "Identifier" && ranges.has(node.callee.name);
    visitTree(value, (node) => {
      if (isSum(node) && [node.left, node.right].some((side) => namesIn(side).has(name))) found ??= [node.left, node.right].some(isNumber) ? "fixed" : "sum";
      if (node.type === "CallExpression" && node.arguments.some((argument) => nameOf(argument) === name)) found ??= "call";
      const other = nameOf(node);
      if (other === null || other === name || seen.has(other)) return;
      seen.add(other);
      for (const source of values) if (source.name === other) found ??= stepFrom(source.value, name, seen);
    }, (node) => !isAllowed(node) && !FUNCTIONS.has(node.type));
    return found;
  };
  for (const { name, value } of values) {
    const step = stepFrom(value, name, new Set());
    if (step) moves.push({ name, step });
  }
  return moves;
}

/** Summary: The function shall return the positions that a for, while or do loop moves. */
function movedByLoop(loop: CountingLoop, ranges: Set<string>): string[] {
  const inTurn = declaredIn(loop.body);
  const positions = new Set([...namesIn(loop.test), ...readPositionsIn(loop.body)]);
  const handedOn = handedOnIn(loop.body);
  const parts = [loop.body, loop.test, loop.type === "ForStatement" ? loop.update : null];
  // Why: A value that a function takes and gives back until it stays the same is no position by that alone.
  const isPosition = ({ name, step }: Move) => positions.has(name) || (step !== "call" && handedOn.has(name));
  const moved = movesIn(parts, ranges).filter(isPosition).map(({ name }) => name);
  const limited = limitedIn(loop.test);
  const jumped = parts.flatMap(assignedIn).filter((name) => limited.has(name));
  return [...moved, ...jumped].filter((name) => !inTurn.has(name));
}

/** Summary: The function shall return the counters beside an iterator loop, or in a callback, that go on by a fixed step and read a sequence. */
function countedBeside(body: AstNode, ranges: Set<string>): string[] {
  const inTurn = declaredIn(body);
  const read = readPositionsIn(body);
  return movesIn([body], ranges).filter(({ name, step }) => step === "fixed" && read.has(name) && !inTurn.has(name)).map(({ name }) => name);
}

/**
 * @param src - a .ts source
 * @returns each loop or callback that moves a position by hand, with its line (1-based) and the names it moves
 */
export function handCountedLoops(src: string): { line: number; names: string[] }[] {
  const found: { line: number; names: string[] }[] = [];
  const program = parseRuntimeAst(src);
  const ranges = rangeFunctions(program);
  const report = (node: AstNode, names: string[]) => {
    if (names.length > 0) found.push({ line: src.slice(0, node.start).split("\n").length, names: [...new Set(names)].sort() });
  };
  visitTree(program, (node) => {
    if (COUNTING_LOOPS.has(node.type)) report(node, movedByLoop(node as CountingLoop, ranges));
    if (ITERATOR_LOOPS.has(node.type)) report(node, countedBeside((node as ESTree.ForOfStatement).body, ranges));
    if (node.type !== "CallExpression") return;
    for (const argument of node.arguments) if (FUNCTIONS.has(argument.type)) report(node, countedBeside(argument, ranges));
  });
  return found;
}
