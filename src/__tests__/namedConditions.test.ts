import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, relative, resolve } from "node:path";
import { listFiles } from "./helpers/listFiles.ts";
import { isAstNode, parseRuntimeAst } from "./helpers/runtimeAst.ts";
import type { AstNode } from "./helpers/runtimeAst.ts";

// Spec: 5.16.9, AT-CND.
// Summary: The tests shall count the conditions of src/js that join two or more "&&" / "||" without a name (R2 PIE), and hold the count to what is left.

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const jsDir = resolve(root, "src/js");

/**
 * Summary: The constant shall hold how many conditions without a name are left.
 * Why: The count of the whole folder is held, not one per file, so a class can move to a file of its own. The number may only go down (RVF-43).
 */
const LEFT_COUNT = 125;

/** Summary: The function shall tell the joints ("&&", "||") of a condition, those inside a "!" counted too. */
function jointCount(node: AstNode): number {
  if (node.type === "ParenthesizedExpression") return jointCount(node.expression);
  if (node.type === "UnaryExpression" && node.operator === "!") return jointCount(node.argument);
  if (node.type !== "LogicalExpression" || node.operator === "??") return 0;
  return 1 + jointCount(node.left) + jointCount(node.right);
}

/**
 * Summary: The function shall tell whether what holds a condition gives it a name: a variable, a value assigned to one, or the answer of a function with a name.
 * @param holders - from the root of the tree to the node that holds the condition
 */
function isNamed(holders: AstNode[]): boolean {
  const holder = holders.at(-1) as AstNode;
  if (holder.type === "VariableDeclarator" || holder.type === "ReturnStatement") return true;
  if (holder.type === "AssignmentExpression") return holder.operator === "=";
  return holder.type === "ArrowFunctionExpression" && holders.at(-2)?.type === "VariableDeclarator";
}

/** Summary: The function shall return the text of each condition of a source that joins three or more parts and has no name. */
function unnamedConditions(source: string): { line: number; text: string }[] {
  const found: { line: number; text: string }[] = [];
  const visit = (node: AstNode, holders: AstNode[]) => {
    const isCondition = jointCount(node) > 0;
    if (isCondition && jointCount(node) > 1 && !isNamed(holders)) {
      found.push({ line: source.slice(0, node.start).split("\n").length, text: source.slice(node.start, node.end) });
    }
    // Why: The parts of a condition are counted with it, so a part is only looked into for the conditions of the functions and calls in it.
    const inner = (part: AstNode): void => {
      if (jointCount(part) === 0) return visit(part, [...holders, node]);
      for (const child of childrenOf(part)) inner(child);
    };
    for (const child of childrenOf(node)) {
      if (isCondition) inner(child);
      else visit(child, [...holders, node]);
    }
  };
  visit(parseRuntimeAst(source) as AstNode, []);
  return found;
}

function childrenOf(node: AstNode): AstNode[] {
  return Object.values(node).flatMap((value) => (Array.isArray(value) ? value : [value])).filter(isAstNode);
}

describe("AT-CND conditions with a name (R2 PIE, 5.16.9)", () => {
  it.each([
    ["if (a && b && c) d();", ["a && b && c"]],
    ["while (!(a || b) && c) d();", ["!(a || b) && c"]],
    ["const e = a && b || c ? 1 : 2;", ["a && b || c"]],
    ["list.filter((x) => x && a && b);", ["x && a && b"]],
    ["f(a || b || c);", ["a || b || c"]],
    ["if (a && f(b && c && d)) g();", ["b && c && d"]],
    ["if (a && b && list.some((x) => { if (x && c && d) g(); })) h();", ["a && b && list.some((x) => { if (x && c && d) g(); })", "x && c && d"]],
  ])("AT-CND-01 should find what has no name: %s", (source, texts) => {
    expect(unnamedConditions(source).map(({ text }) => text)).toEqual(texts);
  });

  it.each([
    "if (a && b) d();",
    "const isReady = a && b && c; if (isReady) d();",
    "let isReady = false; isReady = a && b && c;",
    "const isReady = (x: number) => x > 0 && a && b;",
    "function isReady() { return a && b && c; }",
    "const e = a ?? b ?? c;",
    "if ((a as boolean) && b!) d();",
  ])("AT-CND-02 should pass what is short or has a name: %s", (source) => {
    expect(unnamedConditions(source)).toEqual([]);
  });

  it("AT-CND-03 should find in src/js exactly the conditions without a name that are left", () => {
    const found = listFiles(jsDir, /\.ts$/).flatMap((file) =>
      unnamedConditions(readFileSync(file, "utf8")).map(({ line, text }) => `${relative(jsDir, file).replaceAll("\\", "/")}:${line} ${text}`),
    );
    console.log(`unnamed_conditions=${found.length}`);
    const list = `\n${found.join("\n")}\n`;
    expect(found.length, `a new condition joins three or more parts; give it a name that says what it means:${list}`).toBeLessThanOrEqual(LEFT_COUNT);
    expect(found.length, "fewer conditions are left; lower LEFT_COUNT, so that the count cannot rise again").toBeGreaterThanOrEqual(LEFT_COUNT);
  });
});
