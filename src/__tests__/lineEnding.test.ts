import { describe, it, expect } from "vitest";
import {
  detectLineEnding,
  normalizeLineEndings,
  convertLineEndings,
} from "../js/textTransforms.ts";
import { detectBom } from "../js/textEncoding.ts";
import { withBom } from "./helpers/samples.ts";

describe("line endings and BOM (INV-44, spec 5.14.1)", () => {
  it("AT-EOL-01 should detect LF, CRLF, and LF when there is no newline", () => {
    expect(detectLineEnding("a\nb\n")).toBe("\n");
    expect(detectLineEnding("a\r\nb\r\n")).toBe("\r\n");
    expect(detectLineEnding("no newline")).toBe("\n");
    expect(detectLineEnding("")).toBe("\n");
  });

  it("AT-EOL-02 should pick the majority, not count CRLF as LF, and take LF for a tie", () => {
    expect(detectLineEnding("1\r\n2\r\n3\r\n4\n5\n")).toBe("\r\n");
    expect(detectLineEnding("1\r\n2\r\n3\n4\n5\n")).toBe("\n");
    expect(detectLineEnding("1\r\n2\r\n3\n4\n")).toBe("\n");
  });

  it("AT-EOL-03 should save a mostly lone-CR file as LF", () => {
    expect(detectLineEnding("1\r2\r3\r4\r5\r6\n")).toBe("\n");
  });

  it("AT-EOL-04 should normalize CRLF and lone CR to LF", () => {
    expect(normalizeLineEndings("a\r\n\rb\nc\r")).toBe("a\n\nb\nc\n");
  });

  it("AT-EOL-05 should convert LF to CRLF without producing \\r\\r\\n, and leave LF text alone", () => {
    expect(convertLineEndings("a\nb\n\nc", "\r\n")).toBe("a\r\nb\r\n\r\nc");
    expect(convertLineEndings("a\nb\n", "\r\n")).not.toContain("\r\r\n");
    expect(convertLineEndings("a\nb\n", "\n")).toBe("a\nb\n");
  });

  it("AT-EOL-06 should detect the UTF-8 BOM only in the first three bytes", () => {
    expect(detectBom(withBom("x"))).toBe("utf-8");
    expect(detectBom(new Uint8Array([0xef, 0xbb, 0xbf]))).toBe("utf-8");
    expect(detectBom(new Uint8Array([0xef, 0xbb]))).toBeNull();
    expect(detectBom(new Uint8Array([]))).toBeNull();
    expect(detectBom(new Uint8Array([0x41, 0xef, 0xbb, 0xbf]))).toBeNull();
  });

  it("AT-EOL-07 should judge the BOM from the bytes, because File.text() drops it (environment)", async () => {
    const file = new File([withBom("# Title\r\n")], "a.md");
    const text = await file.text();
    expect(text).toBe("# Title\r\n");
    const head = new Uint8Array(await file.slice(0, 3).arrayBuffer());
    expect(detectBom(head)).toBe("utf-8");
  });
});
