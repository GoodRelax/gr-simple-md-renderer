import { describe, it, expect, vi, afterEach } from "vitest";
import { JSDOM } from "jsdom";
import { installBoot } from "../js/boot.ts";
import { LAUNCH_BLOCK_ID, isLaunchBlock, readGrsmdUrl, readLaunchBlock } from "../js/earlyInput.ts";
import { LAUNCH_SLOT, launchSlot, launchSlotError } from "../../vite.config.js";
import type { EarlyInput } from "../js/classes/LibraryLoader.ts";

// Spec: INV-104, SC-L08, SC-L09.

const NAME_JA = `${String.fromCharCode(0x30e1, 0x30e2)}.md`; // Why: A non-ASCII file name is written in ASCII.
const BYTES = Uint8Array.from([0xef, 0xbb, 0xbf, 0x23, 0x20, 0x41, 0x0d, 0x0a, 0x00, 0xff]);
const LINK_KEY = "ab".repeat(32);
const LINK_PROOF = "cd".repeat(32);

afterEach(() => vi.restoreAllMocks());

/** Why: The launcher writes the Base64 of the bytes. */
const b64 = (bytes: Uint8Array<ArrayBuffer> | number[]) => Buffer.from(bytes).toString("base64");
const b64Name = (name: string) => Buffer.from(name, "utf8").toString("base64");

/** Spec: 4.4. */
function blockHtml({
  name = b64Name("note.md"), text = b64(BYTES), type = "text/plain", id = LAUNCH_BLOCK_ID, path, time, url, port, key, proof = key && LINK_PROOF, folder,
}: {
  name?: string; text?: string; type?: string; id?: string; path?: string; time?: string; url?: string; port?: string; key?: string; proof?: string; folder?: string;
} = {}) {
  const pathAttr = path === undefined ? "" : ` data-path="${path}"`;
  const timeAttr = time === undefined ? "" : ` data-last-modified="${time}"`;
  const urlAttr = url === undefined ? "" : ` data-grsmd-url="${url}"`;
  const portAttr = port === undefined ? "" : ` data-link-port="${port}"`;
  const keyAttr = key === undefined ? "" : ` data-link-key="${key}"`;
  const proofAttr = proof === undefined ? "" : ` data-link-proof="${proof}"`;
  const folderAttr = folder === undefined ? "" : ` data-link-folder="${folder}"`;
  return `<script type="${type}" id="${id}" data-name="${name}"${pathAttr}${timeAttr}${urlAttr}${portAttr}${keyAttr}${proofAttr}${folderAttr}>${text}</script>`;
}

const FULL_PATH = ["D:", "work", String.fromCharCode(0x30e1, 0x30e2), "note.md"].join("\\");

function page({ head = "", body = "" } = {}) {
  return new JSDOM(`<!doctype html><html><head>${head}</head><body><textarea id="editor"></textarea>${body}</body></html>`).window;
}

async function bytesOf(win: Window & typeof globalThis, file: File) {
  const buffer = await new Promise<ArrayBuffer>((resolve) => {
    const reader = new win.FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(file);
  });
  return new Uint8Array(buffer);
}

describe("readLaunchBlock and isLaunchBlock (INV-104 (1)(3)(4))", () => {
  it("AT-LAUNCH-20 should decode the name (UTF-8) and keep the bytes unchanged (BOM, CR LF, NUL kept)", () => {
    const win = page({ head: blockHtml({ name: b64Name(NAME_JA) }) });
    const read = readLaunchBlock(win.document.getElementById(LAUNCH_BLOCK_ID) as HTMLElement) as { name: string; path: string | null; bytes: Uint8Array<ArrayBuffer> };
    expect(read.name).toBe(NAME_JA);
    expect([...read.bytes]).toEqual([...BYTES]);
  });

  it("AT-LAUNCH-21 should take an empty file as a file", () => {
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
  ])("AT-LAUNCH-22 should give null when %s", (_label, parts) => {
    const win = page({ head: blockHtml(parts) });
    expect(readLaunchBlock(win.document.getElementById(LAUNCH_BLOCK_ID) as HTMLElement)).toBeNull();
  });

  it("AT-LAUNCH-23 should give null when data-name is missing", () => {
    const win = page({ head: `<script type="text/plain" id="${LAUNCH_BLOCK_ID}">${b64(BYTES)}</script>` });
    expect(readLaunchBlock(win.document.getElementById(LAUNCH_BLOCK_ID) as HTMLElement)).toBeNull();
  });

  it("AT-LAUNCH-24 should take only a text/plain script right under <head> as the block", () => {
    const inHead = page({ head: blockHtml() });
    expect(isLaunchBlock(inHead.document.getElementById(LAUNCH_BLOCK_ID), inHead.document.head)).toBe(true);
    const inBody = page({ body: blockHtml() });
    expect(isLaunchBlock(inBody.document.getElementById(LAUNCH_BLOCK_ID), inBody.document.head)).toBe(false);
    const json = page({ head: blockHtml({ type: "application/json" }) });
    expect(isLaunchBlock(json.document.getElementById(LAUNCH_BLOCK_ID), json.document.head)).toBe(false);
    // Why: The HTML parser moves a <div> of the source out of <head>, so the script of the page puts it there.
    const div = Object.assign(inHead.document.createElement("div"), { id: LAUNCH_BLOCK_ID, type: "text/plain" });
    inHead.document.head.append(div);
    expect(isLaunchBlock(div, inHead.document.head)).toBe(false);
    expect(isLaunchBlock(null, inHead.document.head)).toBe(false);
  });
});

