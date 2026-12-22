import { describe, it, expect, vi, afterEach } from "vitest";
import { JSDOM } from "jsdom";
import { installBoot } from "../js/boot.ts";
import { LAUNCH_BLOCK_ID, isLaunchBlock, readGrsmdUrl, readLaunchBlock } from "../js/earlyInput.ts";
import { LAUNCH_SLOT, launchSlot, launchSlotError } from "../../vite.config.js";
import type { EarlyInput } from "../js/classes/LibraryLoader.ts";

// The GRSMD side of the PowerShell launcher (INV-104; launcher spec FR-G01
// to FR-G05, SC-L08, SC-L09): the receiver takes the launch block as the
// early drop, and the build keeps one launch slot in <head>.

const NAME_JA = `${String.fromCharCode(0x30e1, 0x30e2)}.md`; // a non-ASCII file name, written in ASCII
const BYTES = Uint8Array.from([0xef, 0xbb, 0xbf, 0x23, 0x20, 0x41, 0x0d, 0x0a, 0x00, 0xff]);

afterEach(() => vi.restoreAllMocks());

/** Base64 of bytes, as the launcher writes it. */
const b64 = (bytes: Uint8Array<ArrayBuffer> | number[]) => Buffer.from(bytes).toString("base64");
const b64Name = (name: string) => Buffer.from(name, "utf8").toString("base64");

/** The launch block element's HTML (spec 4.4). */
function blockHtml({ name = b64Name("note.md"), text = b64(BYTES), type = "text/plain", id = LAUNCH_BLOCK_ID, path, url }: { name?: string; text?: string; type?: string; id?: string; path?: string; url?: string } = {}) {
  const pathAttr = path === undefined ? "" : ` data-path="${path}"`;
  const urlAttr = url === undefined ? "" : ` data-grsmd-url="${url}"`;
  return `<script type="${type}" id="${id}" data-name="${name}"${pathAttr}${urlAttr}>${text}</script>`;
}

const FULL_PATH = ["D:", "work", String.fromCharCode(0x30e1, 0x30e2), "note.md"].join("\\"); // a non-ASCII folder

/** A page with the given HTML in <head> and in <body>. */
function page({ head = "", body = "" } = {}) {
  return new JSDOM(`<!doctype html><html><head>${head}</head><body><textarea id="editor"></textarea>${body}</body></html>`).window;
}

/** The bytes of a jsdom File. */
async function bytesOf(win: Window & typeof globalThis, file: File) {
  const buffer = await new Promise<ArrayBuffer>((resolve) => {
    const reader = new win.FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(file);
  });
  return new Uint8Array(buffer);
}

describe("readLaunchBlock and isLaunchBlock (INV-104 (1)(3)(4))", () => {
  it("AT-LAUNCH-20 decodes the name (UTF-8) and the bytes unchanged (BOM, CR LF, NUL kept)", () => {
    const win = page({ head: blockHtml({ name: b64Name(NAME_JA) }) });
    const read = readLaunchBlock(win.document.getElementById(LAUNCH_BLOCK_ID) as HTMLElement) as { name: string; path: string | null; bytes: Uint8Array<ArrayBuffer> };
    expect(read.name).toBe(NAME_JA);
    expect([...read.bytes]).toEqual([...BYTES]);
  });

  it("AT-LAUNCH-21 an empty file is a file", () => {
    const win = page({ head: blockHtml({ text: "" }) });
    const read = readLaunchBlock(win.document.getElementById(LAUNCH_BLOCK_ID) as HTMLElement) as { name: string; path: string | null; bytes: Uint8Array<ArrayBuffer> };
    expect(read.name).toBe("note.md");
    expect(read.bytes.length).toBe(0);
  });

  it.each([
    ["the text is not Base64", { text: "not base64 !" }],
    ["the name is not Base64", { name: "%%%" }],
    ["the name is empty", { name: "" }],
    ["the name is not UTF-8", { name: b64([0xc3, 0x28]) }],
  ])("AT-LAUNCH-22 null when %s", (_label, parts) => {
    const win = page({ head: blockHtml(parts) });
    expect(readLaunchBlock(win.document.getElementById(LAUNCH_BLOCK_ID) as HTMLElement)).toBeNull();
  });

  it("AT-LAUNCH-23 null when data-name is missing", () => {
    const win = page({ head: `<script type="text/plain" id="${LAUNCH_BLOCK_ID}">${b64(BYTES)}</script>` });
    expect(readLaunchBlock(win.document.getElementById(LAUNCH_BLOCK_ID) as HTMLElement)).toBeNull();
  });

  it("AT-LAUNCH-24 only a text/plain script right under <head> is the block", () => {
    const inHead = page({ head: blockHtml() });
    expect(isLaunchBlock(inHead.document.getElementById(LAUNCH_BLOCK_ID), inHead.document.head)).toBe(true);
    const inBody = page({ body: blockHtml() });
    expect(isLaunchBlock(inBody.document.getElementById(LAUNCH_BLOCK_ID), inBody.document.head)).toBe(false);
    const json = page({ head: blockHtml({ type: "application/json" }) });
    expect(isLaunchBlock(json.document.getElementById(LAUNCH_BLOCK_ID), json.document.head)).toBe(false);
    const div = page({ head: `<template><div id="${LAUNCH_BLOCK_ID}"></div></template>` });
    expect(isLaunchBlock(div.document.getElementById(LAUNCH_BLOCK_ID), div.document.head)).toBe(false);
    expect(isLaunchBlock(null, inHead.document.head)).toBe(false);
  });
});

