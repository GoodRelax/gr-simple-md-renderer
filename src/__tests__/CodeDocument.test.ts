import { describe, it, expect } from "vitest";
import CodeDocument, { singleLineEnding } from "../js/classes/CodeDocument.ts";

// Spec: SC-27, INV-89, INV-90.

const A = "\u3042"; // Why: Shift_JIS writes it as 0x82 0xA0.
const KAN = "\u6F22"; // Why: Shift_JIS writes it as 0x8A 0xBF.
const EMOJI = "\u{1F600}"; // Why: Shift_JIS does not have it.

function doc(over = {}) {
  return CodeDocument.fromDecoded({
    fileName: "a.txt",
    lastModified: 1000,
    text: "x\r\ny\r\n",
    encoding: "utf-8",
    hasBom: false,
    lineEndingMode: "\r\n",
    ...over,
  });
}

const bytesOf = (r: { bytes: Uint8Array; unencodableLines: number[] }) => [...r.bytes];

describe("CodeDocument (INV-89, INV-90; spec 5.19.1)", () => {
  it("AT-CDOC-01 should keep the text with LF endings as the text and the saved text in fromDecoded, clean and with nothing remembered", () => {
    const d = doc({ text: "a\r\nb\rc\n" });
    expect(d.text).toBe("a\nb\nc\n");
    expect(d.savedText).toBe("a\nb\nc\n");
    expect(d.isDirty()).toBe(false);
    expect(d.saveEncoding).toBeNull();
    expect(d.original).toBeNull();
    expect([d.fileName, d.lastModified, d.encoding, d.hasBom, d.lineEndingMode]).toEqual(["a.txt", 1000, "utf-8", false, "\r\n"]);
    expect(Object.isFrozen(d)).toBe(true);
  });

  it("AT-CDOC-02 should record the lines and endings for 'keep', and write unchanged text back with the same mixed endings", () => {
    const d = doc({ text: "a\r\nb\nc\r\nd", lineEndingMode: "keep" });
    expect(d.original).toEqual({ lines: ["a", "b", "c", "d"], endings: ["\r\n", "\n", "\r\n"] });
    expect(new TextDecoder().decode(d.toBytes(d.text, "utf-8").bytes)).toBe("a\r\nb\nc\r\nd");
    // Why: A line changed in the middle gets the majority ending (CRLF), and the lines around it keep theirs.
    const edited = d.withText("a\nB\nc\nd");
    expect(new TextDecoder().decode(edited.toBytes(edited.text, "utf-8").bytes)).toBe("a\r\nB\r\nc\r\nd");
  });

  it("AT-CDOC-03 should become dirty at withText, and clean at the saved text again", () => {
    const d = doc();
    const typed = d.withText("x\nyz\n");
    expect(typed.isDirty()).toBe(true);
    expect(typed.savedText).toBe("x\ny\n");
    expect(typed.withText("x\ny\n").isDirty()).toBe(false);
    expect(d.isDirty()).toBe(false); // Why: The document is immutable.
  });

  it("AT-CDOC-04 should apply the line ending and the encoding in toBytes: Shift_JIS with CRLF", () => {
    const d = doc({ text: `x${A}\r\ny${KAN}\r\n`, encoding: "shift_jis" });
    expect(bytesOf(d.toBytes(d.text, "shift_jis"))).toEqual([0x78, 0x82, 0xa0, 0x0d, 0x0a, 0x79, 0x8a, 0xbf, 0x0d, 0x0a]);
    // Why: With UTF-8 chosen for it, the CRLF stays and no BOM comes.
    expect(bytesOf(d.toBytes(d.text, "utf-8"))).toEqual([0x78, 0xe3, 0x81, 0x82, 0x0d, 0x0a, 0x79, 0xe6, 0xbc, 0xa2, 0x0d, 0x0a]);
  });

  it("AT-CDOC-05 should write the BOM in the document's own encoding only", () => {
    const utf8Bom = doc({ text: "a", hasBom: true, lineEndingMode: "\n" });
    expect(bytesOf(utf8Bom.toBytes("a", "utf-8"))).toEqual([0xef, 0xbb, 0xbf, 0x61]);
    const utf16 = doc({ text: "a", encoding: "utf-16le", hasBom: true, lineEndingMode: "\n" });
    expect(bytesOf(utf16.toBytes("a", "utf-16le"))).toEqual([0xff, 0xfe, 0x61, 0x00]);
    expect(bytesOf(utf16.toBytes("a", "utf-8"))).toEqual([0x61]);
  });

  it("AT-CDOC-06 should give the lines of the characters that the encoding cannot write, and no bytes", () => {
    const d = doc({ text: `a\n${EMOJI}\nb\nc${EMOJI}`, encoding: "shift_jis", lineEndingMode: "\n" });
    const r = d.toBytes(d.text, "shift_jis");
    expect(r.unencodableLines).toEqual([2, 4]);
    expect(r.bytes.length).toBe(0);
  });

  it("AT-CDOC-07 should take the new name, time, size and saved text at withSaved in its own encoding, and leave the typed text unsaved", () => {
    const d = doc({ encoding: "shift_jis", text: "x\r\n" }).withSaveEncoding("original").withText("x\nmore\n");
    const saved = d.withSaved("x\nmore\n", "b.txt", 5000, "shift_jis", 7).withText("x\nmore\nagain\n");
    expect([saved.fileName, saved.lastModified, saved.encoding, saved.saveEncoding]).toEqual(["b.txt", 5000, "shift_jis", "original"]);
    // Why: The size is that of the bytes written, as the file info shows after a save (NE-32, review 3 P4).
    expect(saved.fileBytes).toBe(7);
    expect(saved.savedText).toBe("x\nmore\n");
    expect(saved.isDirty()).toBe(true);
    expect(d.withSaved("x\nmore\n", "a.txt", null, "shift_jis", 7).lastModified).toBeNull();
  });

  it("AT-CDOC-08 should be UTF-8 from now on, with no BOM and nothing remembered, at withSaved in UTF-8 for another encoding", () => {
    const d = doc({ encoding: "utf-16le", hasBom: true }).withSaveEncoding("original");
    const saved = d.withSaved(d.text, "a.txt", 2000, "utf-8", 1);
    expect([saved.encoding, saved.hasBom, saved.saveEncoding]).toEqual(["utf-8", false, null]);
  });

  it("AT-CDOC-09 should keep the endings that were written for the next save, after a save with 'keep'", () => {
    const d = doc({ text: "a\r\nb\nc", lineEndingMode: "keep" });
    // Why: A new line in the middle gets the majority ending (tie: LF).
    const first = d.withText("a\nnew\nb\nc");
    expect(new TextDecoder().decode(first.toBytes(first.text, "utf-8").bytes)).toBe("a\r\nnew\nb\nc");
    const saved = first.withSaved(first.text, "a.txt", 2000, "utf-8", 8);
    expect(saved.original).toEqual({ lines: ["a", "new", "b", "c"], endings: ["\r\n", "\n", "\n"] });
    expect(new TextDecoder().decode(saved.toBytes(saved.text, "utf-8").bytes)).toBe("a\r\nnew\nb\nc");
  });

  it("AT-CDOC-10 should keep the encoding at withReloaded, and take text, saved text, line endings, time and BOM from the file", () => {
    const d = doc({ text: "a\r\nb\n", lineEndingMode: "keep", encoding: "shift_jis", hasBom: true }).withText("typed");
    const r = d.withReloaded({ text: "z\nw\r\n", lineEndingMode: "keep", isLossy: false }, 7000, false);
    expect([r.encoding, r.lineEndingMode, r.lastModified, r.hasBom, r.text, r.savedText]).toEqual(["shift_jis", "keep", 7000, false, "z\nw\n", "z\nw\n"]);
    expect(r.original).toEqual({ lines: ["z", "w", ""], endings: ["\n", "\r\n"] });
    expect(r.isDirty()).toBe(false);
    const single = r.withReloaded({ text: "z\r\n", lineEndingMode: "\r\n", isLossy: false }, 8000, true);
    expect([single.hasBom, single.lineEndingMode, single.original]).toEqual([true, "\r\n", null]);
  });

  it("AT-CDOC-11 should give the one ending present in singleLineEnding, and LF when there is none", () => {
    expect(singleLineEnding({ crlf: 3, lf: 0, cr: 0 })).toBe("\r\n");
    expect(singleLineEnding({ crlf: 0, lf: 2, cr: 0 })).toBe("\n");
    expect(singleLineEnding({ crlf: 0, lf: 0, cr: 1 })).toBe("\r");
    expect(singleLineEnding({ crlf: 0, lf: 0, cr: 0 })).toBe("\n");
  });
});