describe("the receiver takes the launch block (INV-104 (1)(2)(3), SC-L08, SC-L09)", () => {
  it("AT-LAUNCH-36 (INV-105) should read the full path from data-path, and give null for none or empty", () => {
    const read = (parts: { path: string } | {}) => readLaunchBlock(page({ head: blockHtml(parts as unknown as Parameters<typeof blockHtml>[0]) }).document.getElementById(LAUNCH_BLOCK_ID) as HTMLElement) as { name: string; path: string | null; bytes: Uint8Array<ArrayBuffer> };
    expect(read({ path: b64Name(FULL_PATH) }).path).toBe(FULL_PATH);
    expect(read({}).path).toBeNull(); // Why: An older launcher writes no data-path.
    expect(read({ path: "" }).path).toBeNull();
    expect(read({ path: "%%%" })).toBeNull(); // Why: A path that is not Base64 makes the whole block unreadable.
    expect(read({ path: b64([0xc3, 0x28]) })).toBeNull(); // Why: These bytes are not UTF-8.
  });

  it.each([
    ["1766500000123", 1766500000123],
    ["0", 0],
    [undefined, null],
    ["", null],
    ["-5", null],
    ["1e3", null],
    ["9999999999999999", null],
  ])("AT-LAUNCH-57 (INV-104 (1-d)) should take data-last-modified %j as the time %j of the file, and open the file in any case", (time, lastModified) => {
    const win = page({ head: blockHtml({ time }) });
    installBoot(win);
    const early = win.__grsmdBoot.takeEarlyInput() as Extract<EarlyInput, { kind: "drop" }>;
    expect([early.file.name, early.lastModified]).toEqual(["note.md", lastModified]);
    if (lastModified !== null) expect(early.file.lastModified).toBe(lastModified);
  });

  it("AT-LAUNCH-25 should keep the file as the early drop with no handle, and remove the block", async () => {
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
    expect(early.launchPath).toBe(FULL_PATH); // Spec: INV-105.
    expect(warn).not.toHaveBeenCalled();
  });

  it("AT-LAUNCH-26 should give no early input, one warning and a removed block for a block that cannot be read", () => {
    const win = page({ head: blockHtml({ text: "not base64 !" }) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    installBoot(win);
    expect(win.document.getElementById(LAUNCH_BLOCK_ID)).toBeNull();
    expect(win.__grsmdBoot.takeEarlyInput()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("GRSMD: the launch file could not be read."); // Spec: 4.3.
  });

  it("AT-LAUNCH-27 should not take an element with the id outside <head>, which stays", () => {
    const win = page({ body: blockHtml() });
    installBoot(win);
    expect(win.document.getElementById(LAUNCH_BLOCK_ID)).not.toBeNull();
    expect(win.__grsmdBoot.takeEarlyInput()).toBeNull();
  });

  it("AT-LAUNCH-28 should keep no early input for a page without a block", () => {
    const win = page();
    installBoot(win);
    expect(win.__grsmdBoot.takeEarlyInput()).toBeNull();
  });

  it("AT-LAUNCH-29 should let a drop before the core runs win over the launch file (the last input)", () => {
    const win = page({ head: blockHtml({ port: "45812", key: LINK_KEY }) });
    installBoot(win);
    expect(win.__grsmdBoot.early).toMatchObject({ launchLink: { port: 45812, key: LINK_KEY, proof: LINK_PROOF } });
    const dropped = new win.File(["# B"], "b.md");
    const event = new win.Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { files: [dropped], items: [] } });
    win.document.body.dispatchEvent(event);
    const early = win.__grsmdBoot.takeEarlyInput() as Extract<EarlyInput, { kind: "drop" }>;
    expect(early.kind).toBe("drop");
    expect(early.file).toBe(dropped);
    expect(early).not.toHaveProperty("launchLink");
  });

  it("AT-LFL-11 (INV-150) should replace the launched file and its link with an early paste", () => {
    const win = page({ head: blockHtml({ port: "45812", key: LINK_KEY }) });
    installBoot(win);
    expect(win.__grsmdBoot.early).toMatchObject({ launchLink: { port: 45812, key: LINK_KEY, proof: LINK_PROOF } });
    const event = new win.Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => "# Pasted" } });
    win.document.body.dispatchEvent(event);
    expect(win.__grsmdBoot.takeEarlyInput()).toEqual({ kind: "paste", text: "# Pasted" });
    expect(win.__grsmdBoot.early).toBeNull();
  });
});