describe("the receiver takes the launch block (INV-104 (1)(2)(3), SC-L08, SC-L09)", () => {
  it("AT-LAUNCH-36 (INV-105) reads the full path from data-path; none, or empty, is null", () => {
    const read = (parts: { path: string } | {}) => readLaunchBlock(page({ head: blockHtml(parts as unknown as Parameters<typeof blockHtml>[0]) }).document.getElementById(LAUNCH_BLOCK_ID) as HTMLElement) as { name: string; path: string | null; bytes: Uint8Array<ArrayBuffer> };
    expect(read({ path: b64Name(FULL_PATH) }).path).toBe(FULL_PATH);
    expect(read({}).path).toBeNull(); // an older launcher
    expect(read({ path: "" }).path).toBeNull();
    expect(read({ path: "%%%" })).toBeNull(); // not Base64: the whole block is unreadable
    expect(read({ path: b64([0xc3, 0x28]) })).toBeNull(); // not UTF-8
  });

  it("AT-LAUNCH-25 keeps the file as the early drop with no handle, and removes the block", async () => {
    const win = page({ head: blockHtml({ name: b64Name(NAME_JA), path: b64Name(FULL_PATH) }) });
    const warn = vi.spyOn(console, "warn");
    installBoot(win);
    expect(win.document.getElementById(LAUNCH_BLOCK_ID)).toBeNull();
    const early = win.__grsmdBoot.takeEarlyInput() as Extract<EarlyInput, { kind: "drop" }>;
    expect(early.kind).toBe("drop");
    expect(early.handlePromise).toBeNull();
    expect(early.file).toBeInstanceOf(win.File);
    expect(early.file.name).toBe(NAME_JA);
    expect(early.file.size).toBe(BYTES.length);
    expect([...(await bytesOf(win, early.file))]).toEqual([...BYTES]);
    expect(early.launchPath).toBe(FULL_PATH); // for [Save] (INV-105)
    expect(warn).not.toHaveBeenCalled();
  });

  it("AT-LAUNCH-26 a block that cannot be read: no early input, one warning, the block removed", () => {
    const win = page({ head: blockHtml({ text: "not base64 !" }) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    installBoot(win);
    expect(win.document.getElementById(LAUNCH_BLOCK_ID)).toBeNull();
    expect(win.__grsmdBoot.takeEarlyInput()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("GRSMD: the launch file could not be read."); // spec 4.3
  });

  it("AT-LAUNCH-27 an element with the id outside <head> is not taken and stays", () => {
    const win = page({ body: blockHtml() });
    installBoot(win);
    expect(win.document.getElementById(LAUNCH_BLOCK_ID)).not.toBeNull();
    expect(win.__grsmdBoot.takeEarlyInput()).toBeNull();
  });

  it("AT-LAUNCH-28 a page without a block keeps no early input", () => {
    const win = page();
    installBoot(win);
    expect(win.__grsmdBoot.takeEarlyInput()).toBeNull();
  });

  it("AT-LAUNCH-29 a drop before the core runs wins over the launch file (the last input)", () => {
    const win = page({ head: blockHtml() });
    installBoot(win);
    const dropped = new win.File(["# B"], "b.md");
    const event = new win.Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { files: [dropped], items: [] } });
    win.document.body.dispatchEvent(event);
    const early = win.__grsmdBoot.takeEarlyInput() as Extract<EarlyInput, { kind: "drop" }>;
    expect(early.kind).toBe("drop");
    expect(early.file).toBe(dropped);
  });
});

describe("the URL of the GRSMD.html that the launcher copied (INV-125, launcher spec FR-G12, FR-G13)", () => {
  const GRSMD_URL = "file:///C:/Tools/a%20b/GRSMD.html";
  const block = (parts: Parameters<typeof blockHtml>[0]) => page({ head: blockHtml(parts) });

  it.each([
    ["a file: URL", b64Name(GRSMD_URL), GRSMD_URL],
    ["a folder of the network", b64Name("file://server/share/GRSMD.html"), "file://server/share/GRSMD.html"],
    ["none (an older launcher)", undefined, null],
    ["an empty text", "", null],
    ["not Base64", "%%%", null],
    ["not UTF-8", b64([0xc3, 0x28]), null],
    ["a path, not a URL", b64Name("Tools/GRSMD.html"), null],
    ["a URL that is no file: URL", b64Name("https://example.com/GRSMD.html"), null],
  ])("AT-LAUNCH-47 %s", (_label, url, expected) => {
    const win = block({ url });
    expect(readGrsmdUrl(win.document.getElementById(LAUNCH_BLOCK_ID) as HTMLElement)).toBe(expected);
    installBoot(win);
    expect(win.__grsmdBoot.grsmdUrl).toBe(expected);
    expect(win.__grsmdBoot.takeEarlyInput()).not.toBeNull();
  });

  it("AT-LAUNCH-48 the URL stays when another drop wins or the file cannot be read, and the page and the console hold nothing of it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = block({ url: b64Name(GRSMD_URL), text: "not base64 !" });
    installBoot(broken);
    expect(broken.__grsmdBoot.takeEarlyInput()).toBeNull();
    expect(broken.__grsmdBoot.grsmdUrl).toBe(GRSMD_URL);
    expect(warn.mock.calls).toEqual([["GRSMD: the launch file could not be read."]]);

    const win = block({ url: b64Name(GRSMD_URL) });
    installBoot(win);
    const event = new win.Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { files: [new win.File(["# B"], "b.md")], items: [] } });
    win.document.body.dispatchEvent(event);
    win.__grsmdBoot.takeEarlyInput();
    expect(win.__grsmdBoot.grsmdUrl).toBe(GRSMD_URL);
    expect(win.document.documentElement.outerHTML).not.toContain(b64Name(GRSMD_URL));
  });

  it("AT-LAUNCH-49 a page without a launch block has no URL, and a block in <body> is not the launcher's", () => {
    const win = page({ body: blockHtml({ url: b64Name(GRSMD_URL) }) });
    installBoot(win);
    expect(win.__grsmdBoot.grsmdUrl).toBeNull();
  });
});

