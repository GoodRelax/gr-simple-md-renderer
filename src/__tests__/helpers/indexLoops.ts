import type { ESTree } from "vite";
import { isAstNode, parseRuntimeAst } from "./runtimeAst.ts";
import type { AstNode } from "./runtimeAst.ts";

// Why: The review standard (R3 "Boundaries and Indexes") wants every walk as an iterator, a slice or a range, and no index moved by hand.
// Why: Only the position that decides when a loop ends is an index walked by hand; a count or a sum kept beside a walk is not, so the check reads the condition of the loop.

type Loop = ESTree.ForStatement | ESTree.WhileStatement | ESTree.DoWhileStatement;

const LOOPS = new Set(["ForStatement", "WhileStatement", "DoWhileStatement"]);
const FUNCTIONS = new Set(["FunctionExpression", "ArrowFunctionExpression", "FunctionDeclaration"]);
const READS_AT = new Set(["at", "charAt", "charCodeAt", "codePointAt", "indexOf", "startsWith", "item"]);

const isLoop = (node: AstNode): node is Loop => LOOPS.has(node.type);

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

/** Summary: The function shall return the names a node reads or writes as plain variables, without property names. */
function variablesOf(root: unknown): Set<string> {
  const names = new Set<string>();
  const properties = new Set<AstNode>();
  visitTree(root, (node) => {
    if (node.type === "MemberExpression" && !node.computed) properties.add(node.property);
    if (node.type === "Identifier" && !properties.has(node)) names.add(node.name);
  });
  return names;
}

const isSum = (node: AstNode) => node.type === "BinaryExpression" && (node.operator === "+" || node.operator === "-");

/** Summary: The function shall return whether an expression holds a + or - with a number or with one of the names, outside strings. */
function movesPosition(root: AstNode, names: Set<string>): boolean {
  let isMoved = false;
  visitTree(root, (node) => {
    if (!isSum(node)) return;
    const sides = [(node as ESTree.BinaryExpression).left, (node as ESTree.BinaryExpression).right];
    const isNumber = sides.some((side) => side.type === "Literal" && typeof side.value === "number");
    if (isNumber || sides.some((side) => side.type === "Identifier" && names.has(side.name))) isMoved = true;
  });
  return isMoved;
}

/** Summary: The function shall return the names that end a loop without a condition: the variables that its body uses as a position in a sequence. */
function positionsIn(body: AstNode): Set<string> {
  const names = new Set<string>();
  const add = (node: unknown) => {
    for (const name of variablesOf(node)) names.add(name);
  };
  visitTree(body, (node) => {
    if (node.type === "MemberExpression" && node.computed) add(node.property);
    if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return;
    if (node.callee.property.type === "Identifier" && READS_AT.has(node.callee.property.name)) add(node.arguments);
  });
  return names;
}

/** Summary: The function shall return the names of the positions a loop moves by hand. */
function movedByHand(loop: Loop): string[] {
  const ends = new Set([...variablesOf(loop.test), ...positionsIn(loop.body)]);
  const moved = new Set<string>();
  const read = (node: AstNode) => {
    if (node.type === "UpdateExpression" && node.argument.type === "Identifier") moved.add(node.argument.name);
    if (node.type !== "AssignmentExpression" || node.left.type !== "Identifier") return;
    if (node.operator === "+=" || node.operator === "-=") moved.add(node.left.name);
    if (node.operator === "=" && movesPosition(node.right, ends)) moved.add(node.left.name);
  };
  // Why: A loop inside is judged by itself, and what a callback counts belongs to the function that calls it.
  const enters = (node: AstNode) => node === loop.body || (!isLoop(node) && !FUNCTIONS.has(node.type));
  visitTree(loop.body, read, enters);
  visitTree(loop.test, read);
  if (loop.type === "ForStatement") visitTree(loop.update, read);
  return [...moved].filter((name) => ends.has(name)).sort();
}

/**
 * @param src - a .ts source
 * @returns each loop that moves the position it ends by, with its line (1-based) and the names it moves
 */
export function handCountedLoops(src: string): { line: number; names: string[] }[] {
  const found: { line: number; names: string[] }[] = [];
  visitTree(parseRuntimeAst(src), (node) => {
    if (!isLoop(node)) return;
    const names = movedByHand(node);
    if (names.length > 0) found.push({ line: src.slice(0, node.start).split("\n").length, names });
  });
  return found;
}
