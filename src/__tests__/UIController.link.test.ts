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
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";

// Spec: INV-69, 5.15.5.
// Why: The clipboard is read only when the button is pressed (navigator.clipboard, a fake here), in the button's pointerup.
// Why: While it is read, the target (block or cell, selection, edit generation) must not change, else nothing changes and a toast tells (INV-69).

const M = CONFIG.messages.edit;
const TOAST_MS = CONFIG.codeView.toastDurationMs;
const DOC = "# Title\n\nSee the example here.\n\nA [link](https://old.example/) here.\n\n| A | B |\n|---|---|\n| one | two |\n";

let app: TestApp;
afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
beforeEach(() => vi.mocked(showToast).mockClear());

/** Summary: The function shall give a clipboard whose read() waits until release() (or answers at once). */
function fakeClipboard(plain: string, html: string | null = null, { wait = false, refuse = false } = {}) {
  let release: (() => void) | undefined;
  const gate = wait ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
  const types: Record<string, string> = { "text/plain": plain, ...(html === null ? {} : { "text/html": html }) };
  const clipboard = {
    read: vi.fn(async () => {
      await gate;
      if (refuse) throw Object.assign(new Error("denied"), { name: "NotAllowedError" });
      return [{ types: Object.keys(types), getType: async (t: string) => ({ text: async () => types[t] }) }];
    }),
    readText: vi.fn(),
    release: () => release?.(),
  };
  return clipboard;
}

async function withDocument(clipboard: object | null) {
  const access = fakeFileAccess();
  app = await setupApp({ fileAccess: access, clipboard });
  const handle = fakeFileHandle({ name: "doc.md", content: [DOC], calls: access.calls });
  document.dispatchEvent(dropEvent(new File([DOC], "doc.md", { lastModified: 1000 }), handle));
  await settle();
  keydown(document.body, "e");
  return app;
}

const btn = (id: string) => app.paletteRoot().querySelector(`#${id}`) as HTMLElement;
const off = (el: Element) => el.getAttribute("aria-disabled") === "true";
const popoverButton = (label: string) => document.body.querySelector(`:scope > div.edit-palette-popover button[aria-label="${label}"]`) as HTMLElement;
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function press(el: Element) {
  pointer(el, "pointerdown", { x: 0, y: 0 });
  pointer(el, "pointerup", { x: 0, y: 0 });
}

async function openAndSelect(start: string, part: string) {
  tap(app.block((b) => b.raw.startsWith(start)).el.firstElementChild as HTMLElement);
  const ta = app.blockEditor();
  const at = ta.value.indexOf(part);
  ta.setSelectionRange(at, at + part.length);
  document.dispatchEvent(new Event("selectionchange"));
  await nextFrame();
  return ta;
}

function pressPasteLink() {
  press(btn("paletteFormat"));
  press(popoverButton("Paste copied link"));
}

describe("AT-UI-48 Paste link / Remove link button states (5.15.5, INV-51)", () => {
  /** Summary: The function shall open the Format popover (the link buttons' states are worked out when it opens). */
  const openFormat = () => press(btn("paletteFormat"));

  it("should turn both off when not editing, Paste on and Remove off with a caret in text, and Remove on on a link", async () => {
    await withDocument(fakeClipboard("https://example.com/"));
    expect(off(popoverButton("Paste copied link"))).toBe(true);
    expect(off(popoverButton("Remove link"))).toBe(true);
    const ta = await openAndSelect("See", "");
    openFormat();
    expect(off(popoverButton("Paste copied link"))).toBe(false);
    expect(off(popoverButton("Remove link"))).toBe(true);
    pointer(document.body, "pointerdown");
    await openAndSelect("A [link]", "link");
    expect(app.ui.palette.openPopoverKey()).toBe("format");
    expect(off(popoverButton("Remove link"))).toBe(false);
    expect(ta).not.toBe(app.blockEditor());
  });

  it("should turn Paste off with a caret before a heading's # (on the marks of the line) or in a link (owner ruling F-R1)", async () => {
    await withDocument(fakeClipboard("https://example.com/"));
    const ta = await openAndSelect("# Title", "");
    ta.setSelectionRange(0, 0);
    openFormat();
    expect(off(popoverButton("Paste copied link"))).toBe(true);
    ta.setSelectionRange(3, 3);
    document.dispatchEvent(new Event("selectionchange"));
    await nextFrame();
    expect(off(popoverButton("Paste copied link"))).toBe(false);
    pointer(document.body, "pointerdown");
    const tb = await openAndSelect("A [link]", "");
    tb.setSelectionRange(4, 4); // Why: The caret is in the link's text.
    document.dispatchEvent(new Event("selectionchange"));
    await nextFrame();
    expect(app.ui.palette.openPopoverKey()).toBe("format");
    expect(off(popoverButton("Paste copied link"))).toBe(true);
  });

  it("should not work the link states out with the popover closed (the inline range is not lexed per frame)", async () => {
    await withDocument(fakeClipboard("https://example.com/"));
    const ta = await openAndSelect("A [link]", "link");
    const canRemove = vi.spyOn(app.ui.blockEdit, "canRemoveLink");
    const canPaste = vi.spyOn(app.ui.blockEdit, "canPasteLink");
    ta.setSelectionRange(3, 4);
    document.dispatchEvent(new Event("selectionchange"));
    await nextFrame();
    expect(canRemove).not.toHaveBeenCalled();
    expect(canPaste).not.toHaveBeenCalled();
    openFormat();
    expect(canRemove).toHaveBeenCalled();
    expect(off(popoverButton("Remove link"))).toBe(false);
  });

  it("should turn Paste on and Remove off with no link in a cell", async () => {
    await withDocument(fakeClipboard("https://example.com/"));
    const td = (app.block((b) => b.type === "table").el.querySelector(":scope > table") as HTMLTableElement).rows[1].cells[0];
    tap(td);
    const range = document.createRange();
    range.setStart(td.firstChild as ChildNode, 1);
    range.collapse(true);
    (window.getSelection() as Selection).removeAllRanges();
    (window.getSelection() as Selection).addRange(range);
    openFormat();
    expect(off(popoverButton("Paste copied link"))).toBe(false);
    expect(off(popoverButton("Remove link"))).toBe(true);
  });
});

