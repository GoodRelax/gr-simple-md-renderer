import { parseAst } from "vite";
import type { ESTree } from "vite";

// Why: The checks of src/js judge the code that runs, so they read the tree of a .ts file without its types: the same tree as the code has after the types are stripped, with the offsets of the .ts text.

export type AstNode = ESTree.Node;

// Why: These wrap an expression and disappear with the types, so the expression takes their place.
const TYPE_WRAPPERS = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSTypeAssertion", "TSInstantiationExpression"]);
const TYPE_FIELDS = new Set(["typeAnnotation", "returnType", "typeParameters", "typeArguments", "superTypeArguments", "implements"]);

export function isAstNode(value: unknown): value is AstNode {
  return typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";
}

/** Summary: The function shall tell whether a node is gone once the types are stripped. */
function isTypeOnly(node: AstNode): boolean {
  if (TYPE_WRAPPERS.has(node.type)) return false;
  const { declare, importKind, exportKind } = node as { declare?: boolean; importKind?: string; exportKind?: string };
  return node.type.startsWith("TS") || declare === true || importKind === "type" || exportKind === "type";
}

function eraseTypes(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter((item) => !isAstNode(item) || !isTypeOnly(item)).map(eraseTypes);
  if (!isAstNode(value)) return value;
  if (TYPE_WRAPPERS.has(value.type)) return eraseTypes((value as ESTree.TSAsExpression).expression);
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) if (!TYPE_FIELDS.has(key)) out[key] = eraseTypes(child);
  return out;
}

/** Summary: The function shall parse a .ts (or .js) source and return its tree without the types. */
export function parseRuntimeAst(src: string): ESTree.Program {
  return eraseTypes(parseAst(src, { lang: "ts" })) as ESTree.Program;
}
