import { describe, it, expect } from "vitest";
import { splitMarkdownWrapper } from "../js/textTransforms.ts";
import { decodeFileBytes } from "../js/textEncoding.ts";
import { loadedMarkdown } from "./helpers/fakeFs.ts";
import DocumentSession from "../js/classes/DocumentSession.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import {
  loadSampleLf,
  loadFixtureLf,
  listFixtures,
  toCrlf,
  withBom,
  makeLexer,
} from "./helpers/samples.ts";

// Why: Line endings never come from the working tree, so every input is read as LF and the CRLF / BOM variants are built here (F5).

const lexer = makeLexer();

// Why: Heavy tests (about 1 s alone, 2 s or more when the machine is busy) get an explicit timeout so CPU load cannot fail them; the global 5 s default stays.
const HEAVY_TEST_TIMEOUT_MS = 30000;
const SAMPLES = ["sample-data.md", "sample-data.txt", "sample-data-2.md", "sample-data-2.txt"];
const NUL = String.fromCharCode(0);
const NBSP = String.fromCharCode(160);
const EXTRA = [
  ["nul.md", `a${NUL}b\n\nc\n`],
  ["nbsp.md", `a${NBSP}b\n\n${NBSP}\n\nc\n`],
];

function sessionFromBytes(bytes: Uint8Array<ArrayBuffer>, lastModified: number, id: number) {
  const { text, hasBom } = decodeFileBytes(bytes);
  return DocumentSession.fromFile(loadedMarkdown(text, { hasBom, bytes, lastModified }), id);
}

function fileTextThroughModel(session: DocumentSession) {
  const m = MarkdownBlockModel.fromBody(session.getBaselineBodyText(), lexer, 1);
  return session.toFileText(m.toBody());
}

describe("round trips through the block model (INV-41, INV-44, INV-38)", () => {
  it.each(SAMPLES)("AT-RT-01 should give back the body through split, fromBody and toBody (%s)", (name) => {
    const { body } = splitMarkdownWrapper(loadSampleLf(name));
    expect(MarkdownBlockModel.fromBody(body, lexer, 1).toBody()).toBe(body);
  });

  it.each(SAMPLES)("AT-RT-02 should give back the CRLF file unchanged (%s)", (name) => {
    const crlf = toCrlf(loadSampleLf(name));
    const s = DocumentSession.fromFile(loadedMarkdown(crlf, { lastModified: 1 }), 1);
    expect(fileTextThroughModel(s)).toBe(crlf);
  });

  it.each(SAMPLES.flatMap((n) => [[n, "LF"], [n, "CRLF"]]))(
    "AT-RT-03 should give back the BOM file byte for byte (%s, %s)",
    (name, eol) => {
      const lf = loadSampleLf(name);
      const text = eol === "CRLF" ? toCrlf(lf) : lf;
      const bytes = withBom(text);
      const s = sessionFromBytes(bytes, 5, 1);
      expect(s.hasBom).toBe(true);
      expect([...new TextEncoder().encode(fileTextThroughModel(s))]).toEqual([...bytes]);
    },
  );

  const fixtureCases: [name: string, variant: string, text: string, bom: boolean][] = [
    ...listFixtures().map((n) => [n, loadFixtureLf(n)]),
    ...EXTRA,
  ].flatMap(([n, lf]): [string, string, string, boolean][] => [
    [n, "LF", lf, false],
    [n, "CRLF", toCrlf(lf), false],
    [n, "LF+BOM", lf, true],
    [n, "CRLF+BOM", toCrlf(lf), true],
  ]);

  it.each(fixtureCases)("AT-RT-04 should round-trip fixture %s (%s)", (_n, _v, text, bom) => {
    const bytes = bom ? withBom(text) : new TextEncoder().encode(text);
    const s = sessionFromBytes(bytes, 1, 1);
    const body = s.getBaselineBodyText();
    expect(MarkdownBlockModel.fromBody(body, lexer, 1).toBody()).toBe(body);
    expect([...new TextEncoder().encode(fileTextThroughModel(s))]).toEqual([...bytes]);
  });

  it("AT-RT-05 should change exactly one line when any one block of sample-data-2 (CRLF + BOM) is edited", () => {
    const original = toCrlf(loadSampleLf("sample-data-2.md"));
    const s = sessionFromBytes(withBom(original), 1, 1);
    const m = MarkdownBlockModel.fromBody(s.getBaselineBodyText(), lexer, 1);
    const origLines = ("\uFEFF" + original).split("\n");
    expect(m.getBlocks().length).toBe(157);
    for (const block of m.getBlocks()) {
      const edited = "X" + MarkdownBlockModel.toEditableText(block.raw);
      const change = m.replaceBlock(block.id, edited, lexer, 250000);
      expect(change.isChanged).toBe(true);
      const lines = s.toFileText(change.model.toBody()).split("\n");
      expect(lines.length).toBe(origLines.length);
      expect(lines.filter((line, i) => line !== origLines[i])).toHaveLength(1);
    }
  }, HEAVY_TEST_TIMEOUT_MS);

  it("AT-RT-06 should cover in the fixtures every block type the model must handle", () => {
    const types = new Set();
    const langs = new Set();
    for (const n of listFixtures()) {
      for (const t of lexer(loadFixtureLf(n))) {
        types.add(t.type);
        if (t.type === "code" && t.lang) langs.add(t.lang);
      }
    }
    for (const t of ["heading", "paragraph", "list", "table", "code", "blockKatex", "hr", "blockquote", "html", "def", "space"]) {
      expect(types).toContain(t);
    }
    expect(langs).toContain("mermaid");
    expect(langs).toContain("plantuml");
  });
});
