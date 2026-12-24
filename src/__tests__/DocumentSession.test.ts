import { describe, it, expect } from "vitest";
import DocumentSession from "../js/classes/DocumentSession.ts";
import { loadedMarkdown } from "./helpers/fakeFs.ts";

const WRAPPED_CRLF = "```markdown\r\n# Title\r\n\r\nLine one\r\nLine two\r\n```\r\n";

function changedLines(a: string, b: string) {
  const la = a.split("\n");
  const lb = b.split("\n");
  expect(lb.length).toBe(la.length);
  return la.filter((line, i) => line !== lb[i]).length;
}

describe("DocumentSession (Entity, immutable value)", () => {
  it("AT-SES-01 should record line ending, BOM and wrapper in fromFile, and keep an LF body (INV-38, INV-44)", () => {
    const s = DocumentSession.fromFile(loadedMarkdown(WRAPPED_CRLF, { hasBom: true }), 7);
    expect(s.documentId).toBe(7);
    expect(s.lineEnding).toBe("\r\n");
    expect(s.hasBom).toBe(true);
    expect(s.wrapperPrefix).toBe("```markdown\n");
    expect(s.wrapperSuffix).toBe("\n```\n");
    expect(s.baselineBodyText).toBe("# Title\n\nLine one\nLine two");
    expect(s.baselineLastModified).toBe(1000);
    expect(s.getBaselineBodyText()).toBe(s.baselineBodyText);
  });

  it("AT-SES-02 should give back the original file (plus the BOM) from toFileText of the baseline", () => {
    const s = DocumentSession.fromFile(loadedMarkdown(WRAPPED_CRLF, { hasBom: true }), 1);
    const out = s.toFileText(s.getBaselineBodyText());
    expect(out).toBe("\uFEFF" + WRAPPED_CRLF);
    expect([...new TextEncoder().encode(out).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("AT-SES-03 should change exactly one line of the file for a change of one character", () => {
    const s = DocumentSession.fromFile(loadedMarkdown(WRAPPED_CRLF, { lastModified: 1 }), 1);
    const body = s.getBaselineBodyText().replace("Line one", "Line 0ne");
    expect(changedLines(WRAPPED_CRLF, s.toFileText(body))).toBe(1);
  });

  it("AT-SES-04 should make fromPastedText LF, without BOM and wrapper, with toFileText(body) === body", () => {
    const s = DocumentSession.fromPastedText("# A\n\ntext", 3);
    expect(s.lineEnding).toBe("\n");
    expect(s.hasBom).toBe(false);
    expect(s.wrapperPrefix).toBe("");
    expect(s.wrapperSuffix).toBe("");
    expect(s.toFileText("# A\n\ntext")).toBe("# A\n\ntext");
  });

  it("AT-SES-05 should compare in isBodyChanged with the baseline body", () => {
    const s = DocumentSession.fromPastedText("abc\n", 1);
    expect(s.isBodyChanged("abc\n")).toBe(false);
    expect(s.isBodyChanged("abd\n")).toBe(true);
    expect(s.isBodyChanged("abc")).toBe(true);
  });

  it("should record in withSaved that no file time is known (null, never the time of the last load) for an unreadable lastModified (INV-39)", () => {
    const fromFile = DocumentSession.fromFile(loadedMarkdown("a\n"), 1).withSaved("b\n", null);
    const fromPaste = DocumentSession.fromPastedText("a\n", 2).withSaved("b\n", null);
    expect(fromFile.baselineLastModified).toBeNull();
    expect(fromPaste.baselineLastModified).toBeNull();
    expect(fromFile.baselineBodyText).toBe("b\n");
  });

  it("AT-SES-06 should return from withSaved a new value with the same document id, and leave the old one unchanged (R7 Immutability of Pure-Side Classes)", () => {
    const s = DocumentSession.fromPastedText("old", 5);
    const t = s.withSaved("new", 42);
    expect(t).not.toBe(s);
    expect(t.documentId).toBe(5);
    expect(t.baselineBodyText).toBe("new");
    expect(t.baselineLastModified).toBe(42);
    expect(s.baselineBodyText).toBe("old");
    expect(s.baselineLastModified).toBe(null);
    expect(Object.isFrozen(s)).toBe(true);
  });

  it("AT-SES-07 should keep the closing fence in the body of a document that ends with a code block", () => {
    const text = "# Doc\n\n```js\nx\n```\n";
    const s = DocumentSession.fromFile(loadedMarkdown(text, { lastModified: 1 }), 1);
    expect(s.wrapperSuffix).toBe("");
    expect(s.getBaselineBodyText()).toBe(text);
    expect(s.toFileText(s.getBaselineBodyText())).toBe(text);
  });

  it("AT-SES-08 should save every line as LF for mixed line endings with a tie", () => {
    const s = DocumentSession.fromFile(loadedMarkdown("a\r\nb\nc\r\nd\n", { lastModified: 1 }), 1);
    expect(s.lineEnding).toBe("\n");
    expect(s.toFileText(s.getBaselineBodyText())).toBe("a\nb\nc\nd\n");
  });

  it("AT-SES-09 should give an empty, unchanged document from fromPastedText('')", () => {
    const s = DocumentSession.fromPastedText("", 1);
    expect(s.getBaselineBodyText()).toBe("");
    expect(s.isBodyChanged("")).toBe(false);
  });

  it("AT-SES-10 should convert a 6 MB body in toFileText (no size limit on save)", () => {
    const s = DocumentSession.fromFile(loadedMarkdown("x\r\n", { lastModified: 1 }), 1);
    const body = "0123456789\n".repeat(600000);
    const out = s.toFileText(body);
    expect(out.length).toBe(body.length + 600000);
  });

  it("AT-SES-11 should hold no fileHandle and take lastModified only from the argument (INV-55, R7 Lifting External Reads)", () => {
    const s = DocumentSession.fromFile(loadedMarkdown("a", { lastModified: 123 }), 1);
    expect(Object.keys(s).some((k) => /handle/i.test(k))).toBe(false);
    expect(s.baselineLastModified).toBe(123);
  });
});

describe("AT-SES-12 the baseline bytes of the file (INV-111)", () => {
  it("AT-SES-13 (INV-24 (2)) should take only the written file as the base in withWrittenFile, and call every body changed", () => {
    const s = DocumentSession.fromFile(loadedMarkdown("# A\n", { bytes: new TextEncoder().encode("# A\n") }), 1);
    const written = new TextEncoder().encode("# B\n");
    const kept = s.withWrittenFile(2000, written);
    expect([kept.documentId, kept.baselineLastModified, kept.baselineFileBytes]).toEqual([1, 2000, written]);
    expect(["# A\n", "# B\n", ""].map((body) => kept.isBodyChanged(body))).toEqual([true, true, true]);
    expect(kept.toFileText("# B\n")).toBe("# B\n");
  });

  it("AT-SES-14 (INV-89 (10), INV-89 (11)) should be UTF-8 and read whole once a file was written, whatever it was opened as", () => {
    const s = DocumentSession.fromFile(loadedMarkdown("# A\n", { encoding: "shift_jis", isLossy: true }), 1);
    for (const written of [s.withSaved("# A\n", 2), s.withWrittenFile(2, new Uint8Array()), s.withUnknownFile()]) {
      expect([written.fileEncoding, written.isLossy]).toEqual(["utf-8", false]);
    }
    expect([s.fileEncoding, s.isLossy, s.withLossAccepted().isLossy, s.withLossAccepted().fileEncoding]).toEqual(["shift_jis", true, false, "shift_jis"]);
  });

  it("AT-SES-12 should keep the bytes read in fromFile, take the bytes written in withSaved or keep them when left out, and give null for pasted text", () => {
    const read = new TextEncoder().encode("# A\n");
    const s = DocumentSession.fromFile(loadedMarkdown("# A\n", { bytes: read }), 1);
    expect(s.baselineFileBytes).toBe(read);
    expect(DocumentSession.fromFile(loadedMarkdown("# A\n"), 1).baselineFileBytes).toBeNull();
    const written = new TextEncoder().encode("# B\n");
    expect(s.withSaved("# B\n", 2000, written).baselineFileBytes).toBe(written);
    const kept = s.withSaved("# C\n", s.baselineLastModified);
    expect([kept.baselineFileBytes, kept.baselineLastModified]).toEqual([read, 1000]);
    expect(s.withSaved("# B\n", null, written).baselineLastModified).toBeNull();
    expect(DocumentSession.fromPastedText("# P\n", 2).baselineFileBytes).toBeNull();
    expect(Object.isFrozen(s)).toBe(true);
  });
});
