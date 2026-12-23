import { parseAst } from "vite";
import { isAstNode } from "./runtimeAst.ts";
import type { AstNode } from "./runtimeAst.ts";

// Spec: 5.16.7.

// Why: Nobody can tell where such an import leads, so it counts as an import of the outermost.
export const COMPUTED = "import(...) of something else than a plain string";

export type Read = { imports: string[]; names: Set<string> };

/** Summary: The function shall return what a source imports, types included, and the names it uses as variables and types. */
export function read(source: string): Read {
  const found: Read = { imports: [], names: new Set() };
  const visit = (node: AstNode, parentKey: string, parent: AstNode | null) => {
    const { source: from, argument } = node as { source?: unknown; argument?: unknown };
    const target = from ?? argument;
    if (/^(?:Import|Export|TSImport)/.test(node.type) && isAstNode(target)) {
      const value = (target as { value?: unknown; literal?: { value?: unknown } }).value ?? (target as { literal?: { value?: unknown } }).literal?.value;
      found.imports.push(typeof value === "string" ? value : COMPUTED);
    }
    const isPart = (parentKey === "property" || parentKey === "key") && !(parent as { computed?: boolean } | null)?.computed;
    if (node.type === "Identifier" && !isPart) found.names.add((node as { name: string }).name);
    for (const [key, value] of Object.entries(node)) {
      for (const child of Array.isArray(value) ? value : [value]) if (isAstNode(child)) visit(child, key, node);
    }
  };
  visit(parseAst(source, { lang: "ts" }) as unknown as AstNode, "", null);
  return found;
}
