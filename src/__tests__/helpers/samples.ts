import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import { CONFIG } from "../../js/config.ts";
import { createNestingLimiter } from "../../js/nestingLimit.ts";
import { useLongTextRules } from "../../js/longTextRules.ts";

const here = dirname(fileURLToPath(import.meta.url));
const docsDir = resolve(here, "../../../docs");
const fixtureDir = resolve(here, "../fixtures/inplace-edit");

const toLf = (s: string) => s.replace(/\r\n?/g, "\n");

/**
 * Why: The working tree may hold CRLF (core.autocrlf=true), so a test never reads a sample directly.
 * @param name - file name under docs/
 */
export function loadSampleLf(name: string): string {
  return toLf(readFileSync(resolve(docsDir, name), "utf8"));
}

export function loadFixtureLf(name: string): string {
  return toLf(readFileSync(resolve(fixtureDir, name), "utf8"));
}

/** @returns fixture file names */
export function listFixtures(): string[] {
  return readdirSync(fixtureDir).filter((n) => n.endsWith(".md")).sort();
}

export function toCrlf(s: string): string {
  return s.replace(/\n/g, "\r\n");
}

/** Why: The BOM is the bytes EF BB BF. */
export function withBom(s: string): Uint8Array<ArrayBuffer> {
  const body = new TextEncoder().encode(s);
  const out = new Uint8Array(body.length + 3);
  out.set([0xef, 0xbb, 0xbf], 0);
  out.set(body, 3);
  return out;
}

/** Why: The lexer has the same setup as the one of main.ts. */
export function makeLexer() {
  const marked = new Marked();
  marked.use(markedKatex({ throwOnError: false }));
  useLongTextRules();
  marked.use(createNestingLimiter(CONFIG.nesting));
  return (src: string) => marked.lexer(src);
}

/**
 * Summary: The function shall repeat sample-data-2.md `units` times, with a reference definition and a second definition of the same label (case differs), which marked skips, after each of the first `duplicates` copies.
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
 * Spec: PRT-U25.
 * Summary: The function shall make a document of text, code, tables and headings only from sample-data-2.md: without its mermaid and plantuml fences and its $$ blocks, with "x" for each inline $...$, with "[k] " after the hashes of every heading of copy k, and with a blank line between copies.
 * Why: 121 copies (1,051,590 bytes) are the first number that makes at least 1 MiB.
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

/** Summary: The function shall repeat sample-data-2.md with one newline between copies, up to the first blank line after 1 MiB. */
export function makeOneMegabyteDoc() {
  const unit = loadSampleLf("sample-data-2.md");
  const MIB = 1024 * 1024;
  let doc = "";
  while (doc.length < MIB + unit.length) doc += unit + "\n";
  const cut = doc.indexOf("\n\n", MIB);
  return doc.slice(0, cut + 1);
}
