import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFIG } from "../js/config.ts";
import { pngHeaderStatus, pictureLabel, pictureTailStart } from "../js/embeddedImages.ts";
import { spellWordsOf } from "../js/spellWords.ts";
import { imagePasteStateMachine } from "../js/imagePasteTransitions.ts";
import { selectCell } from "../js/stateTable.ts";
import { showEditorsOnPaper } from "../js/paperEditors.ts";
import { utf8BytesOf } from "../js/textEncoding.ts";
import BrowserImagePaste from "../js/classes/BrowserImagePaste.ts";
import DocumentIndex from "../js/classes/DocumentIndex.ts";
import DocumentSession from "../js/classes/DocumentSession.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import MarkdownTextOps from "../js/classes/MarkdownTextOps.ts";
import OpenedBlock from "../js/classes/OpenedBlock.ts";
import { drawn, flush, setupEdit } from "./helpers/editStack.ts";
import type { EditStack } from "./helpers/editStack.ts";
import { tap } from "./helpers/editDom.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const URL = `data:image/png;base64,${PNG}`;
const DEFINITION = `[image-1]: ${URL}`;
const messages = CONFIG.messages.picturePaste;
let stack: EditStack | null = null;

afterEach(() => {
  stack?.teardown();
  stack = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function pictureFile(type = "image/png", bytes: BlobPart = Uint8Array.from(atob(PNG), (char) => char.charCodeAt(0))) {
  return new File([bytes], "picture", { type });
}

function pasteEvent(items: Array<{ kind: string; type: string; getAsFile: () => File | null }>, files: File[], text = "") {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  const types = items.some((item) => item.kind === "file") || files.length ? ["Files"] : ["text/plain"];
  Object.defineProperty(event, "clipboardData", { value: { items, files, types, getData: vi.fn(() => text) } });
  return event as ClipboardEvent;
}

const itemFor = (file: File) => ({ kind: "file", type: file.type, getAsFile: vi.fn(() => file) });
const picturePaste = () => pasteEvent([itemFor(pictureFile())], []);

function pendingResult<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function sessionWith(wrapperPrefix = "") {
  return new DocumentSession({
    documentId: 1, wrapperPrefix, wrapperSuffix: "\n-->", lineEnding: "\r\n", hasBom: true,
    baselineBodyText: null, baselineLastModified: null,
  });
}

async function openDocument(body: string) {
  const s = await setupEdit(body);
  stack = s;
  s.bec.host.readPictureSession = () => sessionWith();
  return s;
}

function openFirst(s: EditStack) {
  const first = s.preview.querySelector<HTMLElement>("#preview > .md-block, .md-block-empty");
  if (!first) throw new Error("No first block to open");
  tap(first);
  const editor = s.editor();
  editor.focus();
  return editor;
}

describe("Clipboard pictures (INV-151)", () => {
  it.each([" ", "\n", "words", "https://example.test/"])("AT-PIC-01 should leave a picture with plain text %j to the text paste", (text) => {
    const item = itemFor(pictureFile());
    expect(BrowserImagePaste.readClipboardPicture(pasteEvent([item], [], text))).toBeNull();
    expect(item.getAsFile).not.toHaveBeenCalled();
  });

  it("AT-PIC-01a should read each image once and use the file list when an item cannot give its file", () => {
    const file = pictureFile();
    const item = itemFor(file);
    expect(BrowserImagePaste.readClipboardPicture(pasteEvent([item], [file]))).toEqual({ kind: "png", file });
    expect(item.getAsFile).toHaveBeenCalledOnce();
    expect(BrowserImagePaste.readClipboardPicture(pasteEvent([{ ...item, getAsFile: () => null }], [file]))).toEqual({ kind: "png", file });
    expect(BrowserImagePaste.readClipboardPicture(pasteEvent([], [], "text"))).toBeNull();
  });

  it("AT-PIC-01b should distinguish multiple pictures, SVG and a picture that cannot be obtained", () => {
    const file = pictureFile();
    const item = itemFor(file);
    expect(BrowserImagePaste.readClipboardPicture(pasteEvent([item, item], []))).toEqual({ kind: "multiple" });
    expect(BrowserImagePaste.readClipboardPicture(pasteEvent([], [pictureFile("image/svg+xml")]))).toEqual({ kind: "wrongFormat" });
    expect(BrowserImagePaste.readClipboardPicture(pasteEvent([{ ...item, getAsFile: () => null }], []))).toEqual({ kind: "unreadable" });
  });

  it("AT-PIC-02 should refuse a 4 MiB clipboard picture before preparing it", () => {
    const turn = new EventTurn();
    const toast = vi.fn();
    const capture = vi.fn();
    const paste = new BrowserImagePaste(turn, toast);
    const file = pictureFile();
    Object.defineProperty(file, "size", { value: 4 * 1024 * 1024 });
    const event = pasteEvent([], [file]);
    expect(turn.run(() => paste.pastePicture(event, capture))).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(toast).toHaveBeenCalledWith(messages.tooLarge);
    expect(capture).not.toHaveBeenCalled();
  });

  it("AT-PIC-02a should distinguish invalid PNG headers from excess pixels before decoding", () => {
    const header = Uint8Array.from(atob(PNG), (char) => char.charCodeAt(0));
    expect(pngHeaderStatus(header, 1)).toBe("valid");
    expect(pngHeaderStatus(header.slice(0, 23), 1)).toBe("invalid");
    const view = new DataView(header.buffer);
    view.setUint32(16, 16_000_001);
    expect(pngHeaderStatus(header, 16_000_000)).toBe("tooLarge");
    view.setUint32(20, 0);
    expect(pngHeaderStatus(header, 16_000_000)).toBe("invalid");
    header[0] = 0;
    view.setUint32(20, 1);
    expect(pngHeaderStatus(header, 16_000_001)).toBe("invalid");
  });

  it("AT-PIC-02b should report the pixel limit before reading the picture data URL", async () => {
    const s = await openDocument("Before");
    const editor = openFirst(s);
    const header = Uint8Array.from(atob(PNG), (char) => char.charCodeAt(0));
    const dimensions = new DataView(header.buffer);
    dimensions.setUint32(16, 5000);
    dimensions.setUint32(20, 4000);
    const readData = vi.spyOn(FileReader.prototype, "readAsDataURL");
    editor.dispatchEvent(pasteEvent([], [pictureFile("image/png", header)]));
    await flush();
    expect(readData).not.toHaveBeenCalled();
    expect(s.host.showToast.mock.calls).toEqual([[messages.tooLarge]]);
    expect(s.drawing.body.getBody()).toBe("Before");
    expect(s.drawing.body.canUndo()).toBe(false);
  });

  it("AT-PIC-14c should dispatch picture guidance once for a cell paste outside composition", async () => {
    const s = await openDocument("| Head |\n| --- |\n| Cell |");
    const cell = s.preview.querySelector("td")!;
    tap(cell);
    expect(s.bec.cellState()).not.toBeNull();
    const dispatch = vi.spyOn(s.bec, "dispatch");
    const item = itemFor(pictureFile());
    cell.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    cell.dispatchEvent(pasteEvent([item], []));
    expect(item.getAsFile).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    cell.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    const event = pasteEvent([item], []);
    cell.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith("pictureGuidanceRequested", {
      kind: "pictureGuidance",
      preventPaste: expect.any(Function),
    });
    expect(s.host.showToast.mock.calls).toEqual([[messages.openBlock]]);
  });

  it("AT-PIC-01c should leave the clipboard unread during composition in a block", async () => {
    const s = await openDocument("Text");
    const editor = openFirst(s);
    const item = itemFor(pictureFile());
    const event = pasteEvent([item], []);
    editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    editor.dispatchEvent(event);
    expect(item.getAsFile).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
});

describe("Picture preparation state machine (INV-151)", () => {
  it("AT-PIC-03 should match the diagram and decide every preparation crossing and guard", () => {
    expect(diagramTransitions("11-aa")).toEqual(tableTransitions(imagePasteStateMachine));
    const outcomes = Object.fromEntries(Object.entries(imagePasteStateMachine).map(([event, states]) => [
      event, ["idle", "preparing"].flatMap((state) => [false, true].map((isCurrent) => {
        const next = selectCell(states[state], () => isCurrent);
        return next ? [next.to, ...next.actions] : null;
      })),
    ]));
    expect(outcomes).toEqual({
      imagePasted: [["preparing", "preparePicture"], ["preparing", "preparePicture"], ["preparing", "tellBusy"], ["preparing", "tellBusy"]],
      imagePrepared: [null, null, null, ["idle", "sendPicture"]],
      imagePreparationFailed: [null, null, null, ["idle", "sendReadFailure"]],
      pasteTargetLeft: [null, null, ["idle", "cancelPreparation"], ["idle", "cancelPreparation"]],
    });
  });

  it("AT-PIC-03a should keep the newer request when an abandoned read fails", async () => {
    const turn = new EventTurn();
    const toast = vi.fn();
    const paste = new BrowserImagePaste(turn, toast);
    const old = pendingResult<string>();
    const next = pendingResult<string>();
    const sendPreparedPicture = vi.fn();
    const sendPreparationFailure = vi.fn();
    vi.spyOn(paste, "_readPng").mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    const capture = () => ({ sendPreparationFailure, sendPreparedPicture });
    turn.run(() => paste.pastePicture(picturePaste(), capture));
    turn.run(() => paste.pastePicture(picturePaste(), capture));
    expect(toast.mock.calls).toEqual([[messages.busy]]);
    paste.leaveTarget();
    turn.run(() => paste.pastePicture(picturePaste(), capture));
    old.reject(new Error("old read"));
    await flush();
    expect(sendPreparedPicture).not.toHaveBeenCalled();
    expect(sendPreparationFailure).not.toHaveBeenCalled();
    expect(toast.mock.calls).toEqual([[messages.busy]]);
    next.resolve(URL);
    await flush();
    expect(sendPreparedPicture.mock.calls).toEqual([[URL]]);
  });

  it("AT-PIC-03b should send an active read failure to the target and accept the next paste", async () => {
    const turn = new EventTurn();
    const toast = vi.fn();
    const paste = new BrowserImagePaste(turn, toast);
    const sendPreparedPicture = vi.fn();
    const sendPreparationFailure = vi.fn();
    const capture = () => ({ sendPreparationFailure, sendPreparedPicture });
    vi.spyOn(paste, "_readPng").mockRejectedValueOnce(new Error("decode")).mockResolvedValueOnce(URL);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    turn.run(() => paste.pastePicture(picturePaste(), capture));
    await flush();
    expect(sendPreparationFailure.mock.calls).toEqual([["unreadable"]]);
    expect(toast).not.toHaveBeenCalled();
    expect(sendPreparedPicture).not.toHaveBeenCalled();
    turn.run(() => paste.pastePicture(picturePaste(), capture));
    await flush();
    expect(sendPreparedPicture.mock.calls).toEqual([[URL]]);
  });

  it("AT-PIC-03c should abort the active file reader when the target is left", async () => {
    const turn = new EventTurn();
    const toast = vi.fn();
    const paste = new BrowserImagePaste(turn, toast);
    const reader = {
      onload: null as (() => void) | null,
      onabort: null as (() => void) | null,
      result: Uint8Array.from(atob(PNG), (char) => char.charCodeAt(0)).buffer,
      abort: vi.fn(() => reader.onabort?.()),
      readAsArrayBuffer: vi.fn(() => reader.onload?.()),
      readAsDataURL: vi.fn(),
    };
    vi.stubGlobal("FileReader", function () { return reader; });
    const capture = () => ({ sendPreparedPicture: vi.fn(), sendPreparationFailure: vi.fn() });
    const file = pictureFile();
    turn.run(() => paste.pastePicture(pasteEvent([], [file]), capture));
    await flush();
    expect(reader.readAsDataURL).toHaveBeenCalledWith(file);
    paste.leaveTarget();
    await flush();
    expect(reader.abort).toHaveBeenCalledOnce();
    expect(toast).not.toHaveBeenCalled();
  });

  it("AT-PIC-03e should abort a pending header read when the block editor closes", async () => {
    const s = await openDocument("Before");
    const editor = openFirst(s);
    const reader = {
      onabort: null as (() => void) | null,
      abort: vi.fn(() => reader.onabort?.()),
      readAsArrayBuffer: vi.fn(),
      readAsDataURL: vi.fn(),
    };
    vi.stubGlobal("FileReader", function () { return reader; });
    editor.dispatchEvent(picturePaste());
    expect(reader.readAsArrayBuffer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ size: 24 }));
    s.bec.dispatch("escapePressed");
    expect(reader.abort).toHaveBeenCalledOnce();
    await flush();
    expect(reader.readAsDataURL).not.toHaveBeenCalled();
    expect(s.host.showToast).not.toHaveBeenCalled();
    expect(s.drawing.body.getBody()).toBe("Before");
  });

  it("AT-PIC-03d should queue a read failure for the block editor to judge after a selection change", async () => {
    const s = await openDocument("Before");
    const editor = openFirst(s);
    const pending = pendingResult<string>();
    vi.spyOn(BrowserImagePaste.prototype, "_readPng").mockReturnValue(pending.promise);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const dispatch = vi.spyOn(s.bec, "dispatch");
    editor.setSelectionRange(1, 1);
    editor.dispatchEvent(picturePaste());
    editor.setSelectionRange(2, 2);
    pending.reject(new Error("decode"));
    await flush();
    expect(dispatch).toHaveBeenCalledWith("embeddedImagePreparationFailed", expect.objectContaining({ reason: "unreadable" }));
    expect(s.host.showToast.mock.calls).toEqual([[messages.targetChanged]]);
    expect(s.editor()).toBe(editor);
    expect(s.drawing.body.canUndo()).toBe(false);
  });
});

describe("Picture edits and history (INV-151)", () => {
  it("AT-PIC-05 should undo typing and the picture separately and preserve ordinary document content after redo", async () => {
    const ordinaryUrl = "https://example.test/guide";
    const suffix = `\n\n# Title\n\n[Guide][ordinary]\n\n[ordinary]: ${ordinaryUrl}`;
    const s = await openDocument("Before" + suffix);
    const editor = openFirst(s);
    editor.value = "Before typed replacement";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    editor.setSelectionRange("Before typed ".length, editor.value.length);
    vi.spyOn(BrowserImagePaste.prototype, "_readPng").mockResolvedValue(URL);
    const draw = vi.spyOn(s.drawing.rendering, "drawChange");
    editor.dispatchEvent(picturePaste());
    await flush();

    const pasted = `Before typed ![][image-1]${suffix}\n\n${DEFINITION}`;
    expect(s.drawing.body.getBody()).toBe(pasted);
    expect(s.editor()).toBeNull();
    expect(draw).toHaveBeenCalledOnce();
    s.bec.dispatch("undoRequested");
    expect(s.drawing.body.getBody()).toBe("Before typed replacement" + suffix);
    s.bec.dispatch("undoRequested");
    expect(s.drawing.body.getBody()).toBe("Before" + suffix);
    s.bec.dispatch("redoRequested");
    expect(s.drawing.body.getBody()).toBe("Before typed replacement" + suffix);
    s.bec.dispatch("redoRequested");
    expect(s.drawing.body.getBody()).toBe(pasted);
    await drawn(s);

    expect(s.preview.querySelector("img")?.getAttribute("src")).toBe(URL);
    expect(s.preview.querySelector("p a")?.getAttribute("href")).toBe(ordinaryUrl);
    const { lexFull } = s.drawing.editing.textLexers();
    expect(spellWordsOf(pasted, lexFull).map(({ word }) => word)).toEqual(["Before", "typed", "Title", "Guide"]);

    const button = document.createElement("button");
    const column = document.createElement("div");
    const panel = document.createElement("div");
    column.append(panel);
    document.body.append(column);
    const index = new DocumentIndex({ button, panel, column, preview: s.preview }, s.scrollMemento, { emptyText: "none" }, () => []);
    try {
      index.setAvailable(true);
      index.show();
      expect(Array.from(panel.querySelectorAll(".index-entry"), (entry) => entry.textContent)).toEqual(["Title"]);
    } finally {
      index.hide();
      column.remove();
    }
  });

  it.each(["", "Before\n\nAfter", "Before\n\nAfter\n"])("AT-PIC-06 should insert at an empty block or gap in %j", async (body) => {
    const s = await openDocument(body);
    if (body) {
      const before = s.block((block) => block.raw.startsWith("Before")).block.id;
      const after = s.block((block) => block.raw.startsWith("After")).block.id;
      s.bec.dispatch("gapInsertRequested", { kind: "gap", afterBlockId: before, beforeBlockId: after });
    } else openFirst(s);
    const editor = s.editor();
    editor.focus();
    vi.spyOn(BrowserImagePaste.prototype, "_readPng").mockResolvedValue(URL);
    editor.dispatchEvent(picturePaste());
    await flush();
    expect(s.drawing.body.getModel()?.links["image-1"]?.href).toBe(URL);
    expect(s.preview.querySelector("img")?.getAttribute("src")).toBe(URL);
    if (body) expect(s.drawing.body.getBody()).toMatch(/^Before\n\n!\[\]\[image-1\]\n\nAfter/);
    s.bec.dispatch("undoRequested");
    expect(s.drawing.body.getBody()).toBe(body);
    expect(s.drawing.body.canUndo()).toBe(false);
    await drawn(s);
  });

  it.each(["`abcd`", "[a](abcd)", "![a](abcd)", "<b title='abcd'>x</b>", "Math $abcd$"])("AT-PIC-06a should leave the edit and history intact inside %s", async (body) => {
    const s = await openDocument(body);
    const editor = openFirst(s);
    const at = body.indexOf("abcd") + 2;
    editor.setSelectionRange(at, at);
    vi.spyOn(BrowserImagePaste.prototype, "_readPng").mockResolvedValue(URL);
    editor.dispatchEvent(picturePaste());
    await flush();
    expect(s.editor()).toBe(editor);
    expect(s.drawing.body.getBody()).toBe(body);
    expect(s.drawing.body.canUndo()).toBe(false);
    expect(s.host.showToast).toHaveBeenLastCalledWith(messages.invalidPlace);
  });

  it.each(["```\nopen", "<div>\nopen"])("AT-PIC-06b should refuse a definition absorbed by an unclosed block %s", async (tail) => {
    const body = `Text\n\n${tail}`;
    const s = await openDocument(body);
    const editor = openFirst(s);
    editor.setSelectionRange(4, 4);
    vi.spyOn(BrowserImagePaste.prototype, "_readPng").mockResolvedValue(URL);
    editor.dispatchEvent(picturePaste());
    await flush();
    expect(s.editor()).toBe(editor);
    expect(s.drawing.body.getBody()).toBe(body);
    expect(s.drawing.body.canUndo()).toBe(false);
    expect(s.host.showToast).toHaveBeenLastCalledWith(messages.invalidPlace);
  });

  it("AT-PIC-07 should reserve draft references, undefined references and defined names without skipping a free number", () => {
    expect(pictureLabel("[IMAGE-1]: /one\n\n![][Image-2]\n\n[image-5]", "[image-3]", ["image-6"])).toBe("image-4");
    expect(pictureLabel("[image-2]", "", ["IMAGE-3"])).toBe("image-1");
  });

  it("AT-PIC-07a should retain a deleted marker's data and choose a fresh label after redo", async () => {
    const s = await openDocument(`Text\n\n![][image-2]\n\n[IMAGE-1]: /one`);
    vi.spyOn(BrowserImagePaste.prototype, "_readPng").mockResolvedValue(URL);
    const first = openFirst(s);
    first.setSelectionRange(4, 4);
    first.dispatchEvent(picturePaste());
    await flush();
    s.bec.dispatch("undoRequested");
    s.bec.dispatch("redoRequested");
    await drawn(s);
    const second = openFirst(s);
    second.value = "Text";
    second.setSelectionRange(4, 4);
    second.dispatchEvent(picturePaste());
    await flush();
    const body = s.drawing.body.getBody();
    expect(body).toContain("Text![][image-4]");
    expect(body).not.toContain("![][image-3]");
    expect(body).toContain(`[image-3]: ${URL}`);
    expect(body).toContain(`[image-4]: ${URL}`);
    expect(body).toContain("![][image-2]");
  });

  it.each([-1, 0, 1])("AT-PIC-08 should count UTF-8 file bytes including the BOM, wrapper and CRLF at limit plus %s", async (delta) => {
    const body = "\u65e5\n";
    const s = await openDocument(body);
    const model = s.drawing.body.getModel();
    if (!model) throw new Error("No Markdown model");
    const id = model.getBlocks()[0].id;
    const opened = new OpenedBlock({ documentId: null, blockId: id, blockType: "paragraph", original: "\u65e5", gap: null });
    const draft = { text: "\u65e5", selStart: 1, selEnd: 1 };
    const editing = s.drawing.editing;
    const lexers = editing.textLexers();
    const context = { ...lexers, colors: [], leafTableOf: (text: string) => MarkdownTextOps.leafTable(text, lexers.lexBlocks(text)) };
    const small = editing.planEmbeddedImage(opened, id, draft, context, URL, sessionWith("<!--\n"));
    if (small.kind !== "ready" || small.change.body === undefined) throw new Error("No candidate body");
    const baseBytes = utf8BytesOf(sessionWith("<!--\n").toFileText(small.change.body)).byteLength;
    const maxBytes = CONFIG.fileDrop.maxBytes;
    CONFIG.fileDrop.maxBytes = 512;
    try {
      const prefix = `<!--\n${"x".repeat(CONFIG.fileDrop.maxBytes - baseBytes + delta)}`;
      const plan = editing.planEmbeddedImage(opened, id, draft, context, URL, sessionWith(prefix));
      expect(plan.kind).toBe(delta > 0 ? "fileTooLarge" : "ready");
      expect(s.drawing.body.getBody()).toBe(body);
    } finally {
      CONFIG.fileDrop.maxBytes = maxBytes;
    }
  });

  it("AT-PIC-09 should discard a successful read after a different document is taken", async () => {
    const s = await openDocument("Before");
    const pending = pendingResult<string>();
    vi.spyOn(BrowserImagePaste.prototype, "_readPng").mockReturnValue(pending.promise);
    const editor = openFirst(s);
    editor.dispatchEvent(picturePaste());
    const body = s.drawing.body;
    body.takeDocument(body.prepareDocument("Other document", 2));
    s.bec.dispatch("documentReplaced");
    pending.resolve(URL);
    await flush();
    expect(body.getBody()).toBe("Other document");
    expect(body.canUndo()).toBe(false);
    expect(s.host.showToast).not.toHaveBeenCalled();
  });

  it.each(["typing", "selection"])("AT-PIC-09a should leave the editor untouched after %s during the read", async (change) => {
    const s = await openDocument("Before");
    const pending = pendingResult<string>();
    vi.spyOn(BrowserImagePaste.prototype, "_readPng").mockReturnValue(pending.promise);
    const editor = openFirst(s);
    editor.setSelectionRange(1, 1);
    editor.dispatchEvent(picturePaste());
    if (change === "typing") {
      editor.value = "Typed";
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    } else editor.setSelectionRange(2, 2);
    pending.resolve(URL);
    await flush();
    expect(s.editor()).toBe(editor);
    expect(s.drawing.body.getBody()).toBe("Before");
    expect(s.drawing.body.canUndo()).toBe(false);
    expect(s.host.showToast).toHaveBeenLastCalledWith(messages.targetChanged);
  });
});

describe("Picture definitions on paper and in search (INV-151)", () => {
  it("AT-PIC-10 should hide an opened multiline picture definition on paper and print an ordinary definition", async () => {
    const s = await openDocument(`[normal]: /page\n\n[image-1]:\n  <${URL}>`);
    const picture = s.block((block) => block.raw.startsWith("[image-1]"));
    tap(picture.el);
    const restore = showEditorsOnPaper(s.preview, s.drawing.body.getModel());
    expect(picture.el.classList.contains("grsmd-paper-picture-definition")).toBe(true);
    expect(picture.el.querySelector(".grsmd-paper-text")).toBeNull();
    restore();
    expect(picture.el.classList.contains("grsmd-paper-picture-definition")).toBe(false);
    s.bec.dispatch("escapePressed");
    tap(s.block((block) => block.raw.startsWith("[normal]")).el);
    const restoreNormal = showEditorsOnPaper(s.preview, s.drawing.body.getModel());
    expect(s.preview.querySelector(".grsmd-paper-text")?.textContent).toBe("[normal]: /page");
    restoreNormal();
  });

  it("AT-PIC-10b should print ordinary text beside a nested picture definition", async () => {
    const s = await openDocument(`![][p]\n\n> Above\n>\n> [p]: <${URL}> "Title"\n>\n> Below`);
    const quote = s.block((block) => block.type === "blockquote");
    tap(quote.el);
    const restore = showEditorsOnPaper(s.preview, s.drawing.body.getModel(), s.drawing.body.lexBlocks);
    const printed = quote.el.querySelector(".grsmd-paper-text")?.textContent;
    expect(printed).toContain("> Above");
    expect(printed).toContain("> Below");
    expect(printed).not.toContain(URL);
    expect(quote.el.classList.contains("grsmd-paper-picture-definition")).toBe(false);
    restore();
  });

  it("AT-PIC-10c should print an invalid definition draft and hide a valid definition draft", async () => {
    const s = await openDocument("Before");
    const editor = openFirst(s);
    const definition = `[p]:\n<${URL}>`;
    const draft = `${definition} ordinary explanatory text`;
    editor.value = draft;
    const restore = showEditorsOnPaper(s.preview, s.drawing.body.getModel(), s.drawing.body.lexBlocks);
    expect(s.preview.querySelector(".grsmd-paper-text")?.textContent).toBe(draft);
    restore();

    editor.value = `${definition} "Caption"`;
    const restoreDefinition = showEditorsOnPaper(s.preview, s.drawing.body.getModel(), s.drawing.body.lexBlocks);
    expect(s.preview.querySelector(".grsmd-paper-picture-definition")).not.toBeNull();
    expect(s.preview.querySelector(".grsmd-paper-text")).toBeNull();
    restoreDefinition();
  });

  it("AT-PIC-10a should preserve the exact separators of the final run of PNG definitions", async () => {
    const prefix = `${DEFINITION}\n\nBody\n\n[normal]: /page`;
    const tail = `\n\n   [image-2]:\n  ${URL}\n\n[image-3]: <${URL}>\n\n`;
    const body = prefix + tail;
    const s = await openDocument(body);
    const ranges = s.drawing.body.getModel()?.pictureRanges ?? [];
    const end = pictureTailStart(ranges, body.length);
    expect(body.slice(0, end)).toBe(prefix);
    expect(body.slice(end)).toBe(tail);
  });
});