describe("AT-CDOC-12 the baseline bytes of the file (INV-111)", () => {
  it("AT-CDOC-12 should set diskBytes in fromDecoded, withReloaded and withSaved, and keep them in withText and withSaveEncoding", () => {
    const read = new Uint8Array([0x61, 0x0a]);
    const d = CodeDocument.fromDecoded({ fileName: "a.txt", lastModified: 1, text: "a\n", encoding: "utf-8", hasBom: false, lineEndingMode: "\n", fileBytes: 2, diskBytes: read });
    expect(d.diskBytes).toBe(read);
    expect(d.withText("b\n").diskBytes).toBe(read);
    expect(d.withSaveEncoding("original").diskBytes).toBe(read);
    const reread = new Uint8Array([0x62, 0x0a]);
    expect(d.withReloaded({ text: "b\n", lineEndingMode: "\n", isLossy: false }, 2, false, 2, reread).diskBytes).toBe(reread);
    const written = new Uint8Array([0x63, 0x0a]);
    expect(d.withSaved("c\n", "a.txt", 3, "utf-8", 2, written).diskBytes).toBe(written);
    expect(CodeDocument.fromDecoded({ fileName: "a.txt", lastModified: 1, text: "a", encoding: "utf-8", hasBom: false, lineEndingMode: "\n" }).diskBytes).toBeNull();
  });
});
