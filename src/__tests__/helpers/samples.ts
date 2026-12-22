import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import { CONFIG } from "../../js/config.ts";
import { nestingLimit } from "../../js/nestingLimit.ts";
import { useLongTextRules } from "../../js/longTextRules.ts";

const here = dirname(fileURLToPath(import.meta.url));
const docsDir = resolve(here, "../../../docs");
const fixtureDir = resolve(here, "../fixtures/inplace-edit");

const toLf = (s: string) => s.replace(/\r\n?/g, "\n");

/**
 * Read docs/<name> and normalize CRLF and lone CR to LF.
 * The working tree may hold CRLF (core.autocrlf=true), so tests never read samples directly.
 * @param name - file name under docs/
 */
export function loadSampleLf(name: string): string {
  return toLf(readFileSync(resolve(docsDir, name), "utf8"));
}

/** Read src/__tests__/fixtures/inplace-edit/<name> as LF text. */
export function loadFixtureLf(name: string): string {
  return toLf(readFileSync(resolve(fixtureDir, name), "utf8"));
}

/** @returns fixture file names */
export function listFixtures(): string[] {
  return readdirSync(fixtureDir).filter((n) => n.endsWith(".md")).sort();
}

/** LF -> CRLF. */
export function toCrlf(s: string): string {
  return s.replace(/\n/g, "\r\n");
}

/** UTF-8 bytes of s, with the BOM (EF BB BF) in front. */
export function withBom(s: string): Uint8Array<ArrayBuffer> {
  const body = new TextEncoder().encode(s);
  const out = new Uint8Array(body.length + 3);
  out.set([0xef, 0xbb, 0xbf], 0);
  out.set(body, 3);
  return out;
}

/** The same lexer setup as main.ts: Marked + markedKatex({ throwOnError: false }) + nestingLimit. */
export function makeLexer() {
  const marked = new Marked();
  marked.use(markedKatex({ throwOnError: false }));
  useLongTextRules();
  marked.use(nestingLimit(CONFIG.nesting));
  return (src: string) => marked.lexer(src);
}

/**
 * sample-data-2.md repeated `units` times; after each of the first
 * `duplicates` copies, a reference definition and a second definition of the
 * same label (case differs), which marked skips. Deterministic.
 * @param duplicates - defaults to units
 */
export function makeDocWithDuplicateDefs(units: number, duplicates: number = units): string {
  const unit = loadSampleLf("sample-data-2.md");
  let doc = "";
  for (let i = 0; i < units; i++) {
    doc += `${unit}\n`;
    if (i < duplicates) doc += `[dup${i}]: https://example.com/a${i}\n\n[DUP${i}]: https://example.com/b${i}\n\n`;
  }
  return doc;
}

/**
 * A Markdown document of text, code, tables and headings only (no diagrams,
 * no math), as PRT-U25 prescribes: sample-data-2.md (LF) without its mermaid
 * and plantuml fences, its $$ blocks and its inline $...$ (each replaced by
 * "x"); every heading of copy k gets "[k] " after its hashes; copies are
 * joined with a blank line (two newlines after each). By default as many
 * copies as make the text at least 1 MiB (121 copies, 1,051,590 bytes).
 */
export function makeOneMegabyteTextDoc(copies?: number): string {
  let unit = loadSampleLf("sample-data-2.md");
  unit = unit.replace(/^```(mermaid|plantuml)\n[\s\S]*?^```\n\n?/gm, "");
  unit = unit.replace(/^\$\$\n[\s\S]*?^\$\$\n\n?/gm, "");
  unit = unit.replace(/\$[^$\n]+\$/g, "x");
  const copy = (k: number) => unit.replace(/^(#{1,6}) /gm, (_m, hashes) => `${hashes} [${k}] `);
  let doc = "";
  const bytes = () => new TextEncoder().encode(doc).length;
  for (let k = 1; copies === undefined ? bytes() < 1048576 : k <= copies; k++) doc += `${copy(k)}\n\n`;
  return doc;
}

/**
 * sample-data-2.md (LF) repeated with one newline between copies until the
 * text is at least 1 MiB, then cut at the first blank line after 1 MiB.
 * Deterministic (test-design 7.3).
 */
export function makeOneMegabyteDoc() {
  const unit = loadSampleLf("sample-data-2.md");
  const MIB = 1024 * 1024;
  let doc = "";
  while (doc.length < MIB + unit.length) doc += unit + "\n";
  const cut = doc.indexOf("\n\n", MIB);
  return doc.slice(0, cut + 1);
}
