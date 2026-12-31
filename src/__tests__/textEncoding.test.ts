import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { TEXT_ENCODINGS, detectBom, decodeFileBytes, decodeAs, readAs, textBeforeUnreadable, buildReverseTable, countLineEndings, hasMixedLineEndings, lineEndingsOf, applyLineEndings, majorityLineEnding } from "../js/textEncoding.ts";
import { encodeText } from "../js/textWriting.ts";

// Spec: INV-89, INV-90.
// Why: Non-ASCII text is written with \u escapes (NE-6, NE-15, NE-16, NE-24, NE-25).

// Why: The time of AT-ENC-27 is checked only with GRSMD_PERF=1, so that a loaded machine does not fail it, and the result is checked always (test spec AT.1, review N3).
const PERF = process.env.GRSMD_PERF === "1";

const toOneEnding = applyLineEndings as (lfText: string, mode: "\r\n" | "\n" | "\r") => string;
const KONNICHIWA = "\u3053\u3093\u306B\u3061\u306F"; // Why: These bytes and text are the hiragana "konnichiwa".
const KANJI = "\u6F22"; // Why: This character is the kanji "kan".
const SJIS_KONNICHIWA = [0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd];
const EUC_KONNICHIWA = [0xa4, 0xb3, 0xa4, 0xf3, 0xa4, 0xcb, 0xa4, 0xc1, 0xa4, 0xcf];
const bytes = (list: number[]) => Uint8Array.from(list);
const list = (u8: Uint8Array<ArrayBuffer>) => Array.from(u8);

