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
import type { FakeFileAccess } from "./helpers/fakeFs.ts";
import type { MockInstance } from "vitest";
import type { DiskTarget } from "../js/classes/DocumentLifecycle.ts";

// Spec: INV-111, INV-112.

const M = CONFIG.messages.edit;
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

describe("UIController and the check on the return to the tab (INV-112)", () => {
  it("AT-DCN-07 should take the Markdown document with its handle and baseline bytes as the target, none while saving, and show the notice as a toast with [Reload] that reloads", async () => {
    const { handle } = await withDocument({ ask: vi.fn().mockResolvedValue(true) });
    const target = app.ui.saving.diskTarget() as DiskTarget;
    expect(target.fileHandle).toBe(handle);
    expect(new TextDecoder().decode(target.baselineBytes)).toBe(DOC);

    // Why: a save waits for its permission here, so the document is saving.
    const permission = deferred<string>();
    access.startPermissionRequest = () => permission.promise;
    editHello();
    const saving = app.ui.requestSave();
    expect(app.ui.saving.diskTarget()).toBeNull();
    permission.resolve("granted");
    await saving;
    expect((app.ui.saving.diskTarget() as DiskTarget).baselineBytes).not.toBe(target.baselineBytes); // Why: The bytes written are the new baseline (INV-111 (6)).

    const reload = vi.spyOn(app.ui, "handleReload").mockResolvedValue(undefined);
    app.ui.saving.notifyDiskChanged(app.ui.saving.diskTarget() as DiskTarget);
    expect(showActionToast).toHaveBeenCalledTimes(1);
    const [message, label, action, durationMs] = vi.mocked(showActionToast).mock.calls[0];
    expect([message, label, durationMs]).toEqual(["This file changed on disk.", "Reload", CONFIG.edit.diskChangedToastMs]);
    expect(reload).not.toHaveBeenCalled();
    action();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("AT-DCN-10 should give a pasted document no target", async () => {
    access = fakeFileAccess();
    app = await setupApp({ fileAccess: access });
    app.elements.editor.value = "# Pasted\n";
    await app.ui.handleRender("light");
    await settle();
    expect(app.ui.saving.diskTarget()).toBeNull();
    expect(M.diskChanged).toBe("This file changed on disk.");
  });

  it("AT-DCN-08 (INV-112 (6)) should do nothing at [Reload] when the document is no longer the one the toast was about (saved since)", async () => {
    await withDocument({ ask: vi.fn().mockResolvedValue(true) });
    const reload = vi.spyOn(app.ui, "handleReload").mockResolvedValue(undefined);
    app.ui.saving.notifyDiskChanged(app.ui.saving.diskTarget() as DiskTarget);
    const [, , action] = vi.mocked(showActionToast).mock.calls[0];
    editHello();
    await app.ui.requestSave(); // Why: a save gives new baseline bytes, so the toast is about an older version
    action();
    expect(reload).not.toHaveBeenCalled();
  });

  it("AT-DCN-09 (INV-112 (1)) should take the document in view as the target: the Markdown document, then the code document, and none for a code document without a place", async () => {
    const { handle: markdownHandle } = await withDocument();
    expect(app.ui.saving.diskTarget()?.fileHandle).toBe(markdownHandle);

    const codeHandle = fakeFileHandle({ name: "a.py", content: ["x = 1\n"], lastModified: 1000, calls: access.calls });
    document.dispatchEvent(dropEvent(new File(["x = 1\n"], "a.py", { lastModified: 1000 }), codeHandle));
    await settle();
    const target = app.ui.saving.diskTarget() as DiskTarget;
    expect(target.fileHandle).toBe(codeHandle);
    expect(new TextDecoder().decode(target.baselineBytes)).toBe("x = 1\n");

    document.dispatchEvent(dropEvent(new File(["y = 2\n"], "b.py", { lastModified: 1000 }), null));
    await settle();
    expect(app.ui.codeEdit?.fileName()).toBe("b.py");
    expect(app.ui.saving.diskTarget()).toBeNull();
  });
});
