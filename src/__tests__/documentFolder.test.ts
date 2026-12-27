import { describe, expect, it } from "vitest";
import { folderUrlOf, picturePlaceOf, shownFolderOf } from "../js/documentFolder.ts";

// Spec: INV-143.

const FOLDER = "file:///C:/work/doc/";
const placesOf = (addresses: string[], folder: string | null = FOLDER) => addresses.map((address) => [address, picturePlaceOf(address, folder).place]);
const allAre = (addresses: string[], place: string) => addresses.map((address) => [address, place]);

describe("AT-DFOLDER the folder of the document (INV-143)", () => {
  it("AT-DFOLDER-01 should give the file: URL of the folder of a file on a drive or a share, and null for any other path", () => {
    const paths: [string | null, string | null][] = [
      ["C:\\work\\doc\\plan.md", FOLDER],
      ["C:\\plan.md", "file:///C:/"],
      ["C:\\a b\\50% #1\\\u56f3\\plan.md", "file:///C:/a%20b/50%25%20%231/%E5%9B%B3/"],
      ["\\\\server\\share\\doc\\plan.md", "file://server/share/doc/"],
      ["\\\\?\\C:\\work\\plan.md", null],
      ["\\\\.\\C:\\work\\plan.md", null],
      ["\\\\server\\plan.md", null],
      ["\\\\localhost\\share\\plan.md", null],
      ["\\\\SERVER\\share\\plan.md", "file://server/share/"],
      ["\\\\192.168.0.10\\share\\plan.md", "file://192.168.0.10/share/"],
      ["\\\\\uff53erver\\share\\plan.md", null],
      ["\\\\ser\u200bver\\share\\plan.md", null],
      ["\\\\\u56f3\\share\\plan.md", null],
      ["\\\\1\\share\\plan.md", null],
      ["C:\\work\\x\\..\\doc\\plan.md", FOLDER],
      ["C:plan.md", null],
      ["plan.md", null],
      ["/home/user/plan.md", null],
      ["", null],
      [null, null],
    ];
    expect(paths.map(([path]) => [path, folderUrlOf(path)])).toEqual(paths);
  });

  it("AT-DFOLDER-02 should find a picture in the folder of the document and below it, and give its whole address", () => {
    const inside = ["a.png", "./a.png", "images/a.png", "images\\a.png", "images%5Ca.png", "a.png?x#y", "../doc/a.png", "images/../a.png", "x/%2e%2e/a.png", "file:///C:/work/doc/a.png", "/work/doc/a.png", "file:///c:/work/doc/a.png", "\u56f3 1.png", "IMAGE~1/a.png", "a..b.png", "file:a.png", "file:/work/doc/a.png", "file:///C|/work/doc/a.png", "file://localhost/C:/work/doc/a.png", "//C:/work/doc/a.png", "a.png?/../../b.png", "a.png#/../../b.png", "%252e%252e/a.png"];
    expect(placesOf(inside)).toEqual(allAre(inside, "inside"));
    expect(picturePlaceOf("images%5Ca.png", FOLDER).address).toBe("file:///C:/work/doc/images/a.png");
    expect(picturePlaceOf("images\\\u56f3 1.png", FOLDER).address).toBe("file:///C:/work/doc/images/%E5%9B%B3%201.png");
  });

  it("AT-DFOLDER-03 should find a picture in another folder of the same drive, in whatever way the address is written", () => {
    const other = [
      "../a.png",
      "../images/a.png",
      "..\\images\\a.png",
      "images/../../a.png",
      "%2e%2e/a.png",
      ".%2E\\a.png",
      "images/%2e%2e/%2E%2e/a.png",
      "/a.png",
      "\\a.png",
      "file:///C:/other/a.png",
      "file:///C:/work/doc2/a.png",
      "../doc2/a.png",
      "../DOC/a.png",
      "../DOC~1/a.png",
      "\t..\n/a.png",
      ".\t./a.png",
      "../a.png?/../doc/a.png",
      "../a.png#/doc/a.png",
      "file:../a.png",
      "file:\\..\\a.png",
      "file:///C|/work/a.png",
      "file://localhost/C:/work/a.png",
      "/C:/a.png",
      "//C:/work/a.png",
      "/work//doc/a.png",
      "x/../../../../../../a.png",
    ];
    expect(placesOf(other)).toEqual(allAre(other, "otherFolder"));
  });

  it("AT-DFOLDER-04 should never call an address inside whose names Windows or a browser can read as another folder", () => {
    const unclear = ["..%5Ca.png", "images%5C..%5C..%5Ca.png", "images%2F..%2F..%2Fa.png", "..%20/a.png", "... /a.png", ".../a.png", "images./a.png", "./a.png:b", "a%00.png", "%2e%2e%2fa.png", "%2E%2E%5Ca.png", "..%09/a.png", "x/..%2F../a.png", "C%3A/a.png", "/C:a.png", "/C:/../D:/a.png"];
    expect(placesOf(unclear)).toEqual(allAre(unclear, "otherFolder"));
  });

  it("AT-DFOLDER-09 should never call an address inside whose names Windows can read as a device, and leave the names that only look like one", () => {
    const devices = ["NUL", "nul/a.png", "con.png", "images/AUX.png", "PRN%20.png", "COM1", "com9.png", "LPT\u00b9.png", "CONIN$", "conout$"];
    expect(placesOf(devices)).toEqual(allAre(devices, "otherFolder"));
    const names = ["null.png", "console.png", "com.png", "com10.png", "a.con", "my nul.png", "auxiliary/a.png"];
    expect(placesOf(names)).toEqual(allAre(names, "inside"));
  });

  it("AT-DFOLDER-05 should leave as written the web, another PC, another drive, and what is no picture", () => {
    const elsewhere = ["https://example.com/a.png", "//name/a.png", "\\\\name\\share\\a.png", "/\\name/a.png", "%5C%5cname/a.png", "file://name/share/a.png", "file:///D:/a.png", "/D:/a.png", "D:\\a.png", "D:/a.png", "", "#a", "?a", "images/", "..", "%zz.png", "data:image/png;base64,AAAA", "http://[bad", "C:", "C:a.png", "C:\\work\\doc\\a.png", "///server/share/a.png", "////server/share/a.png", "file:////server/share/a.png", "file:\\\\server\\share\\a.png", "\\\\?\\C:\\work\\doc\\a.png", "\\\\.\\C:\\work\\doc\\a.png", "%2e%2e%c0%afa.png", "blob:file:///C:/work/doc/a.png", "filesystem:file:///C:/work/doc/a.png"];
    expect(placesOf(elsewhere)).toEqual(allAre(elsewhere, "elsewhere"));
    expect(elsewhere.map((address) => picturePlaceOf(address, FOLDER).address)).toEqual(elsewhere);
  });

  it("AT-DFOLDER-06 should hold a document on a share to that share", () => {
    const share = "file://server/share/doc/";
    expect(placesOf(["a.png", "//server/SHARE/doc/a.png", "../a.png", "/share2/a.png", "../../../share2/a.png", "//other/share/doc/a.png", "file:///C:/a.png"], share).map(([, place]) => place)).toEqual(["inside", "inside", "otherFolder", "elsewhere", "elsewhere", "elsewhere", "elsewhere"]);
  });

  it("AT-DFOLDER-07 should call each address elsewhere without a folder", () => {
    const addresses = ["a.png", "../a.png", "file:///C:/work/doc/a.png"];
    expect(placesOf(addresses, null)).toEqual(allAre(addresses, "elsewhere"));
  });

  it("AT-DFOLDER-08 should name the folder of a picture as Windows does, without hidden characters", () => {
    expect(shownFolderOf("file:///C:/work/my%20images/a.png")).toBe("C:\\work\\my images");
    expect(shownFolderOf("file:///D:/a.png")).toBe("D:\\");
    expect(shownFolderOf("file://server/share/a.png")).toBe("\\\\server\\share");
    expect(shownFolderOf("file:///C:/a%E2%80%AEb/a.png")).toBe("C:\\ab");
  });
});
