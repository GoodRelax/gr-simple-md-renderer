import { parseAst } from "vite";
import { isAstNode } from "./runtimeAst.ts";
import type { AstNode } from "./runtimeAst.ts";

// Spec: 5.16.7.

// Why: Nobody can tell where such an import leads, so it counts as an import of the outermost.
export const COMPUTED = "import(...) of something else than a plain string";

export type Read = { imports: string[]; names: Set<string>; declared: Set<string> };

/** Summary: The map shall give, by the key of a node, the kinds of nodes that declare a name there. */
const DECLARING: Record<string, RegExp> = {
  id: /^(?:VariableDeclarator|Function|Class|TS(?:TypeAlias|Interface|Enum|Declare))/,
  params: /./,
  parameters: /^TSIndexSignature$/,
  param: /^CatchClause$/,
  local: /^Import/,
  name: /^TSTypeParameter$/,
  key: /^TSMappedType$/,
};
// Why: A type name can stand in such a place too (typeAnnotation), and it is used there, not declared.
const PATTERN_KEYS = ["properties", "value", "elements", "left", "argument", "parameter"];

/** Summary: The function shall return the names that a binding declares: a plain name, or those inside a pattern. */
function namesOfBinding(node: AstNode): string[] {
  if (node.type === "Identifier") return [(node as { name: string }).name];
  return PATTERN_KEYS.flatMap((key) => [(node as unknown as Record<string, unknown>)[key]].flat().filter(isAstNode).flatMap(namesOfBinding));
}

/** Summary: The function shall return what a source imports, types included, the names it uses as variables and types, and the names it declares itself. */
export function read(source: string): Read {
  const found: Read = { imports: [], names: new Set(), declared: new Set() };
  const visit = (node: AstNode, parentKey: string, parent: AstNode | null, isAmbient: boolean) => {
    const { source: from, argument } = node as { source?: unknown; argument?: unknown };
    const target = from ?? argument;
    if (/^(?:Import|Export|TSImport)/.test(node.type) && isAstNode(target)) {
      const value = (target as { value?: unknown; literal?: { value?: unknown } }).value ?? (target as { literal?: { value?: unknown } }).literal?.value;
      found.imports.push(typeof value === "string" ? value : COMPUTED);
    }
    const isPartOfName = parentKey === "label" || (parent?.type === "TSQualifiedName" && parentKey === "right");
    const isPart = isPartOfName || ((parentKey === "property" || parentKey === "key") && !(parent as { computed?: boolean } | null)?.computed);
    // Why: The parser gives the "const" of "as const" as the name of a type, but it is a word of the language and can name nothing.
    if (node.type === "Identifier" && !isPart && (node as { name: string }).name !== "const") found.names.add((node as { name: string }).name);
    // Why: "declare" says that a name is there already, so what it names comes from outside.
    const isDeclaring = parent !== null && !(isAmbient && parentKey === "id") && DECLARING[parentKey]?.test(parent.type);
    if (isDeclaring) for (const name of namesOfBinding(node)) found.declared.add(name);
    for (const [key, value] of Object.entries(node)) {
      for (const child of Array.isArray(value) ? value : [value]) if (isAstNode(child)) visit(child, key, node, isAmbient || (node as { declare?: boolean }).declare === true);
    }
  };
  visit(parseAst(source, { lang: "ts" }) as unknown as AstNode, "", null, false);
  return found;
}
