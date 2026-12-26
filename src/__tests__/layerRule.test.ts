import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, relative, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { listFiles } from "./helpers/listFiles.ts";
import { COMPUTED, read } from "./helpers/moduleReads.ts";

// Spec: 5.16.7, AT-LAY.
// Summary: The tests shall hold the dependency rule: a file of src/js imports only files of its own layer or of a layer further in, and the two inner layers know no element of the page.
// Why: The layers are read from the two lists of the spec (3.2), so the spec and the code cannot part, and a new file fails until the spec gives it a layer.

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const jsDir = resolve(root, "src/js");

// Why: main.ts composes the parts, so it stands outside the layers.
const COMPOSER = "main.ts";
const LAYERS = ["Entity", "Use Case", "Adapter", "Framework"];
const USE_CASE = LAYERS.indexOf("Use Case");

// Why: File and FileSystemFileHandle are not in the pattern, because the save use cases hand a file on and touch no page with it.
const PAGE_NAMES =
  /^(?:globalThis|self|document|window|location|navigator|alert|confirm|prompt|matchMedia|getComputedStyle|getSelection|(?:request|cancel)(?:AnimationFrame|IdleCallback)|scroll(?:To|By)|Window|Document|DocumentFragment|Element|Node|NodeList|ParentNode|ChildNode|Range|Selection|Text|EventTarget|(?:[A-Z][A-Za-z]*)?Event|(?:HTML|SVG)[A-Z][A-Za-z]*|DOM(?:Rect|Parser|StringMap|TokenList)|(?:Mutation|Resize|Intersection)Observer)$/;

// Why: A list of what the inner layers may use finds also a name that nobody thought of (fetch, Worker, location, ...).
// Why: eval and Function run a text as code, which can reach the page without naming it.
const LANGUAGE_NAMES = (runInNewContext("Object.getOwnPropertyNames(globalThis)") as string[]).filter((name) => !["eval", "Function", "globalThis"].includes(name));
const TYPE_NAMES = ["ArrayBufferLike", "ArrayLike", "Generator", "NonNullable", "Partial", "Pick", "Readonly", "ReadonlyArray", "ReadonlySet", "Record", "RegExpExecArray", "ReturnType"];
/** Why: They belong to the browser and to no page: the clocks, the text codecs, and the file that the save use cases hand on. */
const HOST_NAMES = ["File", "FileSystemFileHandle", "TextDecoder", "TextEncoder", "clearTimeout", "performance", "setTimeout"];
const INNER_NAMES = new Set([...LANGUAGE_NAMES, ...TYPE_NAMES, ...HOST_NAMES]);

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

/** Summary: The function shall return the path under src/js that an import of a file leads to, or null for a package. */
function importedPath(file: string, specifier: string): string | null {
  return specifier.startsWith(".") ? pathOf(resolve(jsDir, dirname(file), specifier)) : null;
}

const sourceOf = (path: string) => readFileSync(resolve(jsDir, path), "utf8");
const isInner = (file: string) => (layerOf(file) as number) <= USE_CASE;

/** Summary: The function shall return the imports of a file that lead further out, to a file without a layer, or nobody knows where. */
function outwardImports(file: string, source: string): string[] {
  const isOutward = (specifier: string) => {
    if (specifier === COMPUTED) return true;
    const path = importedPath(file, specifier);
    return path !== null && (layerOf(path) ?? LAYERS.length) > (layerOf(file) as number);
  };
  return read(source).imports.filter(isOutward).map((specifier) => `${file} -> ${importedPath(file, specifier) ?? specifier}`);
}

const packagesOf = (file: string, source: string) =>
  [...new Set(read(source).imports)].filter((specifier) => specifier !== COMPUTED && importedPath(file, specifier) === null).map((specifier) => `${file} -> ${specifier}`);

/** Summary: The function shall return the names that a source takes from outside, but for those that the inner layers may use. */
function foreignNamesOf(source: string): string[] {
  const { names, declared } = read(source);
  return [...names].filter((name) => !declared.has(name) && !INNER_NAMES.has(name));
}

const pageNamesOf = (source: string) => [...read(source).names].filter((name) => PAGE_NAMES.test(name));

