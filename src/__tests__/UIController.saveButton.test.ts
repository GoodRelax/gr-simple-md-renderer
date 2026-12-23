import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});
vi.mock("../js/earlyInput.ts", async () => ({
  ...(await vi.importActual("../js/earlyInput.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess, FakeFileHandle } from "./helpers/fakeFs.ts";
import type { Mock } from "vitest";

// Spec: INV-105.

const FULL_PATH = ["D:", "work", "note.md"].join("\\");
const CODE_PATH = ["D:", "work", "a.py"].join("\\");
const labels = CONFIG.messages.saveButton;
const MOD = CONFIG.messages.palette.modifier.other;

let app: TestApp;
let access: FakeFileAccess;
let clipboard: ({ writeText: Mock<() => Promise<void>> }) | ({ writeText: Mock<() => Promise<never>> });

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
  clipboard = { writeText: vi.fn(async () => {}) };
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function start(extra = {}, accessOpts = {}) {
  access = fakeFileAccess(accessOpts);
  app = await setupApp({ fileAccess: access, clipboard, ...extra });
  return app;
}

async function launch(content: string, name: string, launchPath: string) {
  await app.ui.receiveEarlyInput({ kind: "drop", file: new File([content], name, { lastModified: 1000 }), handlePromise: null, launchPath });
  await settle();
  access.calls.length = 0;
}

async function drop(content: string, name: string, handle: FakeFileHandle | null = null) {
  document.dispatchEvent(dropEvent(new File([content], name, { lastModified: 1000 }), handle));
  await settle();
  access.calls.length = 0;
}

/** Why: The tooltip is read as the pointer comes over the button. */
function hoverTitle() {
  app.elements.saveBtn.dispatchEvent(new Event("pointerenter"));
  return app.elements.saveBtn.title;
}

describe("the [Save] button (INV-105)", () => {
  it("AT-LAUNCH-37a should put the full path of a launched document on the clipboard and then open the save dialog with the file name", async () => {
    clipboard = { writeText: vi.fn(async () => void access.calls.push("writeText")) };
    await start();
    await launch("# A\n", "note.md", FULL_PATH);
    expect(app.elements.saveBtn.disabled).toBe(false);
    expect(hoverTitle()).toBe(labels.titleWithPath(MOD));
    app.elements.saveBtn.click();
    await settle();
    expect(clipboard.writeText).toHaveBeenCalledWith(FULL_PATH);
    expect(access.calls.slice(0, 2)).toEqual(["writeText", "startSavePicker:note.md"]);
  });

  it("AT-LAUNCH-37b should offer no path and show the plain tooltip when the document has its file after the first save", async () => {
    await start();
    await launch("# A\n", "note.md", FULL_PATH);
    expect(hoverTitle()).toBe(labels.titleWithPath(MOD));
    app.elements.saveBtn.click();
    await settle();
    clipboard.writeText.mockClear();
    access.calls.length = 0;
    expect(app.elements.saveBtn.title).toBe(labels.title(MOD)); // Why: The pointer is still over the button.
    expect(hoverTitle()).toBe(labels.title(MOD));
    app.elements.saveBtn.click();
    await settle();
    expect(clipboard.writeText).not.toHaveBeenCalled();
    expect(access.calls).not.toContain("startSavePicker:note.md");
  });

  it.each([
    ["dropped with a handle", true],
    ["dropped without a handle (no launch path)", false],
  ])("AT-LAUNCH-38a should put nothing on the clipboard and show the plain tooltip for a document %s", async (_label, withHandle) => {
    await start();
    const handle = withHandle ? fakeFileHandle({ name: "doc.md", content: ["# A\n"], calls: access.calls }) : null;
    await drop("# A\n", "doc.md", handle);
    expect(hoverTitle()).toBe(labels.title(MOD));
    app.elements.saveBtn.click();
    await settle();
    expect(clipboard.writeText).not.toHaveBeenCalled();
    expect(access.calls.length).toBeGreaterThan(0); // Why: It saved as Ctrl+S does.
  });

  it("AT-LAUNCH-38b should offer the path for a launched code file too", async () => {
    const dialog = { askOpen: vi.fn(async () => null), askSaveEncoding: vi.fn(async () => null) };
    await start({ codeDialog: dialog }, { picker: Promise.resolve(fakeFileHandle({ name: "a.py" })) });
    await launch("x = 1\n", "a.py", CODE_PATH);
    expect(hoverTitle()).toBe(labels.titleWithPath(MOD));
    app.elements.saveBtn.click();
    await settle();
    expect(clipboard.writeText).toHaveBeenCalledWith(CODE_PATH);
    expect(access.calls).toEqual(["startSavePicker:a.py", "writeFile:a.py"]);
    // Why: After the save the code document has its file.
    clipboard.writeText.mockClear();
    expect(hoverTitle()).toBe(labels.title(MOD));
    app.elements.saveBtn.click();
    await settle();
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });

  it("AT-LAUNCH-39a should keep [Save] off in the initial view, where a click does nothing", async () => {
    await start();
    expect(app.elements.saveBtn.disabled).toBe(true);
    await app.ui.saving.saveFromButton();
    expect(clipboard.writeText).not.toHaveBeenCalled();
    expect(access.calls).toEqual([]);
  });

  it("AT-LAUNCH-39b should keep [Save] off in the code view without the code editor", async () => {
    await start();
    await launch("x = 1\n", "a.py", CODE_PATH);
    expect(app.elements.saveBtn.disabled).toBe(true);
    await app.ui.saving.saveFromButton();
    expect(clipboard.writeText).not.toHaveBeenCalled();
    expect(access.calls).toEqual([]);
  });

  it.each([
    ["a launched Markdown file", "# A\n", "note.md", FULL_PATH, {}],
    ["a launched code file", "x = 1\n", "a.py", CODE_PATH, { codeDialog: { askOpen: vi.fn(async () => null), askSaveEncoding: vi.fn(async () => null) } }],
  ])("AT-LAUNCH-45 INV-105 (3): should give %s the path at each press and show the download tooltip when saving is a download (no write API)", async (_label, content, name, path, extra) => {
    await start(extra, { canWrite: false });
    await launch(content, name, path);
    expect(hoverTitle()).toBe(labels.titleWithPathDownload(MOD));
    for (const press of [1, 2]) {
      app.elements.saveBtn.click();
      await settle();
      expect(clipboard.writeText).toHaveBeenCalledTimes(press);
      expect(access.downloads).toHaveLength(press);
    }
    expect(clipboard.writeText).toHaveBeenLastCalledWith(path);
    expect(access.downloads[1].name).toBe(name);
    expect(app.elements.saveBtn.title).toBe(labels.titleWithPathDownload(MOD)); // Why: The location did not change.
  });

  it("AT-LAUNCH-46 INV-105 (1): should not let a clipboard that refuses the path stop the save: the save dialog opens inside the press", async () => {
    clipboard = { writeText: vi.fn(() => Promise.reject(new Error("denied"))) };
    await start();
    await launch("# A\n", "note.md", FULL_PATH);
    app.elements.saveBtn.click(); // Why: The dialog must be asked for in the press itself, so nothing is awaited (INV-33).
    expect(access.calls[0]).toBe("startSavePicker:note.md");
    await settle();
    expect(clipboard.writeText).toHaveBeenCalledWith(FULL_PATH);
  });
});