describe("textEncoding (INV-89, INV-90; NE-6, NE-15, NE-24, NE-25)", () => {
  it("AT-ENC-01 should list the six encodings with WHATWG labels", () => {
    expect(TEXT_ENCODINGS).toEqual(["utf-8", "shift_jis", "euc-jp", "windows-1252", "utf-16le", "utf-16be"]);
  });

  it("AT-ENC-02 should detect the UTF-8, UTF-16LE and UTF-16BE BOMs and nothing else", () => {
    expect(detectBom(bytes([0xef, 0xbb, 0xbf, 0x41]))).toBe("utf-8");
    expect(detectBom(bytes([0xff, 0xfe, 0x41, 0x00]))).toBe("utf-16le");
    expect(detectBom(bytes([0xfe, 0xff, 0x00, 0x41]))).toBe("utf-16be");
    expect(detectBom(bytes([0xef, 0xbb]))).toBeNull();
    expect(detectBom(bytes([0x41, 0x42]))).toBeNull();
    expect(detectBom(bytes([]))).toBeNull();
  });

  it("AT-ENC-03 should read valid UTF-8 without a BOM as valid, with bom false", () => {
    const u8 = new TextEncoder().encode("a" + KANJI + "\n");
    expect(decodeFileBytes(u8)).toEqual({ text: "a" + KANJI + "\n", encoding: "utf-8", hasBom: false, valid: true });
  });

  it("AT-ENC-04 should strip the BOM of UTF-8 with a BOM, give bom true and take it as valid", () => {
    expect(decodeFileBytes(bytes([0xef, 0xbb, 0xbf, 0x61, 0x62]))).toEqual({ text: "ab", encoding: "utf-8", hasBom: true, valid: true });
  });

  it("AT-ENC-05 should decode broken UTF-8 after a BOM with replacement chars and take it as not valid", () => {
    expect(decodeFileBytes(bytes([0xef, 0xbb, 0xbf, 0x61, 0xff]))).toEqual({ text: "a\uFFFD", encoding: "utf-8", hasBom: true, valid: false });
  });

  it("AT-ENC-06 should guess Shift_JIS bytes as shift_jis, not valid", () => {
    expect(decodeFileBytes(bytes(SJIS_KONNICHIWA))).toEqual({ text: KONNICHIWA, encoding: "shift_jis", hasBom: false, valid: false });
  });

  it("AT-ENC-07 should guess EUC-JP bytes (also valid Shift_JIS as half-width katakana) as euc-jp", () => {
    expect(decodeFileBytes(bytes(EUC_KONNICHIWA))).toEqual({ text: KONNICHIWA, encoding: "euc-jp", hasBom: false, valid: false });
  });

  it("AT-ENC-08 should keep Shift_JIS half-width katakana as shift_jis when it is not valid EUC-JP", () => {
    // Why: 0xB1 0xB2 0xB3 is half-width "a i u", and 0x82 0xA0 is hiragana "a" (0x82 is no EUC-JP lead).
    expect(decodeFileBytes(bytes([0xb1, 0xb2, 0xb3, 0x82, 0xa0]))).toEqual({
      text: "\uFF71\uFF72\uFF73\u3042",
      encoding: "shift_jis",
      hasBom: false,
      valid: false,
    });
  });

  it.each([
    ["UTF-8 text with one broken byte", [...new TextEncoder().encode(KONNICHIWA + KANJI), 0xff], "utf-8", `${KONNICHIWA}${KANJI}\uFFFD`],
    ["Shift_JIS text with one broken byte", [...SJIS_KONNICHIWA, 0xff], "shift_jis", `${KONNICHIWA}\uFFFD`],
    ["EUC-JP text with one broken byte", [...EUC_KONNICHIWA, 0xff], "euc-jp", `${KONNICHIWA}\uFFFD`],
    ["Western text in UTF-8 with one broken byte", [...new TextEncoder().encode("caf\u00e9"), 0xff], "utf-8", "caf\u00e9\uFFFD"],
    ["ASCII text with one byte that no character of Windows-1252 has", [0x61, 0x81, 0x20], "utf-8", "a\uFFFD "],
  ])("AT-ENC-09 should guess, when no encoding decodes, the one that leaves the fewest replacement chars, and UTF-8 first when they are even: %s", (_name, given, encoding, text) => {
    expect(decodeFileBytes(bytes(given))).toEqual({ text, encoding, hasBom: false, valid: false });
  });

  it("AT-ENC-29 (INV-89 (11)) should take a byte that a decoder only passes on as a control character for one that it cannot read, and guess with it", () => {
    const euro = bytes([...new TextEncoder().encode("Tea: "), 0x80, 0x20, 0x35]); // Why: 0x80 is the euro sign of Windows-1252. Node passes it on in EUC-JP and browsers in Shift_JIS (codeEdit.e2e.js).
    expect(readAs(euro, "euc-jp")).toEqual({ text: "Tea: \u0080 5", isLossy: true });
    expect(decodeFileBytes(euro)).toMatchObject({ text: "Tea: \uFFFD 5", encoding: "utf-8", valid: false }); // Why: Node 24 reads the bytes 0x80 to 0x9F of Windows-1252 as control characters, and a browser as the euro sign and others, so the guess for these bytes is in codeEdit.e2e.js.
    expect(decodeFileBytes(bytes([...SJIS_KONNICHIWA, 0x80]))).toMatchObject({ encoding: "shift_jis", valid: false });
    expect(readAs(new TextEncoder().encode("a\u0085b"), "utf-8")).toEqual({ text: "a\u0085b", isLossy: false });
    expect(readAs(encodeText("a\u0085b", "utf-16le", true).bytes, "utf-16le")).toEqual({ text: "a\u0085b", isLossy: false });
  });

  it.each([
    ["utf-8", [0xef, 0xbf, 0xbd, 0x61, 0xff, 0x62], "\uFFFDa"],
    ["utf-8", [0x61, 0xe3, 0x81], "a"],
    ["shift_jis", [...SJIS_KONNICHIWA, 0x80, 0xff], KONNICHIWA],
    ["utf-16le", [0x41, 0x00, 0x00, 0xd8, 0x41, 0x00], "A"],
    ["utf-8", [0x61, 0x62], "ab"],
  ])("AT-ENC-30 (INV-89 (2)) should give the text before the first bytes that %s cannot read, also when the file holds U+FFFD itself", (encoding, given, text) => {
    expect(textBeforeUnreadable(bytes(given), encoding)).toBe(text);
  });

  it("AT-ENC-10 should decode UTF-16LE and UTF-16BE with a BOM, strip the BOM and take them as not valid (not UTF-8)", () => {
    expect(decodeFileBytes(bytes([0xff, 0xfe, 0x41, 0x00, 0x22, 0x6f]))).toEqual({ text: "A" + KANJI, encoding: "utf-16le", hasBom: true, valid: false });
    expect(decodeFileBytes(bytes([0xfe, 0xff, 0x00, 0x41, 0x6f, 0x22]))).toEqual({ text: "A" + KANJI, encoding: "utf-16be", hasBom: true, valid: false });
  });

  it("AT-ENC-11 should decode non-strictly in decodeAs and strip only the BOM of its own encoding", () => {
    expect(decodeAs(bytes([0xef, 0xbb, 0xbf, 0x61]), "utf-8")).toBe("a");
    expect(decodeAs(bytes([0xff, 0xfe, 0x61, 0x00]), "utf-16le")).toBe("a");
    expect(decodeAs(bytes([0xfe, 0xff, 0x00, 0x61]), "utf-16le")).toBe("\uFFFE\u6100");
    expect(decodeAs(bytes(SJIS_KONNICHIWA), "shift_jis")).toBe(KONNICHIWA);
    expect(decodeAs(bytes([0x61, 0xff]), "utf-8")).toBe("a\uFFFD");
  });

  it("AT-ENC-12 should give the same bytes after decodeFileBytes and then encodeText (shift_jis, euc-jp, utf-16le, utf-16be, utf-8 + BOM)", () => {
    const samples = [
      bytes([0x61, 0x0d, 0x0a, ...SJIS_KONNICHIWA, 0x0a, 0x8a, 0xbf, 0x8e, 0x9a, 0xb1]), // Why: After the hiragana come "kanji" in Shift_JIS and a half-width "a".
      bytes([0x61, 0x0a, ...EUC_KONNICHIWA, 0xb4, 0xc1, 0xbb, 0xfa, 0x8e, 0xb1]), // Why: After the hiragana come "kanji" in EUC-JP and a half-width "a".
      bytes([0xff, 0xfe, 0x61, 0x00, 0x3d, 0xd8, 0x00, 0xde]), // Why: The text is "a" + U+1F600 as a surrogate pair.
      bytes([0xfe, 0xff, 0x00, 0x61, 0xd8, 0x3d, 0xde, 0x00]),
      bytes([0xef, 0xbb, 0xbf, 0xe6, 0xbc, 0xa2, 0x0a]),
    ];
    const expected = ["shift_jis", "euc-jp", "utf-16le", "utf-16be", "utf-8"];
    samples.forEach((u8, i) => {
      const read = decodeFileBytes(u8);
      expect(read.encoding).toBe(expected[i]);
      const written = encodeText(read.text, read.encoding, read.hasBom);
      expect(written.unencodableLines).toEqual([]);
      expect(list(written.bytes as Uint8Array<ArrayBuffer>)).toEqual(list(u8));
    });
  });

  it("AT-ENC-13 should list in encodeText the 1-based lines with characters Shift_JIS cannot write and return no bytes", () => {
    const r = encodeText("abc\n" + KANJI + "\n\uD83D\uDE00", "shift_jis", false);
    expect(r.unencodableLines).toEqual([3]);
    expect(r.bytes.length).toBe(0);
    const many = encodeText("\u00E9\n\nok\n\u20AC\u00E9", "euc-jp", false); // Why: The e-acute and the euro sign are not in JIS X 0208.
    expect(many.unencodableLines).toEqual([1, 4]);
  });

  it("AT-ENC-14 should follow the WHATWG encoder rules: U+00A5 to 0x5C, U+203E to 0x7E, U+2212 written as U+FF0D", () => {
    expect(list(encodeText("\u00A5\u203E\\~", "shift_jis", false).bytes as Uint8Array<ArrayBuffer>)).toEqual([0x5c, 0x7e, 0x5c, 0x7e]);
    expect(list(encodeText("\u2212\uFF0D", "shift_jis", false).bytes as Uint8Array<ArrayBuffer>)).toEqual([0x81, 0x7c, 0x81, 0x7c]);
    expect(list(encodeText("\u00A5\u2212", "euc-jp", false).bytes as Uint8Array<ArrayBuffer>)).toEqual([0x5c, 0xa1, 0xdd]);
  });

  it("AT-ENC-15 should write half-width katakana as one byte in Shift_JIS and 0x8E + byte in EUC-JP", () => {
    expect(list(encodeText("\uFF71\uFF9F", "shift_jis", false).bytes as Uint8Array<ArrayBuffer>)).toEqual([0xb1, 0xdf]);
    expect(list(encodeText("\uFF71\uFF9F", "euc-jp", false).bytes as Uint8Array<ArrayBuffer>)).toEqual([0x8e, 0xb1, 0x8e, 0xdf]);
  });

  it("AT-ENC-16 should write in Shift_JIS the first sequence of a character: NEC row 13 and IBM extensions, never leads 0xED-0xEF", () => {
    // Why: Roman numeral one is 0x8754 (NEC row 13), also at 0xFA4A (IBM).
    expect(list(encodeText("\u2160", "shift_jis", false).bytes as Uint8Array<ArrayBuffer>)).toEqual([0x87, 0x54]);
    // Why: This kanji of the IBM extensions is 0xFA5C (IBM), also 0xED40 (NEC-selected), which is skipped.
    expect(decodeAs(bytes([0xed, 0x40]), "shift_jis")).toBe(decodeAs(bytes([0xfa, 0x5c]), "shift_jis"));
    const ch = decodeAs(bytes([0xfa, 0x5c]), "shift_jis");
    expect(list(encodeText(ch, "shift_jis", false).bytes as Uint8Array<ArrayBuffer>)).toEqual([0xfa, 0x5c]);
    const table = buildReverseTable("shift_jis");
    for (const code of table.values()) expect(code >> 8 >= 0xed && code >> 8 <= 0xef).toBe(false);
  });

  it.each([
    ["an accent before a space", [0x63, 0x61, 0x66, 0xe9, 0x20, 0x31], "caf\u00e9 1"],
    ["accents beside letters", [0x66, 0xfc, 0x72, 0x20, 0x47, 0x72, 0xf6, 0xdf, 0x65], "f\u00fcr Gr\u00f6\u00dfe"],
    ["one byte alone", [0x61, 0xff, 0x62], "a\u00ffb"],
  ])("AT-ENC-31 (INV-89 (1-f)) should guess Windows-1252 when no other encoding reads the bytes nor shows a sign of its own: %s", (_name, given, text) => {
    expect(decodeFileBytes(bytes(given))).toEqual({ text, encoding: "windows-1252", hasBom: false, valid: false });
  });

  // Why: These bytes are a name of four kanji ("yamada tarou") in EUC-JP, and two words of three half-width katakana in Shift_JIS. Names in Shift_JIS hold the bytes 0x80 to 0x9F, so codeEdit.e2e.js checks them.
  const EUC_NAME = [0xbb, 0xb3, 0xc5, 0xc4, 0xc2, 0xc0, 0xcf, 0xba];
  const HALF_WIDTH_WORDS = [0xb1, 0xb2, 0xb3, 0x2c, 0xd4, 0xcf, 0xc0, 0x2c];

  it("AT-ENC-34 (INV-89 (1-g)) should not guess Windows-1252 for a short Japanese text with no kana when any one byte of it is broken or gone", () => {
    const broken = EUC_NAME.flatMap((_byte, i) => [EUC_NAME.with(i, 0xff), EUC_NAME.toSpliced(i, 1)]);
    const guesses = broken.map((given) => decodeFileBytes(bytes(given)).encoding);
    expect(guesses).toHaveLength(16);
    expect(guesses).not.toContain("windows-1252");
    expect(decodeFileBytes(bytes([...EUC_NAME, 0x2c, ...EUC_NAME, 0xff]))).toMatchObject({ encoding: "euc-jp", text: "\u5C71\u7530\u592A\u90CE,\u5C71\u7530\u592A\u90CE\uFFFD" });
    expect(decodeFileBytes(bytes([...HALF_WIDTH_WORDS, 0xff]))).toMatchObject({ encoding: "shift_jis", text: "\uFF71\uFF72\uFF73,\uFF94\uFF8F\uFF80,\uFFFD" });
  });

  it.each(["pr\u00e9f\u00e9r\u00e9e \u00e0", "\u00e9l\u00e8ve pr\u00e9f\u00e9r\u00e9 \u00e0 midi", "\u00ab \u00c9t\u00e9 \u00bb"])(
    "AT-ENC-35 (INV-89 (1-g)) should still guess Windows-1252 for Western text that Shift_JIS reads as rare kanji in a row, or as one or two half-width katakana: %s",
    (text) => {
      expect(decodeFileBytes(encodeText(text, "windows-1252", false).bytes)).toMatchObject({ text, encoding: "windows-1252" });
    },
  );

  describe("with the quotation marks and the dashes of Windows-1252", () => {
    const MARKS: Readonly<Record<number, string>> = { 0x83: "\u0192", 0x92: "\u2019", 0x93: "\u201c", 0x94: "\u201d", 0x97: "\u2014" };
    const NodeDecoder = TextDecoder;

    beforeEach(() => {
      // Why: Node reads the bytes 0x80 to 0x9F of Windows-1252 as control characters, and browsers read them as these marks.
      class BrowserDecoder extends NodeDecoder {
        override decode(...[input, options]: Parameters<TextDecoder["decode"]>): string {
          const text = super.decode(input, options);
          return this.encoding === "windows-1252" ? text.replace(/[\u0080-\u009f]/g, (c) => MARKS[c.charCodeAt(0)] ?? c) : text;
        }
      }
      vi.stubGlobal("TextDecoder", BrowserDecoder);
    });
    afterEach(() => void vi.unstubAllGlobals());

    const [DASH, DOT, E_ACUTE] = [0x97, 0xb7, 0xe9];
    const ascii = (text: string) => list(new TextEncoder().encode(text));
    const CAFE = [...ascii("\ncaf"), E_ACUTE];
    it.each([
      ["dashes", [...Array(40).fill(DASH), ...CAFE]],
      ["four dashes", [...Array(4).fill(DASH), ...CAFE]],
      ["three dots", [...ascii("Chapter 1 "), DOT, DOT, DOT, ...CAFE]],
      ["twenty dots", [...ascii("Chapter 1 "), ...Array(20).fill(DOT), ...CAFE]],
      ["dots on many lines", [...Array(30).fill([...ascii("Chapter "), ...Array(21).fill(DOT), 0x0a]).flat(), ...CAFE]],
    ])("AT-ENC-36 (INV-89 (1-h)) should guess Windows-1252 for Western text with a row of %s, which reads as common kanji or half-width katakana", (_name, given) => {
      expect(decodeFileBytes(bytes(given)).encoding).toBe("windows-1252");
    });

    it("AT-ENC-38a (INV-89 (1-h)) should count the small katakana ya and tsu of Shift_JIS, whose bytes repeat the first byte of katakana three times", () => {
      expect(decodeFileBytes(bytes([0x83, 0x83, 0x83, 0x63, 0x2c, 0xff, 0x2c, 0xff])).encoding).toBe("shift_jis");
    });

    it("AT-ENC-37 (INV-89 (1-g)) should not take one common kanji alone as a sign of Shift_JIS, as a quotation mark and the letter after it make one", () => {
      const quoted = bytes([0x93, ...ascii("It"), 0x92, ...ascii("s"), 0x94]);
      expect(decodeAs(quoted, "shift_jis")).toMatch(/^[\u4e00-\u9fff]t/);
      expect(decodeFileBytes(quoted)).toMatchObject({ text: "\u201cIt\u2019s\u201d", encoding: "windows-1252" });
    });
  });

  it("AT-ENC-39 (INV-89 (1-g)) should take one common kanji alone as a sign of EUC-JP", () => {
    expect(decodeFileBytes(bytes([0xbb, 0xb3, 0x2c, 0xc5, 0xc4, 0xff])).encoding).toBe("euc-jp"); // Why: "yama", a comma and "ta" stand alone.
  });

  it.each([
    ["euc-jp", [0xa4, 0xa4, 0xa4, 0xa8, 0x2c, 0xff, 0x2c, 0xff]], // Why: The hiragana i and e.
    ["euc-jp", [0xa5, 0xa5, 0xa5, 0xa3, 0x2c, 0xff, 0x2c, 0xff]], // Why: The small katakana u and i.
  ])("AT-ENC-38 (INV-89 (1-h)) should count kana of %s whose bytes repeat the first byte of a kana three times", (encoding, given) => {
    expect(decodeFileBytes(bytes(given)).encoding).toBe(encoding);
  });

  it("AT-ENC-32 (INV-89 (1-f)) should not guess Windows-1252 while another encoding reads the bytes whole", () => {
    expect(decodeFileBytes(bytes(SJIS_KONNICHIWA)).encoding).toBe("shift_jis");
    expect(decodeFileBytes(bytes([0x49, 0x74, 0x92, 0x73, 0x20])).encoding).toBe("shift_jis"); // Why: The apostrophe and the s are one kanji there, so only the user can tell.
  });

  it("AT-ENC-33 (INV-89 (11), INV-90) should read every byte in Windows-1252 and write the same bytes back", () => {
    const all = bytes(Array.from({ length: 256 }, (_, byte) => byte));
    const { text, isLossy } = readAs(all, "windows-1252");
    expect([isLossy, text.length, text[0xe9]]).toEqual([false, 256, "\u00e9"]);
    expect(list(encodeText(text, "windows-1252", false).bytes as Uint8Array<ArrayBuffer>)).toEqual(list(all));
    expect(encodeText(`a\n${KANJI}\n\u00a5`, "windows-1252", false)).toEqual({ bytes: new Uint8Array(0), unencodableLines: [2] });
  });

  it("AT-ENC-17 should decode every entry of both reverse tables back to its own character", () => {
    for (const enc of ["shift_jis", "euc-jp"] as const) {
      const table = buildReverseTable(enc);
      expect(table.size).toBeGreaterThan(7000);
      for (const [cp, code] of table) {
        if (cp === 0xa5 || cp === 0x203e || cp === 0x2212) continue;
        const seq = code > 0xff ? [code >> 8, code & 0xff] : [code];
        expect(decodeAs(bytes(seq), enc).codePointAt(0), `${enc} U+${cp.toString(16)}`).toBe(cp);
      }
    }
  });

  it("AT-ENC-18 should encode UTF-8 and UTF-16 with and without BOM", () => {
    expect(list(encodeText("a" + KANJI, "utf-8", false).bytes as Uint8Array<ArrayBuffer>)).toEqual([0x61, 0xe6, 0xbc, 0xa2]);
    expect(list(encodeText("a", "utf-8", true).bytes as Uint8Array<ArrayBuffer>)).toEqual([0xef, 0xbb, 0xbf, 0x61]);
    expect(list(encodeText("a" + KANJI, "utf-16le", false).bytes as Uint8Array<ArrayBuffer>)).toEqual([0x61, 0x00, 0x22, 0x6f]);
    expect(list(encodeText("a", "utf-16be", true).bytes as Uint8Array<ArrayBuffer>)).toEqual([0xfe, 0xff, 0x00, 0x61]);
    expect(list(encodeText("a", "shift_jis", true).bytes as Uint8Array<ArrayBuffer>)).toEqual([0x61]);
  });

  it("AT-ENC-19 should list the line of a lone surrogate, which cannot be written in UTF-8 or UTF-16", () => {
    expect(encodeText("a\nb\ud800c", "utf-8", false)).toEqual({ bytes: new Uint8Array(0), unencodableLines: [2] });
    expect(encodeText("\udc00", "utf-16le", false).unencodableLines).toEqual([1]);
    expect(encodeText("\uD83D\uDE00", "utf-8", false).unencodableLines).toEqual([]);
  });

  it("AT-ENC-20 should count line endings: CRLF once as crlf, lone CR and LF", () => {
    expect(countLineEndings("a\r\nb\nc\rd\r\n")).toEqual({ crlf: 2, lf: 1, cr: 1 });
    expect(countLineEndings("")).toEqual({ crlf: 0, lf: 0, cr: 0 });
    expect(countLineEndings("\r\r\n\n")).toEqual({ crlf: 1, lf: 1, cr: 1 });
  });

  it("AT-ENC-21 should find mixed line endings when more than one kind is present", () => {
    expect(hasMixedLineEndings({ crlf: 3, lf: 0, cr: 0 })).toBe(false);
    expect(hasMixedLineEndings({ crlf: 0, lf: 0, cr: 0 })).toBe(false);
    expect(hasMixedLineEndings({ crlf: 1, lf: 1, cr: 0 })).toBe(true);
    expect(hasMixedLineEndings({ crlf: 0, lf: 2, cr: 1 })).toBe(true);
  });

  it("AT-ENC-22 should list in lineEndingsOf the ending after each line in order", () => {
    expect(lineEndingsOf("a\r\nb\nc\rd")).toEqual(["\r\n", "\n", "\r"]);
    expect(lineEndingsOf("x\r\n")).toEqual(["\r\n"]);
    expect(lineEndingsOf("none")).toEqual([]);
  });

  it("AT-ENC-23 should turn every LF into the one kind in applyLineEndings", () => {
    expect(toOneEnding("a\nb\n", "\r\n")).toBe("a\r\nb\r\n");
    expect(toOneEnding("a\nb\n", "\r")).toBe("a\rb\r");
    expect(toOneEnding("a\nb", "\n")).toBe("a\nb");
  });

  it("AT-ENC-24 should keep with keep the endings of the lines around an edit in the middle, and give new breaks the majority", () => {
    const decoded = "l1\r\nl2\nl3\r\nl4\r\nl5\n";
    const original = { lines: "l1\nl2\nl3\nl4\nl5\n".split("\n"), endings: lineEndingsOf(decoded) };
    // Why: l3 is edited and a line is inserted after it.
    expect(applyLineEndings("l1\nl2\nL3\nnew\nl4\nl5\n", "keep", original)).toBe("l1\r\nl2\nL3\r\nnew\r\nl4\r\nl5\n");
    expect(applyLineEndings("l1\nl2\nl3\nl4\nl5\n", "keep", original)).toBe(decoded);
  });

  it("AT-ENC-25 should prefer LF, then CRLF, on a majority tie with keep, and give the last line an ending only if the text ends with LF", () => {
    const tie = { lines: ["a", "b", "c"], endings: ["\r\n", "\n"] };
    expect(applyLineEndings("x\ny\nz", "keep", tie)).toBe("x\ny\nz");
    const crlfCr = { lines: ["a", "b", "c"], endings: ["\r", "\r\n"] };
    expect(applyLineEndings("x\ny\nz", "keep", crlfCr)).toBe("x\r\ny\r\nz");
    const crOnly = { lines: ["a", "b", "c"], endings: ["\r", "\r"] };
    expect(applyLineEndings("x\ny\nz\n", "keep", crOnly)).toBe("x\ry\rz\r");
    // Why: detectLineEnding, singleLineEnding and applyLineEndings share this rule.
    expect(majorityLineEnding({ crlf: 2, lf: 2, cr: 2 })).toBe("\n");
    expect(majorityLineEnding({ crlf: 2, lf: 1, cr: 2 })).toBe("\r\n");
    expect(majorityLineEnding({ crlf: 2, lf: 2, cr: 3 })).toBe("\r");
    const none = { lines: ["a"], endings: [] };
    expect(applyLineEndings("a\nb", "keep", none)).toBe("a\nb");
  });

  it("AT-ENC-26 should give with keep a line appended at the end the majority, and keep the ending of the old last line", () => {
    const original = { lines: ["a", "b", ""], endings: ["\r", "\r\n"] };
    expect(applyLineEndings("a\nb\nc\n", "keep", original)).toBe("a\rb\r\nc\r\n");
  });

  it("AT-ENC-28 (INV-90) should count the unencodable lines on any line ending: CR, CRLF, LF and a mix give the LF text's numbers", () => {
    const lf = "a\n\uD83D\uDE00\nb\nc\uD83D\uDE00"; // Why: The emoji stands on lines 2 and 4.
    expect(encodeText(lf, "shift_jis", false).unencodableLines).toEqual([2, 4]);
    for (const mode of ["\r", "\r\n"] as const) {
      expect(encodeText(toOneEnding(lf, mode), "shift_jis", false).unencodableLines, JSON.stringify(mode)).toEqual([2, 4]);
      expect(encodeText(toOneEnding(lf, mode), "euc-jp", false).unencodableLines, JSON.stringify(mode)).toEqual([2, 4]);
    }
    expect(encodeText("a\r\n\uD83D\uDE00\rb\nc\uD83D\uDE00\r", "shift_jis", false).unencodableLines).toEqual([2, 4]);
    // Why: With "keep" and CR lines the numbers are the lines of the LF text (NE-25).
    const original = { lines: ["a", "x", "b", "c"], endings: ["\r", "\r", "\r"] };
    expect(encodeText(applyLineEndings(lf, "keep", original), "shift_jis", false).unencodableLines).toEqual([2, 4]);
    // Why: A lone surrogate cannot be written in UTF-8 or UTF-16.
    expect(encodeText("a\rb\rc\ud800", "utf-8", false).unencodableLines).toEqual([3]);
    expect(encodeText("a\r\n\udc00\rb", "utf-16be", false).unencodableLines).toEqual([2]);
  });

  it("AT-ENC-27 (INV-90) should write every byte of a 5 MB text in encodeText (within 5,000 ms with GRSMD_PERF=1)", () => {
    const text = ("abc" + KONNICHIWA + KANJI + "\n").repeat(500000); // Why: The text holds 5,000,000 chars.
    const t0 = performance.now();
    const sjis = encodeText(text, "shift_jis", false);
    const utf16 = encodeText(text, "utf-16le", true);
    const utf8 = encodeText(text, "utf-8", false);
    if (PERF) expect(performance.now() - t0).toBeLessThan(5000);
    expect(sjis.bytes.length).toBe(500000 * 16);
    expect(utf16.bytes.length).toBe(2 + text.length * 2);
    expect(utf8.bytes.length).toBe(500000 * 22);
  });
});