describe("AT-LAY the dependency rule (5.16.7)", () => {
  it("AT-LAY-01 should find imports of values, of types and at run time in the reader, and tell a name from a part of another", () => {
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

  it("AT-LAY-02 should give each file of src/js one layer in the spec, and no other file", () => {
    expect(FILES.filter((path) => layerOf(path) === undefined)).toEqual([]);
    expect([...layers.keys()].filter((name) => !FILES.some((path) => path === name || (name.endsWith("/") && path.startsWith(name))))).toEqual([]);
  });

  it("AT-LAY-03 should import no file of a layer further out or of none from any file, types included", () => {
    expect(FILES.flatMap((file) => outwardImports(file, sourceOf(file)))).toEqual([]);
  });

  it("AT-LAY-04 should import no package from the inner layers, types included", () => {
    expect(FILES.filter(isInner).flatMap((file) => packagesOf(file, sourceOf(file)))).toEqual([]);
    expect(packagesOf("textSearch.ts", 'import type { Token } from "marked";')).toEqual(["textSearch.ts -> marked"]);
  });

  it("AT-LAY-05 should name no page, element, node, range or event in the inner layers", () => {
    expect(FILES.filter(isInner).flatMap((file) => pageNamesOf(sourceOf(file)).map((name) => `${file}: ${name}`))).toEqual([]);
  });

  it.each([
    ["a layer further out", 'import type A from "./LocalFileAccess.ts";', "classes/LocalFileAccess.ts"],
    ["the composer", 'import "../main.ts";', "main.ts"],
    ["a style sheet", 'import "../../css/style.css";', "../css/style.css"],
    ["the text of a file", 'import a from "../textSearch.ts?raw";', "textSearch.ts?raw"],
    ["a computed name", "const load = (name: string) => import(name);", COMPUTED],
    ["a template", "const load = () => import(`../utils.ts`);", COMPUTED],
  ])("AT-LAY-06 should find a planted import of %s", (_name, source, to) => {
    expect(outwardImports("classes/WriteDocumentFile.ts", source)).toEqual([`classes/WriteDocumentFile.ts -> ${to}`]);
  });

  // Why: The rules that go into marked name its types, so they stand beside the class behind the port, and the inner layers must not reach marked through them.
  it("AT-LAY-08 should keep every file that imports marked in the Adapter layer, and find no import of one from the inner layers", () => {
    const readers = FILES.filter((file) => packagesOf(file, sourceOf(file)).includes(`${file} -> marked`));
    expect(readers.sort()).toEqual(["classes/MarkedParser.ts", "lazyMath.ts", "longTextRules.ts", "nestingLimit.ts"]);
    expect(readers.filter((file) => LAYERS[layerOf(file) as number] !== "Adapter")).toEqual([]);
    const isReader = (file: string, specifier: string) => readers.includes(importedPath(file, specifier) as string);
    expect(FILES.filter(isInner).filter((file) => read(sourceOf(file)).imports.some((specifier) => isReader(file, specifier)))).toEqual([]);
    expect(outwardImports("textSearch.ts", 'import { createNestingLimiter } from "./nestingLimit.ts";')).toEqual(["textSearch.ts -> nestingLimit.ts"]);
  });

  it("AT-LAY-09 should use in the inner layers no name from outside but the language, the helper types, the clocks, the text codecs and the file handed on", () => {
    expect(FILES.filter(isInner).flatMap((file) => foreignNamesOf(sourceOf(file)).map((name) => `${file}: ${name}`))).toEqual([]);
    const used = new Set(FILES.filter(isInner).flatMap((file) => [...read(sourceOf(file)).names]));
    expect([...TYPE_NAMES, ...HOST_NAMES].filter((name) => !used.has(name))).toEqual([]);
  });

  it.each([
    ["location.href", "location"],
    ["declare const fetch: (address: string) => void; fetch('x')", "fetch"],
    ["declare function open(address: string): void; open('x')", "open"],
    ["eval(a)", "eval"],
    ["new Function(a)", "Function"],
    ["new Worker(a)", "Worker"],
    ["type A = { [key in Keys]: Blob }", "Blob"],
    ["(a: Highlight) => a", "Highlight"],
  ])("AT-LAY-10 should find a planted %s beside names that the source declares", (source, name) => {
    const own = "import { a } from './a.ts'; const kinds = ['x'] as const; a(kinds); type Keys = 'x'; type Pair<T> = [first: T, second: T]; const { b: [c = 1], ...d } = a; try { c(d); } catch (error) { a(error); } function f(g: Pair<number>) { return g; } f;";
    expect(foreignNamesOf(own)).toEqual([]);
    expect(foreignNamesOf(`${own} ${source};`)).toEqual([name]);
  });

  it.each([
    ["globalThis.document.title", "globalThis"],
    ["getComputedStyle(a)", "getComputedStyle"],
    ["requestAnimationFrame(a)", "requestAnimationFrame"],
    ["alert(a)", "alert"],
    ["const place = location", "location"],
    ["document.body", "document"],
    ["(a as HTMLElement)", "HTMLElement"],
  ])("AT-LAY-07 should find a planted %s", (source, name) => {
    expect(pageNamesOf(`${source};`)).toEqual([name]);
  });
});
