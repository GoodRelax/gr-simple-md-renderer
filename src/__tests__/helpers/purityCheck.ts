import { parseAst } from "vite";
import { isAstNode, parseRuntimeAst } from "./runtimeAst.ts";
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

const PURITY_VALUES = ["pure", "semi-pure-immutable", "semi-pure-mutable", "non-pure"];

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
interface PurityResult {
  total: number;
  tagged: number;
  violations: { line: number; name: string; reason: string }[];
}

/** Summary: The type shall be a pure function of a source: a member of a class, a function of the file, or one that a constant holds. */
export interface PurePart {
  name: string;
  /** Summary: The field shall hold the parameters and the body, written in the same way for a function and an arrow. */
  code: string;
  /** Summary: The field shall tell whether a constant that the file keeps to itself holds the part as an arrow with at most three lines. */
  isSmallArrow: boolean;
  /** Summary: The field shall tell whether the class of a member, or the file of any other part, has a non-pure function too. */
  isBesideNonPure: boolean;
}

interface FoundFunction {
  name: string;
  tag: string | null;
  node: AstNode;
}

/** Summary: The function shall list the functions that a value is or holds, also in a table; comments is the text before the value, which has its tag. */
function functionsHeld(src: string, node: AstNode | null, name: string, comments: string): FoundFunction[] {
  if (!node) return [];
  const inList = (items: (AstNode | null)[], nameAt: (item: AstNode, i: number) => string) => {
    const commentsOf = (item: AstNode, i: number) => src.slice(items[i - 1]?.end ?? node.start, item.start);
    return items.flatMap((item, i) => (item ? functionsHeld(src, item.type === "Property" ? item.value : item, nameAt(item, i), commentsOf(item, i)) : []));
  };
  switch (node.type) {
    case "ParenthesizedExpression":
      return functionsHeld(src, node.expression, name, comments);
    case "CallExpression":
      return src.slice(node.callee.start, node.callee.end) === "Object.freeze" ? functionsHeld(src, node.arguments[0], name, comments) : [];
    case "ObjectExpression":
      return inList(node.properties, (item, i) => `${name}.${item.type === "Property" ? src.slice(item.key.start, item.key.end) : i}`);
    case "ArrayExpression":
      return inList(node.elements, (_item, i) => `${name}.${i}`);
    case "ArrowFunctionExpression":
    case "FunctionExpression":
    case "FunctionDeclaration":
      return [{ name, tag: [...comments.matchAll(/@purity ([a-z-]+)/g)].at(-1)?.[1] ?? null, node }];
    default:
      return [];
  }
}

/** Summary: The function shall return the text of a function between its braces, or after the arrow. */
function bodyOf(src: string, { node }: FoundFunction): string {
  const { body } = node as { body: AstNode };
  return body.type === "BlockStatement" ? src.slice(body.start + 1, body.end - 1).trim() : src.slice(body.start, body.end);
}

function codeOf(src: string, found: FoundFunction): string {
  const params = (found.node as { params: AstNode[] }).params.map((param) => src.slice(param.start, param.end)).join(", ");
  const oneReturn = /^return ([^;]*);$/.exec(bodyOf(src, found))?.[1];
  return `${params} => ${oneReturn ?? bodyOf(src, found)}`.replace(/\s+/g, " ");
}

/** Summary: The function shall list the pure functions of a source; an arrow without a tag counts as pure, because AT-PUR-01 asks for none. */
export function purePartsOf(src: string): PurePart[] {
  const { body } = parseRuntimeAst(src);
  const kept = new Set<string>(); // Summary: The set shall hold the constants that the file does not export.
  const ofFile: FoundFunction[] = [];
  const classes: FoundFunction[][] = [];
  body.forEach((statement, i) => {
    const comments = src.slice(body[i - 1]?.end ?? 0, statement.start);
    const declared = "declaration" in statement && isAstNode(statement.declaration) ? statement.declaration : statement;
    if (declared.type === "ClassDeclaration" || declared.type === "ClassExpression") {
      const members = declared.body.body;
      const commentsOf = (k: number) => src.slice(members[k - 1]?.end ?? declared.body.start, members[k].start);
      classes.push(members.flatMap((m, k) => ("value" in m ? functionsHeld(src, m.value, `${declared.id?.name ?? "default"}.${src.slice(m.key.start, m.key.end)}`, commentsOf(k)) : [])));
    } else if (declared.type === "VariableDeclaration") {
      for (const { id, init } of declared.declarations) {
        const name = id.type === "Identifier" ? id.name : src.slice(id.start, id.end);
        if (declared === statement && declared.kind === "const") kept.add(name);
        ofFile.push(...functionsHeld(src, init, name, comments));
      }
    } else ofFile.push(...functionsHeld(src, declared, declared.type === "FunctionDeclaration" ? (declared.id?.name ?? "default") : "default", comments));
  });
  for (const statement of body) {
    if (statement.type === "ExportNamedDeclaration") for (const { local } of statement.specifiers) kept.delete(src.slice(local.start, local.end));
    if (statement.type === "ExportDefaultDeclaration") kept.delete(src.slice(statement.declaration.start, statement.declaration.end));
  }
  const hasNonPure = (list: FoundFunction[]) => list.some(({ tag }) => tag === "non-pure");
  const partsOf = (list: FoundFunction[], isBesideNonPure: boolean): PurePart[] =>
    list.filter(({ tag }) => tag === "pure" || tag === null).map((found) => ({
      name: found.name,
      code: codeOf(src, found),
      isSmallArrow: found.node.type === "ArrowFunctionExpression" && kept.has(found.name.split(".")[0]) && bodyOf(src, found).split("\n").length <= 3,
      isBesideNonPure,
    }));
  return [...classes.flatMap((list) => partsOf(list, hasNonPure(list))), ...partsOf(ofFile, hasNonPure([...ofFile, ...classes.flat()]))];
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
