// Spec: INV-149, AT-LKD.
// Summary: The tests shall check the names a linked document can use inside a folder.

import { describe, expect, it } from "vitest";
import { isLinkedDocumentPath, launchFolderPath, linkedFilePath } from "../js/linkedFilePath.ts";

describe("linked file paths", () => {
  it.each([
    ["b.md", ["docs", "b.md"]],
    ["./b.MD#section", ["docs", "b.MD"]],
    ["../notes/c.MarkDown?raw=1#section", ["notes", "c.MarkDown"]],
    ["a%20b.md", ["docs", "a b.md"]],
    ["a%23b%3F.md", null],
    ["sub/../%E6%97%A5.md", ["docs", "\u65e5.md"]],
    ["%2e%2e/other.md", ["other.md"]],
    ["x%252fy.md", ["docs", "x%2fy.md"]],
  ] as const)("AT-LKD-101 should resolve %s from the current file", (href, names) => {
    const current = ["docs", "a.md"];
    expect(linkedFilePath(current, href)).toEqual(names ? { names } : { reason: "unsafeName" });
    expect(current).toEqual(["docs", "a.md"]);
  });

  it.each([
    ["../b.md", "outside"],
    ["%2e%2e/b.md", "outside"],
    ["sub/../../b.md", "outside"],
    ["../sub/../b.md", "outside"],
    ["/b.md", "rootPath"],
    ["//server/share/b.md", "unsafeName"],
    ["\\\\server\\share\\b.md", "unsafeName"],
    ["a%2fb.md", "unsafeName"],
    ["a%5Cb.md", "unsafeName"],
    ["a/%00b.md", "unsafeName"],
    ["a/%zz.md", "unsafeName"],
    ["a//b.md", "unsafeName"],
    ["C%3A/b.md", "unsafeName"],
    ["a./b.md", "unsafeName"],
    ["a%20/b.md", "unsafeName"],
    ["CON.md", "unsafeName"],
    ["lpt1/a.md", "unsafeName"],
    ["nul.txt/a.md", "unsafeName"],
    ["x.md%3Adata", "unsafeName"],
    ["x.md.txt", "unsupportedType"],
    ["../x.py", "unsupportedType"],
    ["x.md/", "unsupportedType"],
    ["?raw=1", "unsupportedType"],
    ["", "unsupportedType"],
  ])("AT-LKD-102 should refuse %s with the reason %s", (href, reason) => {
    expect(linkedFilePath(["a.md"], href)).toEqual({ reason });
  });

  it("AT-LKD-103 should keep a pasted document at the chosen folder", () => {
    expect(linkedFilePath([], "notes/a.md?raw=1")).toEqual({ names: ["notes", "a.md"] });
    expect(linkedFilePath([], "../a.md")).toEqual({ reason: "outside" });
  });

  it.each([
    ["C:\\docs\\a.md", "C:\\docs"],
    ["C:\\a.md", "C:\\"],
    ["\\\\server\\share\\a.md", "\\\\server\\share"],
    ["D:/notes/a.md", "D:/notes"],
  ])("AT-LKD-104 should give the parent of %s for the clipboard", (path, parent) => {
    expect(launchFolderPath(path)).toBe(parent);
  });

  it("AT-LKD-105 should reject malformed lists of names received from a tab", () => {
    expect(isLinkedDocumentPath(["notes", "a.MARKDOWN"])).toBe(true);
    for (const names of [null, [], "a.md", ["..", "a.md"], ["a.md", 3], ["a.py"], ["x/y.md"], ["x", "NUL.md"]]) {
      expect(isLinkedDocumentPath(names)).toBe(false);
    }
  });
});
