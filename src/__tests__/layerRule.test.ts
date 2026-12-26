import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, relative, resolve } from "node:path";
import { listFiles } from "./helpers/listFiles.ts";
import { COMPUTED, read } from "./helpers/moduleReads.ts";
import { outsideNamesOf, packagesIn, TYPE_NAMES } from "./helpers/outsideNames.ts";
import { OUTSIDE, partRows } from "../../tools/partSurfaces.mjs";

// Spec: 5.16.7, AT-LAY.
// Summary: The tests shall hold the dependency rule: a file of src/js imports only files of its own layer or of a layer further in, and the two inner layers know no element of the page.
// Why: The layers are read from the two lists of the spec (3.2), so the spec and the code cannot part, and a new file fails until the spec gives it a layer.
// Why: A file that only makes and connects the parts stands outside the layers: it may import every file, and no file of a layer may import it.

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const jsDir = resolve(root, "src/js");

const COMPOSER = "main.ts";
const LAYERS = ["Entity", "Use Case", "Adapter", "Framework", OUTSIDE];
const USE_CASE = LAYERS.indexOf("Use Case");

// Why: File and FileSystemFileHandle are not in the pattern, because the save use cases hand a file on and touch no page with it.
const PAGE_NAMES =
  /^(?:globalThis|self|document|window|location|navigator|alert|confirm|prompt|matchMedia|getComputedStyle|getSelection|(?:request|cancel)(?:AnimationFrame|IdleCallback)|scroll(?:To|By)|Window|Document|DocumentFragment|Element|Node|NodeList|ParentNode|ChildNode|Range|Selection|Text|EventTarget|(?:[A-Z][A-Za-z]*)?Event|(?:HTML|SVG)[A-Z][A-Za-z]*|DOM(?:Rect|Parser|StringMap|TokenList)|(?:Mutation|Resize|Intersection)Observer)$/;

/** Why: They belong to the browser and to no page: the clock, the addresses, the text codecs, and the file that the save use cases hand on (AT-ARC-08 holds which files may still name the last). */
const HOST_NAMES = ["File", "FileSystemFileHandle", "TextDecoder", "TextEncoder", "URL", "performance", "setTimeout"];

/** Summary: The function shall read the layer of each file from the lists of the spec (3.2), by its path under src/js. */
function readLayers(): Map<string, number> {
  const rows = partRows(readFileSync(resolve(root, "spec/grsmd_gen2_spec_ja.md"), "utf8").replaceAll("\r\n", "\n"));
  const layers = new Map(rows.map(({ path, layer }) => [path, LAYERS.indexOf(layer)]));
  if (layers.size !== rows.length) throw new Error("two rows for one file");
  return layers;
}

const pathOf = (file: string) => relative(jsDir, file).replaceAll("\\", "/");
const FILES = listFiles(jsDir, /\.ts$/).map(pathOf);
const layers = readLayers();
const layerOf = (path: string): number | undefined => layers.get(path);

/** Summary: The function shall return the path under src/js that an import of a file leads to, or null for a package. */
function importedPath(file: string, specifier: string): string | null {
  return specifier.startsWith(".") ? pathOf(resolve(jsDir, dirname(file), specifier)) : null;
}

const sourceOf = (path: string) => readFileSync(resolve(jsDir, path), "utf8");
const isInner = (file: string) => (layerOf(file) as number) <= USE_CASE;

/** Summary: The function shall return the imports of a file that lead further out, to a file without a layer, or nobody knows where; a file outside the layers may import all but the composer. */
function outwardImports(file: string, source: string): string[] {
  const isOutward = (specifier: string) => {
    const path = importedPath(file, specifier);
    if (LAYERS[layerOf(file) as number] === OUTSIDE) return path === COMPOSER;
    return specifier === COMPUTED || (path !== null && (layerOf(path) ?? LAYERS.length) > (layerOf(file) as number));
  };
  return read(source).imports.filter(isOutward).map((specifier) => `${file} -> ${importedPath(file, specifier) ?? specifier}`);
}

const packagesOf = (file: string, source: string) => packagesIn(source).filter((specifier) => specifier !== COMPUTED).map((specifier) => `${file} -> ${specifier}`);
const foreignNamesOf = (source: string) => outsideNamesOf(source).filter((name) => !HOST_NAMES.includes(name));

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
    expect([...layers.keys()].filter((name) => !FILES.includes(name))).toEqual([]);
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

  it.each([
    ["the composer from a file outside the layers", "main.ts", 'import "./main.ts";', ["main.ts -> main.ts"]],
    ["the composer from the outermost layer", "classes/UIController.ts", 'import "../main.ts";', ["classes/UIController.ts -> main.ts"]],
    ["nothing outward in the composer", "main.ts", 'import UIController from "./classes/UIController.ts";', []],
  ])("AT-LAY-11 should find an import of %s", (_name, file, source, found) => {
    expect(LAYERS[layerOf(COMPOSER) as number]).toBe(OUTSIDE);
    expect(outwardImports(file, source)).toEqual(found);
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

  it("AT-LAY-09 should use in the inner layers no name from outside but the language, the helper types, the clock, the addresses, the text codecs and the file handed on", () => {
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
