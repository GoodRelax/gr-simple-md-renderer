// Spec: AT-STA-24.
// Why: The test spec (AT.1) makes each test ID name one entry of its catalogue, so no two tests may start their names with the same ID; this tool lists the IDs of the test names and the IDs that two or more tests share.
//
//   node tools/testIds.mjs            print the count of the IDs and each ID that two or more tests share, with the places
//
// A test is a call of it or test (with .only, .skip, .each(...) and the like) whose first argument is a string; describe and test.describe are no tests.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAst } from "vite";

export const TEST_DIRS = Object.freeze(["src/__tests__", "e2e"]);
export const TEST_FILE_RE = /\.(?:test\.ts|e2e\.js)$/;
// Why: A branch letter after the number (AT-UI-36a) names a part of the same test (AT.1), so the letters belong to the ID; a range (AT-SSM-03..06a) is one ID too.
export const TEST_ID_RE = /^AT-[A-Z]+(?:-[A-Z]+)*-\d+(?:\.\.\d+)?[a-z]*/;

const TEST_FUNCTIONS = new Set(["it", "test"]);
const MODIFIERS = new Set(["only", "skip", "todo", "concurrent", "sequential", "fails", "fixme", "slow", "each", "skipIf", "runIf"]);
const FACTORIES = new Set(["each", "skipIf", "runIf"]);

/**
 * Summary: The function shall return true when the callee calls a test (it, test, a modifier of them, or the test that a factory such as it.each(...) makes).
 * @purity pure
 * @param {any} callee
 * @returns {boolean}
 */
export function isTestCallee(callee) {
  if (!callee) return false;
  if (callee.type === "Identifier") return TEST_FUNCTIONS.has(callee.name);
  if (callee.type === "MemberExpression") {
    return !callee.computed && MODIFIERS.has(callee.property.name) && isTestCallee(callee.object);
  }
  if (callee.type === "CallExpression") {
    const inner = callee.callee;
    return inner?.type === "MemberExpression" && !inner.computed && FACTORIES.has(inner.property.name) && isTestCallee(inner.object);
  }
  return false;
}

/**
 * Summary: The function shall return the text of a string literal or of the start of a template literal, or null for any other node.
 * @purity pure
 * @param {any} node
 * @returns {string | null}
 */
export function nameText(node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral") return node.quasis[0].value.cooked ?? "";
  return null;
}

/**
 * Summary: The function shall visit every node of an AST, depth first.
 * @purity non-pure
 * @param {any} node
 * @param {(node: any) => void} visit
 */
function walk(node, visit) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const key of Object.keys(node)) {
    const value = node[key];
    if (Array.isArray(value)) value.forEach((child) => walk(child, visit));
    else if (value && typeof value === "object" && typeof value.type === "string") walk(value, visit);
  }
}

/**
 * Summary: The function shall return the tests of one source whose names start with a test ID, in the order of the source.
 * @purity pure
 * @param {string} src
 * @returns {{id: string, name: string, line: number, start: number, end: number}[]} start and end are the offsets of the name literal
 */
export function testIdsOfSource(src) {
  /** @type {{id: string, name: string, line: number, start: number, end: number}[]} */
  const out = [];
  walk(parseAst(src, { lang: "ts" }), /** @purity non-pure */ (node) => {
    if (node.type !== "CallExpression" || !isTestCallee(node.callee)) return;
    const arg = node.arguments[0];
    const name = nameText(arg);
    if (name === null) return;
    const match = TEST_ID_RE.exec(name);
    if (!match) return;
    out.push({ id: match[0], name, line: src.slice(0, arg.start).split("\n").length, start: arg.start, end: arg.end });
  });
  return out.sort((a, b) => a.start - b.start);
}

/**
 * Summary: The function shall return the test files under the test folders of the root, sorted by path.
 * @purity semi-pure-mutable
 * @param {string} root
 * @returns {string[]} paths relative to the root, with forward slashes
 */
export function listTestFiles(root) {
  /** @type {string[]} */
  const files = [];
  /**
   * @param {string} dir
   * @purity non-pure
   */
  const visit = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = resolve(dir, name);
      if (statSync(full).isDirectory()) visit(full);
      else if (TEST_FILE_RE.test(name)) files.push(relative(root, full).replace(/\\/g, "/"));
    }
  };
  for (const dir of TEST_DIRS) visit(resolve(root, dir));
  return files.sort();
}

/**
 * Summary: The function shall return the tests of every test file of the root whose names start with a test ID.
 * @purity semi-pure-mutable
 * @param {string} root
 * @returns {{file: string, id: string, name: string, line: number, start: number, end: number}[]}
 */
export function testIdsOfRoot(root) {
  return listTestFiles(root).flatMap((file) => testIdsOfSource(readFileSync(resolve(root, file), "utf8")).map((t) => ({ file, ...t })));
}

/**
 * Summary: The function shall return each ID that two or more tests share, with its tests, sorted by ID.
 * @purity pure
 * @template {{id: string}} T
 * @param {T[]} tests
 * @returns {[string, T[]][]}
 */
export function duplicateTestIds(tests) {
  /** @type {Map<string, T[]>} */
  const byId = new Map();
  for (const t of tests) byId.set(t.id, [...(byId.get(t.id) ?? []), t]);
  return [...byId].filter(([, list]) => list.length > 1).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const tests = testIdsOfRoot(root);
  const duplicates = duplicateTestIds(tests);
  console.log(`tests with an ID: ${tests.length}, IDs: ${new Set(tests.map((t) => t.id)).size}, IDs that two or more tests share: ${duplicates.length}`);
  for (const [id, list] of duplicates) {
    console.log(`${id} (${list.length})`);
    for (const t of list) console.log(`  ${t.file}:${t.line} ${t.name}`);
  }
  process.exitCode = duplicates.length > 0 ? 1 : 0;
}
