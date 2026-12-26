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

import { showToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";

// Spec: INV-74, AT-RNG-31, AT-RNG-38.

const DOC = "# Title\n\nHello world.\n\nSecond para.\n\nLast para.\n";
const AFTER = "# Title\n\nLast para.\n";

let app: TestApp;
let copied: string | null; // Why: This holds what the copy event was given, or null when it was not fired.

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.mocked(showToast).mockClear();
  copied = null;
  // Why: execCommand("copy") fires a cancelable copy event with clipboardData.
  document.execCommand = vi.fn((command) => {
    if (command !== "copy") return false;
    const data: Record<string, string> = {};
    const e = new Event("copy", { bubbles: true, cancelable: true }) as Event & { clipboardData: object };
    e.clipboardData = { setData: (type: string, value: string) => (data[type] = value) };
    document.dispatchEvent(e);
    copied = e.defaultPrevented ? data["text/plain"] : null;
    return true;
  });
});

afterEach(() => {
  (window.getSelection() as Selection).removeAllRanges();
  app?.teardown();
  app = null as unknown as TestApp;
  delete (document as Partial<Document>).execCommand;
  document.querySelectorAll(".grsmd-block-range-bar").forEach((el) => el.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function withDocument({ isApple = false, editMode = true, clipboard }: { isApple?: boolean; editMode?: boolean; clipboard?: Partial<Clipboard> } = {}) {
  app = await setupApp({ fileAccess: fakeFileAccess(), isApple, clipboard });
  const access = fakeFileAccess();
  const handle = fakeFileHandle({ name: "doc.md", content: [DOC], calls: access.calls });
  document.dispatchEvent(dropEvent(new File([DOC], "doc.md", { lastModified: 1000 }), handle));
  await settle();
  if (editMode) keydown(document.body, "e");
  return app;
}

const el = (text: string) => app.block((b) => b.raw.startsWith(text)).el;
/** Summary: The function shall select from the start of one block's text to some of another's. */
function selectBlocks(from: string, to: string) {
  const r = document.createRange();
  r.setStart((el(from).querySelector("h1, p") as Element).firstChild as ChildNode, 0);
  r.setEnd((el(to).querySelector("h1, p") as Element).firstChild as ChildNode, 2);
  (window.getSelection() as Selection).removeAllRanges();
  (window.getSelection() as Selection).addRange(r);
}
const ctrl = (key: string, init = {}) => keydown(document.body, key, { ctrlKey: true, code: `Key${key.toUpperCase()}`, ...init });
const body = () => app.drawing.body.getBody();

describe("AT-RNG Delete / Backspace (INV-74 (3), owner ruling D8)", () => {
  it.each(["Delete", "Backspace"])("AT-RNG-31 should delete the blocks of a block range in one unit on %s, with the unsaved mark following", async (key) => {
    await withDocument();
    selectBlocks("Hello", "Second");
    const e = keydown(document.body, key);
    expect(e.defaultPrevented).toBe(true);
    expect(body()).toBe(AFTER);
    expect(document.title.startsWith(CONFIG.edit.titleUnsavedPrefix)).toBe(true);
    expect(showToast).not.toHaveBeenCalled(); // Spec: INV-74 (3).
    expect(window.confirm).not.toHaveBeenCalled();
    await settle();
    keydown(document.body, "z", { ctrlKey: true, code: "KeyZ" });
    expect(body()).toBe(DOC);
  });

  it("AT-RNG-32 should leave Delete to the browser without a range, or outside edit mode", async () => {
    await withDocument();
    expect(keydown(document.body, "Delete").defaultPrevented).toBe(false);
    keydown(document.body, "e"); // Why: A selection stands for blocks in edit mode only (D9).
    selectBlocks("Hello", "Second");
    expect(keydown(document.body, "Delete").defaultPrevented).toBe(false);
    expect(body()).toBe(DOC);
  });

  it("AT-RNG-33 should not take Delete with a modifier, in a text entry or during IME composition, and act once on a held key", async () => {
    await withDocument();
    selectBlocks("Hello", "Second");
    expect(keydown(document.body, "Delete", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(keydown(document.body, "Delete", { isComposing: true }).defaultPrevented).toBe(false);
    expect(keydown(app.elements.editor, "Delete").defaultPrevented).toBe(false);
    expect(body()).toBe(DOC);
    const held = keydown(document.body, "Delete", { repeat: true });
    expect(held.defaultPrevented).toBe(true);
    expect(body()).toBe(DOC);
  });
});

describe("AT-RNG the primary modifier + C / X (INV-74 (4), owner rulings D3, D7, U3)", () => {
  it("AT-RNG-34 should copy the blocks' source whole on Ctrl+C with a range, change nothing and show a check on the bar's Copy", async () => {
    await withDocument();
    selectBlocks("Hello", "Second");
    const e = ctrl("c");
    expect(e.defaultPrevented).toBe(true);
    expect(copied).toBe("Hello world.\n\nSecond para.");
    expect(body()).toBe(DOC);
    expect(app.drawing.body.canUndo()).toBe(false);
    expect(document.querySelector(".grsmd-block-range-bar button.is-copied")).not.toBeNull();
    expect((window.getSelection() as Selection).isCollapsed).toBe(false);
  });

  it("AT-RNG-35 should copy and then delete in one unit on Cmd+X on Apple platforms, and leave Ctrl+X to the browser there", async () => {
    await withDocument({ isApple: true });
    selectBlocks("Hello", "Second");
    expect(ctrl("x").defaultPrevented).toBe(false); // Why: Ctrl is not the primary modifier on Apple platforms.
    keydown(document.body, "x", { metaKey: true, code: "KeyX" });
    expect(copied).toBe("Hello world.\n\nSecond para.");
    expect(body()).toBe(AFTER);
    expect(document.querySelector(".grsmd-block-range-bar button.is-copied")).toBeNull();
    await settle();
    keydown(document.body, "z", { metaKey: true, code: "KeyZ" });
    expect(body()).toBe(DOC);
  });

  it("AT-RNG-36 should leave Ctrl+C / Ctrl+X to the browser without a range (or outside edit mode)", async () => {
    await withDocument({ editMode: false });
    selectBlocks("Hello", "Second");
    expect(ctrl("c").defaultPrevented).toBe(false);
    expect(ctrl("x").defaultPrevented).toBe(false);
    keydown(document.body, "e");
    (window.getSelection() as Selection).removeAllRanges();
    expect(ctrl("c").defaultPrevented).toBe(false);
    expect(ctrl("x").defaultPrevented).toBe(false);
    expect(body()).toBe(DOC);
    expect(document.execCommand).not.toHaveBeenCalled();
  });

  it("AT-RNG-37 should copy by the clipboard's writeText (no read) when the copy event is refused, with the check once written and a toast on failure", async () => {
    const clipboard = { writeText: vi.fn().mockResolvedValue(undefined), readText: vi.fn() };
    await withDocument({ clipboard });
    document.execCommand = vi.fn(() => false);
    selectBlocks("Hello", "Hello");
    ctrl("c");
    expect(clipboard.writeText).toHaveBeenCalledWith("Hello world.");
    expect(clipboard.readText).not.toHaveBeenCalled();
    await settle();
    expect(document.querySelector(".grsmd-block-range-bar button.is-copied")).not.toBeNull();
    expect(showToast).not.toHaveBeenCalled();
    clipboard.writeText.mockRejectedValue(new Error("denied"));
    ctrl("c");
    await settle();
    expect(vi.mocked(showToast).mock.calls.map((c: unknown[]) => c[0])).toEqual([CONFIG.messages.blockRange.copyFailed]);
  });

  it("AT-RNG-44 should delete nothing, not write later and say so in one toast (no success) on a cut when the copy event is refused", async () => {
    const clipboard = { writeText: vi.fn().mockResolvedValue(undefined), readText: vi.fn() };
    await withDocument({ clipboard });
    document.execCommand = vi.fn(() => false);
    selectBlocks("Hello", "Second");
    ctrl("x");
    expect(body()).toBe(DOC);
    expect(clipboard.writeText).not.toHaveBeenCalled();
    expect(vi.mocked(showToast).mock.calls.map((c: unknown[]) => c[0])).toEqual([CONFIG.messages.blockRange.cutFailed]);
    document.execCommand = vi.fn((command) => {
      const e = new Event("copy", { bubbles: true, cancelable: true }) as Event & { clipboardData: object };
      e.clipboardData = { setData: () => {} };
      document.dispatchEvent(e);
      return command === "copy";
    });
    vi.mocked(showToast).mockClear();
    selectBlocks("Hello", "Second");
    ctrl("x");
    expect(body()).toBe(AFTER);
    expect(showToast).not.toHaveBeenCalled();
  });
});

describe("AT-RNG a copy the browser starts (INV-74 (4), owner ruling 2026-10-25)", () => {
  /** Why: The context menu, a phone's callout or a Mac's Edit menu fires a copy event of this kind. */
  function menuCopy() {
    const data: Record<string, string> = {};
    const e = new Event("copy", { bubbles: true, cancelable: true }) as Event & { clipboardData: object };
    e.clipboardData = { setData: (type: string, value: string) => (data[type] = value) };
    document.body.dispatchEvent(e);
    return { e, text: data["text/plain"] };
  }

  it("AT-RNG-48 should write the source and show the check on a menu's copy while blocks are selected, and change nothing", async () => {
    await withDocument();
    selectBlocks("Hello", "Second");
    const { e, text } = menuCopy();
    expect(e.defaultPrevented).toBe(true);
    expect(text).toBe("Hello world.\n\nSecond para.");
    expect(document.execCommand).not.toHaveBeenCalled(); // Why: The text is written into the event itself.
    expect(document.querySelector(".grsmd-block-range-bar button.is-copied")).not.toBeNull();
    expect(body()).toBe(DOC);
    expect(app.drawing.body.canUndo()).toBe(false);
  });

  it("AT-RNG-49 should leave a menu's copy to the browser without a range, outside edit mode, or with the focus in a text entry", async () => {
    await withDocument({ editMode: false });
    selectBlocks("Hello", "Second");
    expect(menuCopy().e.defaultPrevented).toBe(false);
    keydown(document.body, "e");
    (window.getSelection() as Selection).removeAllRanges();
    expect(menuCopy().e.defaultPrevented).toBe(false);
    selectBlocks("Hello", "Second");
    app.elements.editor.focus();
    expect(menuCopy().e.defaultPrevented).toBe(false);
  });
});

describe("AT-RNG-50 Shift+Delete / Shift+Backspace delete too (INV-74 (3), owner ruling 2026-10-25)", () => {
  it.each(["Delete", "Backspace"])("should delete on Shift+%s too", async (key) => {
    await withDocument();
    selectBlocks("Hello", "Second");
    expect(keydown(document.body, key, { shiftKey: true }).defaultPrevented).toBe(true);
    expect(body()).toBe(AFTER);
  });
});

describe("AT-RNG Esc (INV-74 (3), owner ruling D14)", () => {
  it("AT-RNG-38 should take the range away and keep edit mode on the first Esc, and hide the palette on the next one", async () => {
    await withDocument();
    selectBlocks("Hello", "Second");
    keydown(document.body, "Escape");
    expect((window.getSelection() as Selection).rangeCount).toBe(0);
    expect(app.ui.palette.isShown()).toBe(true);
    keydown(document.body, "Escape");
    expect(app.ui.palette.isShown()).toBe(false);
  });
});
