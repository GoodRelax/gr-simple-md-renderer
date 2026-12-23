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
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { keydown } from "./helpers/editDom.ts";
import type { TestApp } from "./helpers/appStack.ts";

// Spec: INV-77 (4) (5), 5.11.
// Why: The Index's key, Esc order and availability are tested as UIController wires them (owner rulings T4, T7, T8, 2026-10-25).

let app: TestApp;

async function withFile(name: string, text: string) {
  document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 }), null));
  await settle();
}

beforeEach(async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  app = await setupApp({ withIndex: true });
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AT-IDX-10 (INV-77 (4)(5), 5.11) UIController and the Index", () => {
  it("(a) INV-77 (5), INV-91: should turn the Index off in the initial state and in a code view without an outline (no code document parts here), and on in the Markdown view", async () => {
    expect(app.indexBtn.disabled).toBe(true);
    keydown(document.body, "i");
    expect(app.index.isShown()).toBe(false);

    await withFile("doc.md", "# Title\n\n## Part\n");
    expect(app.indexBtn.disabled).toBe(false);
    keydown(document.body, "i");
    expect(app.index.isShown()).toBe(true);
    expect([...app.indexPanel.querySelectorAll(".index-entry")].map((e) => e.textContent)).toEqual(["Title", "Part"]);

    await withFile("code.py", "print(1)\n");
    expect(app.indexBtn.disabled).toBe(true);
    expect(app.index.isShown()).toBe(false);
  });

  it("(a) INV-77 (5), INV-91: should turn the Index on in a code view of a language with an outline (.py) and off for one without (.txt), with the code document (as main.ts composes it)", async () => {
    app.teardown();
    const dialog = { askOpen: vi.fn(async () => null), askSaveEncoding: vi.fn(async () => null) };
    app = await setupApp({ withIndex: true, codeDialog: dialog, codeEditor: true });

    await withFile("code.py", "class A:\n    def f(self):\n        pass\n");
    expect(app.indexBtn.disabled).toBe(false);
    keydown(document.body, "i");
    expect(app.index.isShown()).toBe(true);
    expect([...app.indexPanel.querySelectorAll(".index-entry")].map((e) => e.textContent)).toEqual(["class A", "def f()"]);

    await withFile("notes.txt", "plain text\n");
    expect(app.indexBtn.disabled).toBe(true);
    expect(app.index.isShown()).toBe(false);
    expect(dialog.askOpen).not.toHaveBeenCalled(); // Why: The file is UTF-8 with one line ending, so no open dialog comes.
  });

  it("(b) INV-77 (5), INV-14, INV-52: should toggle on i and do nothing with a modifier, in an input and while an insert is pending", async () => {
    await withFile("doc.md", "# Title\n");
    keydown(document.body, "i");
    keydown(document.body, "i");
    expect(app.index.isShown()).toBe(false);
    keydown(document.body, "i", { ctrlKey: true });
    expect(app.index.isShown()).toBe(false);
    keydown(app.elements.editor, "i");
    expect(app.index.isShown()).toBe(false);
    vi.spyOn(app.ui.blockEdit, "takeOneKey").mockReturnValue(true);
    keydown(document.body, "i");
    expect(app.index.isShown()).toBe(false);
  });

  it("(c) INV-77 (4), 5.11: should close the palette first and the Index last on Esc (owner ruling T7)", async () => {
    await withFile("doc.md", "# Title\n");
    keydown(document.body, "i");
    keydown(document.body, "e");
    expect(app.ui.palette.isShown()).toBe(true);
    keydown(document.body, "Escape");
    expect(app.ui.palette.isShown()).toBe(false);
    expect(app.index.isShown()).toBe(true);
    keydown(document.body, "Escape", { repeat: true });
    expect(app.index.isShown()).toBe(true);
    keydown(document.body, "Escape");
    expect(app.index.isShown()).toBe(false);
  });

  it("(d) INV-77 (5): should hide the Index and turn it off on Clear", async () => {
    await withFile("doc.md", "# Title\n");
    keydown(document.body, "i");
    app.ui.opening.clearDocument();
    await settle();
    expect(app.index.isShown()).toBe(false);
    expect(app.indexBtn.disabled).toBe(true);
  });
});
