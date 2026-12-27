import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    showActionToast: vi.fn(),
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

import { showActionToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle, BASE_TITLE } from "./helpers/appStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle, deferred } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess, FakeFileHandle } from "./helpers/fakeFs.ts";
import type { MockInstance } from "vitest";

// Spec: INV-111, INV-112.

const DOC = "# Title\n\nHello world.\n";

let app: TestApp;
let access: FakeFileAccess;
let confirmSpy: MockInstance<typeof window.confirm>;

beforeEach(() => {
  confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
  vi.mocked(showActionToast).mockClear();
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Summary: The function shall start the app with a fake file access and a fake save conflict modal, and drop doc.md with a file handle.
async function withDocument(saveConflict = { ask: vi.fn().mockResolvedValue(false) }) {
  access = fakeFileAccess();
  app = await setupApp({ fileAccess: access, saveConflict, codeDialog: {} });
  const handle = fakeFileHandle({ name: "doc.md", content: [DOC], lastModified: 1000, calls: access.calls });
  document.dispatchEvent(dropEvent(new File([DOC], "doc.md", { lastModified: 1000 }), handle));
  await settle();
  access.calls.length = 0;
  return { handle, saveConflict };
}

// Summary: The function shall open the "Hello" paragraph in edit mode and type into it, so that the document is unsaved.
function editHello(text = "Changed.") {
  if (!app.ui.palette.isShown()) keydown(document.body, "e");
  tap(app.block((b) => b.type === "paragraph" && b.raw.startsWith("Hello")).el.firstElementChild as HTMLElement);
  const ta = app.blockEditor();
  ta.value = text;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  pointer(document.body, "pointerdown");
}

const isDirtyTitle = () => document.title === CONFIG.edit.titleUnsavedPrefix + BASE_TITLE;

describe("UIController and the save conflict modal (INV-111)", () => {
  it("AT-SCD-07 should hand the facts of confirmOverwrite to the save conflict modal, and never use window.confirm", async () => {
    const { saveConflict } = await withDocument({ ask: vi.fn().mockResolvedValue(true) });
    const facts = { reason: "changed" as const, baselineTime: 1000, diskTime: 2000 };
    await expect(app.ui.saving.confirmOverwrite(facts)).resolves.toBe(true);
    expect(saveConflict.ask).toHaveBeenCalledWith(facts);
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("AT-SCD-08 should show the modal with both times at Save of a dropped .md whose file changed on disk, and write nothing and keep the '* ' at Cancel", async () => {
    const { handle, saveConflict } = await withDocument();
    handle.state.content = ["# Title\n\nOther app.\n"];
    handle.state.lastModified = 4000;
    editHello();
    await app.ui.requestSave();
    expect(saveConflict.ask.mock.calls).toEqual([[{ reason: "changed", baselineTime: 1000, diskTime: 4000 }]]);
    expect(access.writes).toEqual([]);
    expect(isDirtyTitle()).toBe(true);
    expect(handle.state.content).toEqual(["# Title\n\nOther app.\n"]);
  });
});

// Summary: The function shall write the file as another program does, so that the next check finds a new version.
function writeByOtherApp(handle: FakeFileHandle, text: string) {
  handle.state.content = [text];
  handle.state.lastModified += 1000;
}

describe("UIController and the check on the return to the tab (INV-112)", () => {
  it("AT-DCN-07 should look at the Markdown document's file, not while saving, and show the notice as a toast with [Reload] that reloads", async () => {
    const { handle } = await withDocument({ ask: vi.fn().mockResolvedValue(true) });
    const openFile = vi.spyOn(access, "openFile");
    await app.diskCheck.checkFile();
    expect(openFile.mock.calls).toEqual([[handle]]);
    expect(showActionToast).not.toHaveBeenCalled();

    // Why: a save waits for its permission here, so the document is saving.
    const permission = deferred<"granted">();
    access.startPermissionRequest = () => permission.promise;
    editHello();
    const saving = app.ui.requestSave();
    openFile.mockClear();
    await app.diskCheck.checkFile();
    expect(openFile).not.toHaveBeenCalled();
    permission.resolve("granted");
    await saving;
    await app.diskCheck.checkFile();
    expect(showActionToast).not.toHaveBeenCalled(); // Why: The bytes written are the new baseline (INV-111 (6)).

    const reload = vi.spyOn(app.ui, "reloadDocument").mockResolvedValue(undefined);
    writeByOtherApp(handle, "# Other app\n");
    await app.diskCheck.checkFile();
    expect(showActionToast).toHaveBeenCalledTimes(1);
    const [message, label, action, durationMs] = vi.mocked(showActionToast).mock.calls[0];
    expect([message, label, durationMs]).toEqual(["This file changed on disk.", "Reload", CONFIG.edit.diskChangedToastMs]);
    expect(reload).not.toHaveBeenCalled();
    action();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("AT-DCN-10 should look at no file for a pasted document", async () => {
    access = fakeFileAccess();
    app = await setupApp({ fileAccess: access });
    app.elements.editor.value = "# Pasted\n";
    await app.ui.renderWithTheme("light");
    await settle();
    const openFile = vi.spyOn(access, "openFile");
    await app.diskCheck.checkFile();
    expect(openFile).not.toHaveBeenCalled();
  });

  it("AT-DCN-08 (INV-112 (6)) should do nothing at [Reload] while a save goes on, nor when the document is no longer the one the toast was about (saved since)", async () => {
    const { handle } = await withDocument({ ask: vi.fn().mockResolvedValue(true) });
    const reload = vi.spyOn(app.ui, "reloadDocument").mockResolvedValue(undefined);
    writeByOtherApp(handle, "# Other app\n");
    await app.diskCheck.checkFile();
    const [, , action] = vi.mocked(showActionToast).mock.calls[0];
    const permission = deferred<"granted">();
    access.startPermissionRequest = () => permission.promise;
    editHello();
    const saving = app.ui.requestSave();
    action();
    expect(reload).not.toHaveBeenCalled();
    permission.resolve("granted");
    await saving; // Why: a save gives new baseline bytes, so the toast is about an older version
    action();
    expect(reload).not.toHaveBeenCalled();
  });

  it("AT-DCN-09 (INV-112 (1)) should look at the document in view: the Markdown document, then the code document, and none for a code document without a place", async () => {
    const { handle: markdownHandle } = await withDocument();
    const openFile = vi.spyOn(access, "openFile");
    await app.diskCheck.checkFile();
    expect(openFile.mock.calls).toEqual([[markdownHandle]]);

    const codeHandle = fakeFileHandle({ name: "a.py", content: ["x = 1\n"], lastModified: 1000, calls: access.calls });
    document.dispatchEvent(dropEvent(new File(["x = 1\n"], "a.py", { lastModified: 1000 }), codeHandle));
    await settle();
    openFile.mockClear();
    await app.diskCheck.checkFile();
    expect(openFile.mock.calls).toEqual([[codeHandle]]);
    expect(showActionToast).not.toHaveBeenCalled(); // Why: The bytes of the code document's own file are its base.
    writeByOtherApp(codeHandle, "x = 2\n");
    await app.diskCheck.checkFile();
    expect(showActionToast).toHaveBeenCalledTimes(1);

    document.dispatchEvent(dropEvent(new File(["y = 2\n"], "b.py", { lastModified: 1000 }), null));
    await settle();
    expect(app.codeEdit.currentCodeDocument.fileName()).toBe("b.py");
    openFile.mockClear();
    await app.diskCheck.checkFile();
    expect(openFile).not.toHaveBeenCalled();
  });
});