describe("AT-UI-49 Paste link reads the clipboard when pressed (INV-69)", () => {
  it("should start the read inside the press (user activation) and make the selection the link", async () => {
    const clipboard = fakeClipboard("https://example.com/");
    await withDocument(clipboard);
    const ta = await openAndSelect("See", "example");
    expect(clipboard.read).not.toHaveBeenCalled();
    pressPasteLink();
    expect(clipboard.read).toHaveBeenCalledTimes(1);
    await settle();
    expect(ta.value).toBe("See the [example](https://example.com/) here.");
    expect(showToast).not.toHaveBeenCalled();
  });

  it("should put a link in at the caret with the clipboard's link text, selected, with no selection", async () => {
    await withDocument(fakeClipboard("https://example.com/", '<a href="https://example.com/">Example site</a>'));
    const ta = await openAndSelect("See", "");
    ta.setSelectionRange(0, 0);
    pressPasteLink();
    await settle();
    expect(ta.value).toBe("[Example site](https://example.com/)See the example here.");
    expect(ta.value.slice(ta.selectionStart, ta.selectionEnd)).toBe("Example site");
  });

  it("should change nothing and show the noUrlInClipboard toast for no URL or a refused read", async () => {
    for (const clipboard of [fakeClipboard("just words"), fakeClipboard("https://example.com/", null, { refuse: true })]) {
      await withDocument(clipboard);
      const ta = await openAndSelect("See", "example");
      pressPasteLink();
      await settle();
      expect(ta.value).toBe("See the example here.");
      expect(showToast).toHaveBeenCalledWith(M.noUrlInClipboard, TOAST_MS);
      app.teardown();
      app = null as unknown as TestApp;
      vi.mocked(showToast).mockClear();
    }
  });

  it("should show the noUrlInClipboard toast with no navigator.clipboard", async () => {
    await withDocument(null);
    await openAndSelect("See", "example");
    pressPasteLink();
    await settle();
    expect(showToast).toHaveBeenCalledWith(M.noUrlInClipboard, TOAST_MS);
  });

  it("should take off the link at the caret on Remove link (a selection: AT-BEC-35)", async () => {
    await withDocument(fakeClipboard("x"));
    const ta = await openAndSelect("A [link]", "");
    ta.setSelectionRange(5, 5); // Why: The caret is in "link".
    press(btn("paletteFormat"));
    press(popoverButton("Remove link"));
    expect(ta.value).toBe("A link here.");
  });

  it("should change nothing and show the linkNotPastable toast for a URL that cannot be put there (owner ruling F-R2)", async () => {
    await withDocument(fakeClipboard("https://example.com/"));
    const ta = await openAndSelect("See", "example");
    vi.spyOn(app.ui.blockEdit, "pasteLink").mockReturnValue(false);
    pressPasteLink();
    await settle();
    expect(ta.value).toBe("See the example here.");
    expect(showToast).toHaveBeenCalledWith(M.linkNotPastable, TOAST_MS);
  });
});

