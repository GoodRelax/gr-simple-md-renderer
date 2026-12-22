import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, relative, resolve } from "node:path";
import { parseAst } from "vite";
import { listFiles } from "./helpers/listFiles.ts";
import { isAstNode } from "./helpers/runtimeAst.ts";
import type { AstNode } from "./helpers/runtimeAst.ts";

// Spec: 5.16.7, AT-LAY.
// Summary: The tests shall hold the dependency rule: a file of src/js imports only files of its own layer or of a layer further in, and the two inner layers know no element of the page.
// Why: The layers are read from the two lists of the spec (3.2), so the spec and the code cannot part, and a new file fails until the spec gives it a layer.

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const jsDir = resolve(root, "src/js");

// Why: main.ts composes the parts, so it stands outside the layers.
const COMPOSER = "main.ts";
const LAYERS = ["Entity", "Use Case", "Adapter", "Framework"];
const USE_CASE = LAYERS.indexOf("Use Case");

/**
 * Summary: The list shall hold what still breaks the rule for the inner layers, each with the step of the ca-ports work that ends it.
 * Why: A line that is done must go from the list, or the test fails, so the list only gets shorter.
 */
const OPEN: { file: string; imports: string; endsWith: string }[] = [
  { file: "classes/InlineRuns.ts", imports: "marked", endsWith: "C3" },
  { file: "classes/MarkdownBlockModel.ts", imports: "marked", endsWith: "C3" },
  { file: "classes/MarkdownTextOps.ts", imports: "marked", endsWith: "C3" },
  { file: "renderingPorts.ts", imports: "marked", endsWith: "C3" },
  { file: "spellWords.ts", imports: "marked", endsWith: "C3" },
];

// Why: File and FileSystemFileHandle are not in the pattern, because the save use cases hand a file on and touch no page with it.
const PAGE_NAMES =
  /^(?:document|window|navigator|Window|Document|DocumentFragment|Element|Node|NodeList|ParentNode|ChildNode|Range|Selection|Text|EventTarget|(?:[A-Z][A-Za-z]*)?Event|(?:HTML|SVG)[A-Z][A-Za-z]*|DOM(?:Rect|Parser|StringMap|TokenList)|(?:Mutation|Resize|Intersection)Observer)$/;

/** Summary: The function shall read the layer of each file from the lists of the spec (3.2), by its path under src/js; a name that ends with "/" stands for a folder. */
function readLayers(): Map<string, number> {
  const spec = readFileSync(resolve(root, "spec/grsmd_gen2_spec_ja.md"), "utf8");
  const layers = new Map<string, number>();
  for (const [, name, layer] of spec.matchAll(/^\| `([\w./]+)` \| (Entity|Use Case|Adapter|Framework) \| [^|\n]+ \|/gm)) {
    const path = /[./]/.test(name) ? name : `classes/${name}.ts`;
    if (layers.has(path)) throw new Error(`two layers for ${path}`);
    layers.set(path, LAYERS.indexOf(layer));
  }
  return layers;
}

const pathOf = (file: string) => relative(jsDir, file).replaceAll("\\", "/");
const FILES = listFiles(jsDir, /\.ts$/).map(pathOf).filter((path) => path !== COMPOSER);
const layers = readLayers();
const layerOf = (path: string): number | undefined => layers.get(path) ?? layers.get(`${path.split("/")[0]}/`);

type Read = { imports: string[]; names: Set<string> };

/** Summary: The function shall return what a source imports, types included, and the names it uses as variables and types. */
function read(source: string): Read {
  const found: Read = { imports: [], names: new Set() };
  const visit = (node: AstNode, parentKey: string, parent: AstNode | null) => {
    const { source: from, argument } = node as { source?: unknown; argument?: unknown };
    const target = from ?? argument;
    if (/^(?:Import|Export|TSImport)/.test(node.type) && isAstNode(target)) {
      const value = (target as { value?: unknown; literal?: { value?: unknown } }).value ?? (target as { literal?: { value?: unknown } }).literal?.value;
      if (typeof value === "string") found.imports.push(value);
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

/** Summary: The function shall return the path under src/js that an import of a file leads to, or null for a package. */
function importedPath(file: string, specifier: string): string | null {
  return specifier.startsWith(".") ? pathOf(resolve(jsDir, dirname(file), specifier)) : null;
}

const readFile = (path: string) => read(readFileSync(resolve(jsDir, path), "utf8"));

describe("AT-LAY the dependency rule (5.16.7)", () => {
  it("AT-LAY-01 the reader finds imports of values, of types and at run time, and tells a name from a part of another", () => {
    const { imports, names } = read(`
      import a, { type B } from "./a.ts";
      import type C from "c";
      export { d } from "./d.ts";
      type E = import("e").E;
      const f = () => import("./f.ts");
      const g = { document: 1 }; g.window; const h: HTMLElement = document.body;
    `);
    expect(imports).toEqual(["./a.ts", "c", "./d.ts", "e", "./f.ts"]);
    expect([...names].filter((name) => PAGE_NAMES.test(name)).sort()).toEqual(["HTMLElement", "document"]);
  });

  it("AT-LAY-02 the spec gives each file of src/js one layer, and no other file", () => {
    expect(FILES.filter((path) => layerOf(path) === undefined)).toEqual([]);
    expect([...layers.keys()].filter((name) => !FILES.some((path) => path === name || (name.endsWith("/") && path.startsWith(name))))).toEqual([]);
  });

  it("AT-LAY-03 no file imports a file of a layer further out, types included", () => {
    const outward = FILES.flatMap((file) =>
      readFile(file).imports
        .map((specifier) => importedPath(file, specifier))
        .filter((path): path is string => path !== null)
        .filter((path) => path === COMPOSER || (layerOf(path) as number) > (layerOf(file) as number))
        .map((path) => `${file} -> ${path}`),
    );
    expect(outward).toEqual([]);
  });

  it("AT-LAY-04 the inner layers import no package, but for the open list", () => {
    const found = FILES.filter((file) => (layerOf(file) as number) <= USE_CASE).flatMap((file) =>
      [...new Set(readFile(file).imports)].filter((specifier) => importedPath(file, specifier) === null).map((specifier) => `${file} -> ${specifier}`),
    );
    expect(found.sort()).toEqual(OPEN.map(({ file, imports }) => `${file} -> ${imports}`).sort());
    for (const { file, endsWith } of OPEN) expect(endsWith, file).toMatch(/^C[3-8][a-i]?$/);
  });

  it("AT-LAY-05 the inner layers name no page, element, node, range or event", () => {
    const found = FILES.filter((file) => (layerOf(file) as number) <= USE_CASE).flatMap((file) =>
      [...readFile(file).names].filter((name) => PAGE_NAMES.test(name)).map((name) => `${file}: ${name}`),
    );
    expect(found).toEqual([]);
  });
});
