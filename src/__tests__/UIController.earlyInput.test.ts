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

import { setupApp, settle } from "./helpers/appStack.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { ReloadTarget } from "../js/classes/DocumentLifecycle.ts";

// Spec: INV-81.
// Why: boot.ts keeps the last drop or paste made before the core ran, and main.ts hands it over to UIController as if it came now.

let app: TestApp;

beforeEach(async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  app = await setupApp();
});

afterEach(() => {
  app?.teardown();
  vi.restoreAllMocks();
});

describe("UIController.receiveEarlyInput (INV-81 (4))", () => {
  it("AT-FAST-40 should open a .md file dropped early as a dropped file, with the handle asked for in the drop", async () => {
    const handle = { name: "early.md" } as FileSystemFileHandle;
    const file = new File(["# Early\n\nText.\n"], "early.md", { lastModified: 0 });
    await app.ui.receiveEarlyInput({ kind: "drop", file, handlePromise: Promise.resolve(handle) });
    await settle();
    expect((app.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("Early");
    expect(app.documents.fileName()).toBe("early.md");
    expect((app.documents.reloadTarget() as ReloadTarget).location.fileHandle).toBe(handle);
  });

  it("AT-FAST-41 should start a document from text pasted early when the view is still initial and the editor empty", async () => {
    await app.ui.receiveEarlyInput({ kind: "paste", text: "# Pasted\n" });
    await settle();
    expect((app.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("Pasted");
  });

  it.each([["typed", "typed\n# Pasted\n"], ["typed\n", "typed\n# Pasted\n"]])("AT-FAST-42 (INV-81 (4-c)) should put an early paste on a line of its own behind the text %j that was typed by then, and open both together", async (typed, both) => {
    app.elements.editor.value = typed;
    await app.ui.receiveEarlyInput({ kind: "paste", text: "# Pasted\r\n" });
    await settle();
    expect([app.elements.editor.value, app.documents.hasSession()]).toEqual([both, false]);
    expect(app.ui.topEditor.isChangedSinceRender()).toBe(true); // Why: The page heard of the text as of one that the user typed.
    app.elements.renderLightBtn.click();
    await settle();
    expect(app.orchestrator.getBody()).toBe(both);
  });

  it.each(["the page", "a button"])("AT-FAST-75 (INV-81 (4-d)) should have the browser add an early paste to #editor while %s has the focus, and give the focus and the caret back", async (place) => {
    const { editor, renderLightBtn } = app.elements;
    editor.value = "typed";
    editor.setSelectionRange(2, 3);
    if (place === "a button") renderLightBtn.focus();
    const focused = document.activeElement;
    // Why: jsdom has no execCommand; the browser's writes at the caret of the focused field.
    const insertText = vi.fn((_command: string, _showsUi: boolean, text: string) => {
      const field = document.activeElement as HTMLTextAreaElement;
      field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
      field.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    });
    Object.assign(document, { execCommand: insertText });
    try {
      await app.ui.receiveEarlyInput({ kind: "paste", text: "# Pasted" });
      await settle();
    } finally {
      Reflect.deleteProperty(document, "execCommand");
    }
    expect(insertText).toHaveBeenCalledTimes(1);
    expect(editor.value).toBe("typed\n# Pasted");
    expect([editor.selectionStart, editor.selectionEnd]).toEqual([2, 3]);
    expect(document.activeElement).toBe(focused);
  });
});