describe("AT-UI-50 the wait for the clipboard (INV-69): a changed target changes nothing", () => {
  /** Summary: The function shall press Paste link with a waiting clipboard, change something and then let the read end. */
  async function race(change: (target: HTMLTextAreaElement) => unknown) {
    const clipboard = fakeClipboard("https://example.com/", null, { wait: true });
    await withDocument(clipboard);
    const ta = await openAndSelect("See", "example");
    pressPasteLink();
    await change(ta);
    clipboard.release();
    await settle();
    return ta;
  }

  it.each([
    ["the editor closed (outside press)", () => pointer(document.body, "pointerdown")],
    ["Esc", (ta: HTMLTextAreaElement) => keydown(ta, "Escape")],
    ["the selection changed", (ta: HTMLTextAreaElement) => ta.setSelectionRange(0, 3)],
    ["the text changed", (ta: HTMLTextAreaElement) => {
      ta.value = "See the example here!";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    }],
    ["another block opened", () => tap(app.block((b) => b.raw.startsWith("A [link]")).el.firstElementChild as HTMLElement)],
    ["Ctrl+S (the editor commits)", () => keydown(document.body, "s", { ctrlKey: true })],
  ])("should link nothing and show the linkTargetChanged toast when %s", async (_name, change) => {
    const ta = await race(change);
    expect(app.drawing.body.getBody()).not.toContain("[example](");
    expect(ta.value).not.toContain("[example](");
    expect(app.blockEditor()?.value ?? "").not.toContain("[example](");
    expect(showToast).toHaveBeenCalledWith(M.linkTargetChanged, TOAST_MS);
  });

  it("should let the link go on when the target is the same when the read ends", async () => {
    const ta = await race(async () => {
      await nextFrame();
    });
    expect(ta.value).toBe("See the [example](https://example.com/) here.");
    expect(showToast).not.toHaveBeenCalled();
  });

  describe("a cell", () => {
    const table = () => app.block((b) => b.type === "table").el.querySelector(":scope > table") as HTMLTableElement;
    /** Summary: The function shall open cell (1, 0), select "one", press Paste link, change something and let the read end. */
    async function raceInCell(change: (cell: HTMLTableCellElement) => unknown) {
      const clipboard = fakeClipboard("https://example.com/", null, { wait: true });
      await withDocument(clipboard);
      const td = table().rows[1].cells[0];
      tap(td);
      const range = document.createRange();
      range.setStart(td.firstChild as ChildNode, 0);
      range.setEnd(td.firstChild as ChildNode, 3);
      (window.getSelection() as Selection).removeAllRanges();
      (window.getSelection() as Selection).addRange(range);
      pressPasteLink();
      await change(td);
      clipboard.release();
      await settle();
    }

    it.each([
      ["another cell opened (Tab)", (td: HTMLTableCellElement) => keydown(td, "Tab")],
      ["an outside press", () => pointer(document.body, "pointerdown")],
      ["Esc", (td: HTMLTableCellElement) => keydown(td, "Escape")],
      ["the selection changed", (td: HTMLTableCellElement) => {
        const range = document.createRange();
        range.setStart(td.firstChild as ChildNode, 0);
        range.setEnd(td.firstChild as ChildNode, 1);
        (window.getSelection() as Selection).removeAllRanges();
        (window.getSelection() as Selection).addRange(range);
      }],
      ["the text changed", (td: HTMLTableCellElement) => {
        (td.firstChild as Text).data = "one!";
        td.dispatchEvent(new Event("input", { bubbles: true }));
      }],
    ])("should link nothing and show the linkTargetChanged toast when %s", async (_name, change) => {
      await raceInCell(change as unknown as () => Promise<void>);
      expect(table().querySelector("a")).toBeNull();
      expect(app.drawing.body.getBody()).not.toContain("](https://example.com/)");
      expect(showToast).toHaveBeenCalledWith(M.linkTargetChanged, TOAST_MS);
    });

    it("should make the cell's text the link when the target is the same when the read ends", async () => {
      await raceInCell(async () => {
        await nextFrame();
      });
      expect(table().rows[1].cells[0].querySelector("a")?.textContent).toBe("one");
      expect(showToast).not.toHaveBeenCalled();
    });
  });
});

describe("AT-UI-64 one read of the clipboard at a time (review FX-1)", () => {
  it("should turn Paste link off and read nothing on a second press while a read waits, and put the link in once with no toast", async () => {
    const clipboard = fakeClipboard("https://u.example/", null, { wait: true });
    await withDocument(clipboard);
    const ta = await openAndSelect("See", "example");
    pressPasteLink();
    expect(clipboard.read).toHaveBeenCalledTimes(1);
    expect(document.getElementById("paletteFormatMenu")?.hidden).toBe(false);
    expect(off(popoverButton("Paste copied link"))).toBe(true);
    app.ui.paletteCommands.runCommand("linkPaste"); // Why: This stands for a press that gets through anyway.
    expect(clipboard.read).toHaveBeenCalledTimes(1);
    clipboard.release();
    await settle();
    expect(ta.value).toBe("See the [example](https://u.example/) here.");
    expect(showToast).not.toHaveBeenCalled();
    await nextFrame();
    expect(off(popoverButton("Paste copied link"))).toBe(false);
  });
});
