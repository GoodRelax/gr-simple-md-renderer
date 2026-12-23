import { parseAst } from "vite";
import { isAstNode } from "./runtimeAst.ts";
import type { AstNode } from "./runtimeAst.ts";

// @purity tag checker (CON-15, spec 5.16.2). Test code: no tag of its own.
//
// Counted: methods (constructor, getter, setter included), function declarations
// and expressions, and arrow functions whose body is a block. Not counted:
// arrow functions whose body is a single expression (exclusion in R7 `@purity` Tag).
//
// The tag must sit in the nearest /** ... */ comment before the function.
// Between that comment and the function only "leading" code may appear
// (export, const x =, key:, a call like el.on("x", ...) on the same statement),
// so no ";", "{" or "}" may be in between.

export const PURITY_VALUES = ["pure", "semi-pure-immutable", "semi-pure-mutable", "non-pure"];

function walk(node: unknown, parent: AstNode | null, visit: (node: AstNode, parent: AstNode | null) => void) {
  if (!isAstNode(node)) return;
  visit(node, parent);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const child of value) walk(child, node, visit);
    } else if (isAstNode(value)) {
      walk(value, node, visit);
    }
  }
}

function isTarget(node: AstNode): boolean {
  if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression") return true;
  return node.type === "ArrowFunctionExpression" && node.body?.type === "BlockStatement";
}

function attachStart(node: AstNode, parent: AstNode | null): number {
  if (parent && parent.type === "MethodDefinition") return parent.start;
  if (parent && parent.type === "Property" && (parent.method || parent.kind !== "init")) return parent.start;
  return node.start;
}

function lineOf(src: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (src.charCodeAt(i) === 10) line++;
  return line;
}

function nameOf(node: AstNode, parent: AstNode | null): string {
  const key = (parent as { key?: { name?: string } } | null)?.key;
  const id = (node as { id?: { name?: string } | null }).id;
  if (key?.name) return key.name;
  if (id?.name) return id.name;
  return "(anonymous)";
}

/** Summary: The type shall hold the counts of the functions that checkPuritySource found and of the ones with one valid tag, and the list of the others. */
export interface PurityResult {
  total: number;
  tagged: number;
  violations: { line: number; name: string; reason: string }[];
}

/** Summary: The function shall count the functions of a source and those with one valid tag, and return each violation with its line, name and reason. */
export function checkPuritySource(src: string): PurityResult {
  const ast = parseAst(src, { lang: "ts" });
  const result: PurityResult = { total: 0, tagged: 0, violations: [] };
  walk(ast, null, (node, parent) => {
    if (!isTarget(node)) return;
    result.total++;
    const start = attachStart(node, parent);
    const where = { line: lineOf(src, start), name: nameOf(node, parent) };
    const end = src.lastIndexOf("*/", start);
    const begin = end < 0 ? -1 : src.lastIndexOf("/**", end);
    if (begin < 0) {
      result.violations.push({ ...where, reason: "no JSDoc" });
      return;
    }
    const gap = src.slice(end + 2, start).replace(/\/\/[^\n]*/g, "");
    if (/[;{}]/.test(gap) || gap.includes("/*")) {
      result.violations.push({ ...where, reason: "no JSDoc" });
      return;
    }
    const comment = src.slice(begin, end + 2);
    const values = [...comment.matchAll(/@purity\b[ \t]*([^\s*]*)/g)].map((m) => m[1]);
    if (values.length !== 1) {
      result.violations.push({ ...where, reason: `${values.length} @purity tags` });
      return;
    }
    if (!PURITY_VALUES.includes(values[0])) {
      result.violations.push({ ...where, reason: `invalid value "${values[0]}"` });
      return;
    }
    result.tagged++;
  });
  return result;
}