describe("the launch slot of the build (INV-104 (5), FR-G01)", () => {
  const head = (inside: string) => `<!doctype html><html><head><meta charset="UTF-8">${inside}</head><body><script>var s = "</head>";</script></body></html>`;

  it("AT-LAUNCH-30 one slot inside <head> is right", () => {
    expect(launchSlotError(head(LAUNCH_SLOT))).toBeNull();
  });

  it.each([
    ["no slot", head(""), "no launch slot"],
    ["two slots", head(LAUNCH_SLOT + LAUNCH_SLOT), "2 launch slots (one expected)"],
    ["a slot after </head>", head("").replace("<body>", `<body>${LAUNCH_SLOT}`), "the launch slot is not inside <head>"],
  ])("AT-LAUNCH-31 %s fails the build", (_label, html, message) => {
    expect(launchSlotError(html)).toBe(message);
    const bundle = { "index.html": { type: "asset", fileName: "index.html", source: html } };
    const ctx = {
      error(msg: string) {
        throw new Error(msg);
      },
    };
    expect(() => (launchSlot.generateBundle as unknown as (options: object, bundle: object) => void).call(ctx, {}, bundle)).toThrow(`index.html: ${message}`);
  });

  it("AT-LAUNCH-32 the source page has the slot once, inside <head>", async () => {
    const { readFileSync } = await import("node:fs");
    const html = readFileSync(`${process.cwd()}/src/index.html`, "utf8");
    expect(launchSlotError(html)).toBeNull();
  });
});