describe("Launch block save link (INV-150)", () => {
  it.each([1, 45812, 65535])("AT-LFL-10 should keep the link in early input and remove the block for port %i", (port) => {
    const win = page({ head: blockHtml({ port: String(port), key: LINK_KEY }) });
    const block = win.document.getElementById(LAUNCH_BLOCK_ID) as HTMLElement;
    expect(readLaunchBlock(block)?.launchLink).toEqual({ port, key: LINK_KEY, proof: LINK_PROOF });
    installBoot(win);
    expect(win.__grsmdBoot.takeEarlyInput()).toMatchObject({ kind: "drop", file: { name: "note.md" }, launchLink: { port, key: LINK_KEY, proof: LINK_PROOF } });
    expect(win.document.getElementById(LAUNCH_BLOCK_ID)).toBeNull();
    expect(win.document.documentElement.outerHTML).not.toContain(LINK_KEY);
  });

  it.each([
    [undefined, undefined],
    ["", []],
    [b64Name("sub/\u8cc7\u6599"), ["sub", "\u8cc7\u6599"]],
    ["%", undefined],
  ])("AT-LFL-14 (INV-149) should read the way to the folder from the attribute %j and cut the window that opened the page", (folder, expected) => {
    const win = page({ head: blockHtml({ port: "45812", key: LINK_KEY, folder }) });
    win.opener = {} as Window;
    installBoot(win);
    const early = win.__grsmdBoot.takeEarlyInput() as Extract<EarlyInput, { kind: "drop" }>;
    expect(early.launchLink).toEqual({ port: 45812, key: LINK_KEY, proof: LINK_PROOF, folderNames: expected });
    expect(early.file.name).toBe("note.md");
    expect(win.opener).toBeNull();
  });

  it.each([
    [undefined, undefined],
    [undefined, LINK_KEY],
    ["80", undefined],
    ["0", LINK_KEY],
    ["65536", LINK_KEY],
    ["80a", LINK_KEY],
    [" 80", LINK_KEY],
    ["80", LINK_KEY.slice(1)],
    ["80", LINK_KEY.toUpperCase()],
    ["80", LINK_KEY, ""],
    ["80", LINK_KEY, LINK_PROOF.slice(1)],
  ])("AT-LFL-10a should open the file without a link or a warning for attributes %j, %j and %j", async (port, key, proof?) => {
    const win = page({ head: blockHtml({ port, key, ...(proof === undefined ? {} : { proof }) }) });
    const warn = vi.spyOn(console, "warn");
    installBoot(win);
    const early = win.__grsmdBoot.takeEarlyInput() as Extract<EarlyInput, { kind: "drop" }>;
    expect(early.file.name).toBe("note.md");
    expect(await bytesOf(win, early.file)).toEqual(BYTES);
    expect(early.launchLink).toBeNull();
    expect(win.document.getElementById(LAUNCH_BLOCK_ID)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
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
  ])("AT-LAUNCH-47 should read the URL of GRSMD.html, or null, for %s", (_label, url, expected) => {
    const win = block({ url });
    expect(readGrsmdUrl(win.document.getElementById(LAUNCH_BLOCK_ID) as HTMLElement)).toBe(expected);
    installBoot(win);
    expect(win.__grsmdBoot.grsmdUrl).toBe(expected);
    expect(win.__grsmdBoot.takeEarlyInput()).not.toBeNull();
  });

  it("AT-LAUNCH-48 should keep the URL when another drop wins or the file cannot be read, and let the page and the console hold nothing of it", () => {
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

  it("AT-LAUNCH-49 should give no URL for a page without a launch block, and not take a block in <body> as the launcher's", () => {
    const win = page({ body: blockHtml({ url: b64Name(GRSMD_URL) }) });
    installBoot(win);
    expect(win.__grsmdBoot.grsmdUrl).toBeNull();
  });
});

describe("the launch slot of the build (INV-104 (5), FR-G01)", () => {
  const head = (inside: string) => `<!doctype html><html><head><meta charset="UTF-8">${inside}</head><body><script>var s = "</head>";</script></body></html>`;

  it("AT-LAUNCH-30 should accept one slot inside <head>", () => {
    expect(launchSlotError(head(LAUNCH_SLOT))).toBeNull();
  });

  it.each([
    ["no slot", head(""), "no launch slot"],
    ["two slots", head(LAUNCH_SLOT + LAUNCH_SLOT), "2 launch slots (one expected)"],
    ["a slot after </head>", head("").replace("<body>", `<body>${LAUNCH_SLOT}`), "the launch slot is not inside <head>"],
  ])("AT-LAUNCH-31 should fail the build for %s", (_label, html, message) => {
    expect(launchSlotError(html)).toBe(message);
    const bundle = { "index.html": { type: "asset", fileName: "index.html", source: html } };
    const ctx = {
      error(msg: string) {
        throw new Error(msg);
      },
    };
    expect(() => (launchSlot.generateBundle as unknown as (options: object, bundle: object) => void).call(ctx, {}, bundle)).toThrow(`index.html: ${message}`);
  });

  it("AT-LAUNCH-32 should have the slot once, inside <head>, in the source page", async () => {
    const { readFileSync } = await import("node:fs");
    const html = readFileSync(`${process.cwd()}/src/index.html`, "utf8");
    expect(launchSlotError(html)).toBeNull();
  });
});
