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

import { showToast, waitForDOMStability } from "../js/utils.ts";
import ModalController from "../js/classes/ModalController.ts";
import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess } from "./helpers/fakeFs.ts";

// Why: These cases cross the UI units (A palette x B keys x D formats x E cells x G theme) on the whole app with the real renderer (review T-3 and K-1 to K-4).

const M = CONFIG.messages.edit;
const TOAST_MS = CONFIG.codeView.toastDurationMs;
const DOC = "# Title\n\nHello word here.\n\n| A | B |\n|---|---|\n| x | y |\n| p | q |\n\nAfter.\n";

let app: TestApp;
let access: FakeFileAccess;

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.mocked(showToast).mockClear();
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function withDocument(doc = DOC, options: { withSearch?: boolean } = {}) {
  access = fakeFileAccess();
  app = await setupApp({ fileAccess: access, ...options });
  const handle = fakeFileHandle({ name: "doc.md", content: [doc], calls: access.calls });
  document.dispatchEvent(dropEvent(new File([doc], "doc.md", { lastModified: 1000 }), handle));
  await settle();
  keydown(document.body, "e");
  return app;
}

const tablePalette = () => document.getElementById("paletteTableMenu") as HTMLElement;
const btn = (id: string) => (app.paletteRoot().querySelector(`#${id}`) ?? tablePalette().querySelector(`#${id}`)) as Element;
const popoverButton = (label: string) =>
  document.body.querySelector(`:scope > div.edit-palette-popover button[aria-label="${label}"]`) as HTMLElement;
const tableEl = () => app.block((b) => b.type === "table").el.querySelector(":scope > table") as HTMLTableElement;
const cellEl = (r: number, c: number) => tableEl().rows[r].cells[c];
const tableRaw = () => app.block((b) => b.type === "table").block.raw;
const openCellEl = () => app.preview.querySelector(".grsmd-cell-editing") as HTMLElement;

/** Summary: The function shall press and release (jsdom layout: every rect is at 0,0). */
function press(el: Element) {
  pointer(el, "pointerdown", { x: 0, y: 0 });
  pointer(el, "pointerup", { x: 0, y: 0 });
}

/** Summary: The function shall open the Table Palette before pressing Insert table. */
function insertTable() {
  if (tablePalette().hidden) press(btn("paletteTable"));
  press(btn("paletteInsertTable"));
}

/** Summary: The function shall select all the text of the open cell, as the user does. */
function selectCellText() {
  const range = document.createRange();
  range.selectNodeContents(openCellEl());
  (window.getSelection() as Selection).removeAllRanges();
  (window.getSelection() as Selection).addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
}

const ctrl = (el: HTMLElement, key: string, init = {}) => keydown(el, key, { ctrlKey: true, ...init });

/** Summary: The function shall long press on the grip (fake timers on) to minimize or restore (INV-68). */
function longPressGrip() {
  const grip = app.paletteRoot().querySelector(".edit-palette-grip") as HTMLElement;
  pointer(grip, "pointerdown", { x: 0, y: 0 });
  vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs);
  pointer(grip, "pointerup", { x: 0, y: 0 });
}

/** Why: The marks layer is drawn in the frame after a block editor opens (INV-70). */
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** Summary: The function shall change the open cell's text (the user typed). */
function typeInCell(text: string) {
  const cell = openCellEl() as Element;
  cell.replaceChildren(document.createTextNode(text));
  cell.dispatchEvent(new Event("input", { bubbles: true }));
  return cell;
}

describe("AT-UI-51 K-1 a sub-palette stays open while editing moves between cells (5.15.1, 11-f)", () => {
  const cases = [
    ["Table", "paletteTable", "paletteTableMenu"],
    ["Format", "paletteFormat", "paletteFormatMenu"],
  ];
  for (const [name, opener, menuId] of cases) {
    it(`should keep it open for Tab and Ctrl+Enter from a changed cell, Insert row and Insert column, for ${name}`, async () => {
      await withDocument();
      tap(cellEl(1, 0));
      press(btn(opener));
      const menu = document.getElementById(menuId) as HTMLElement;
      expect(menu.hidden).toBe(false);
      typeInCell("x1");
      keydown(openCellEl(), "Tab");
      expect(tableRaw()).toContain("x1");
      expect(openCellEl()).toBe(cellEl(1, 1));
      expect(menu.hidden, "Tab").toBe(false);
      typeInCell("y1");
      keydown(openCellEl(), "Enter", { ctrlKey: true });
      expect(tableRaw()).toContain("y1");
      expect(openCellEl()).toBe(cellEl(2, 1));
      expect(menu.hidden, "Ctrl+Enter").toBe(false);
      if (tablePalette().hidden) press(btn("paletteTable"));
      press(btn("paletteRow"));
      expect(tableEl().rows.length).toBe(4);
      expect(tablePalette().hidden, "Insert row").toBe(false);
      press(btn("paletteColumn"));
      expect(tableEl().rows[0].cells.length).toBe(3);
      expect(tablePalette().hidden, "Insert column").toBe(false);
      expect(menu.hidden).toBe(opener === "paletteFormat");
    });
  }

  it("should leave the Table Palette open when Ctrl+Enter closes the last cell", async () => {
    await withDocument();
    tap(cellEl(2, 1));
    press(btn("paletteTable"));
    expect(tablePalette().hidden).toBe(false);
    typeInCell("q1");
    keydown(openCellEl(), "Enter", { ctrlKey: true });
    expect(app.ui.blockEdit.cellState()).toBeNull();
    expect(btn("paletteTable").getAttribute("aria-disabled")).toBe("false");
    expect(btn("paletteAlignLeft").getAttribute("aria-disabled")).toBe("true");
    expect(tablePalette().hidden).toBe(false);
  });
});

describe("AT-UI-52 K-2 a held Esc acts once (owner ruling Q-a, INV-14, 5.11)", () => {
  const repeatEsc = (el: Element) => keydown(el, "Escape", { repeat: true });

  it("should apply the cell on the first Esc in a cell (D1) and not hide the palette on the repeats", async () => {
    await withDocument();
    tap(cellEl(1, 0));
    const cell = typeInCell("changed");
    keydown(cell, "Escape");
    expect(app.ui.blockEdit.cellState() !== null).toBe(false);
    expect(tableRaw()).toContain("changed");
    repeatEsc(document.activeElement ?? document.body);
    repeatEsc(document.body);
    expect(app.ui.palette.isShown()).toBe(true);
  });

  it("should close the block editor on the first Esc and not hide the palette on the repeats", async () => {
    await withDocument();
    tap(app.block((b) => b.type === "paragraph").el.firstElementChild as HTMLElement);
    const ta = app.blockEditor();
    keydown(ta, "Escape");
    expect(app.blockEditor()).toBeNull();
    repeatEsc(document.body);
    expect(app.ui.palette.isShown()).toBe(true);
  });

  it("should close the editor on the first Esc and keep the sub-palette open through the repeats", async () => {
    await withDocument();
    tap(app.block((b) => b.type === "paragraph").el.firstElementChild as HTMLElement);
    const ta = app.blockEditor();
    press(btn("paletteFormat"));
    const menu = document.getElementById("paletteFormatMenu") as HTMLElement;
    keydown(ta, "Escape");
    expect(app.blockEditor()).toBeNull();
    repeatEsc(document.body);
    expect(menu.hidden).toBe(false);
    expect(app.ui.palette.isShown()).toBe(true);
  });

  it("should keep the cell open on a repeated Esc in a cell", async () => {
    await withDocument();
    tap(cellEl(1, 0));
    const cell = typeInCell("changed");
    repeatEsc(cell);
    expect(app.ui.blockEdit.cellState() !== null).toBe(true);
  });

  it("should hide the palette once on a held Esc in edit mode with nothing open, with no second effect from its repeats", async () => {
    await withDocument(DOC, { withSearch: true });
    const find = app.ui.documentFind as NonNullable<typeof app.ui.documentFind>;
    find.open();
    (document.activeElement as HTMLElement).blur(); // Why: The keys of the page are not taken while the focus is in the Find input.
    repeatEsc(document.body);
    expect(app.ui.palette.isShown()).toBe(true);
    keydown(document.body, "Escape");
    expect(app.ui.palette.isShown()).toBe(false);
    repeatEsc(document.body);
    repeatEsc(document.body);
    expect(app.ui.palette.isShown()).toBe(false);
    expect(find.isShown()).toBe(true);
  });
});

describe("AT-UI-53 T-3 (1) Ctrl+B in a WYSIWYG cell, then Ctrl+Z (INV-48, INV-59 (c))", () => {
  it("should apply the cell's change and undo it on Ctrl+Z right after Ctrl+B, and bring it back with Redo (INV-48 (1), D3)", async () => {
    await withDocument();
    tap(cellEl(1, 0));
    selectCellText();
    expect(ctrl(openCellEl(), "b").defaultPrevented).toBe(true);
    expect(openCellEl().querySelector("strong")?.textContent).toBe("x");
    expect(app.drawing.body.canUndo()).toBe(false);
    ctrl(openCellEl(), "z");
    expect(app.ui.blockEdit.cellState() !== null).toBe(false);
    expect(tableRaw()).not.toContain("**");
    await settle();
    expect(cellEl(1, 0).querySelector("strong")).toBe(null);
    expect(app.drawing.body.canUndo()).toBe(false);
    expect(app.drawing.body.canRedo()).toBe(true);
    ctrl(document.body, "y");
    expect(tableRaw()).toContain("**x**");
  });

  it("should go back to the table before the format with the unit Undo on Ctrl+B, Tab, Ctrl+Z", async () => {
    await withDocument();
    const before = app.drawing.body.getBody();
    tap(cellEl(1, 0));
    selectCellText();
    ctrl(openCellEl(), "b");
    keydown(openCellEl(), "Tab");
    expect(tableRaw()).toContain("**x**");
    expect(openCellEl()).toBe(cellEl(1, 1));
    ctrl(openCellEl(), "z");
    expect(app.drawing.body.getBody()).toBe(before);
    expect(app.ui.blockEdit.cellState() !== null).toBe(false);
  });
});

describe("AT-UI-54 T-3 (2) Esc with a sub-palette and a cell open (INV-64, INV-145)", () => {
  for (const [name, opener, menuId] of [
    ["Format", "paletteFormat", "paletteFormatMenu"],
    ["Table", "paletteTable", "paletteTableMenu"],
  ]) {
    it(`should apply the cell on Esc and keep the ${name} Palette open`, async () => {
      await withDocument();
      tap(cellEl(1, 0));
      typeInCell("changed");
      press(btn(opener));
      const menu = document.getElementById(menuId) as HTMLElement;
      expect(menu.hidden).toBe(false);
      const first = keydown(openCellEl(), "Escape");
      expect(first.defaultPrevented).toBe(true);
      expect(menu.hidden).toBe(false);
      expect(app.ui.blockEdit.cellState()).toBeNull();
      expect(tableRaw()).toContain("changed");
      keydown(document.body, "Escape");
      expect(menu.hidden).toBe(false);
      expect(app.ui.palette.isShown()).toBe(true);
    });
  }
});

describe("AT-UI-55 T-3 (3) Bold over hidden characters in a cell (INV-67, INV-70, ruling V1)", () => {
  it("should show the marks again after the cell is drawn again, keep the selection and keep the characters in the file", async () => {
    await withDocument("| A | B |\n|---|---|\n| a\u00a0b\u200bc | y |\n");
    tap(cellEl(1, 0));
    const marks = () => [...openCellEl().querySelectorAll("span.grsmd-invisible")].map((m) => m.textContent);
    expect(marks()).toEqual(["\u00a0", "\u200b"]);
    selectCellText();
    ctrl(openCellEl(), "b");
    expect(openCellEl().querySelector("strong")?.textContent).toBe("a\u00a0b\u200bc");
    expect(marks()).toEqual(["\u00a0", "\u200b"]);
    expect((window.getSelection() as Selection).toString()).toBe("a\u00a0b\u200bc");
    keydown(openCellEl(), "Tab");
    expect(tableRaw()).toContain("**a\u00a0b\u200bc**");
    expect(tableRaw()).not.toContain("&nbsp;");
    expect(cellEl(1, 0).querySelector("span.grsmd-invisible")).toBe(null); // Why: No marks show outside editing.
  });
});

describe("AT-UI-56 T-3 (4) a cell open while the palette is minimized (INV-68)", () => {
  it("should keep the cell open, work with Tab, Ctrl+B and Ctrl+Z and follow unsaved with the dot", async () => {
    await withDocument();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      tap(cellEl(1, 0));
      longPressGrip();
      expect(app.ui.palette.isMinimized()).toBe(true);
      expect(app.ui.blockEdit.cellState() !== null).toBe(true);
      const root = app.paletteRoot();
      expect(root.classList.contains("edit-palette-unsaved")).toBe(false);
      typeInCell("x1");
      expect(root.classList.contains("edit-palette-unsaved")).toBe(true);
      keydown(openCellEl(), "Tab");
      expect(tableRaw()).toContain("x1");
      expect(openCellEl()).toBe(cellEl(1, 1));
      selectCellText();
      ctrl(openCellEl(), "b");
      expect(openCellEl().querySelector("strong")?.textContent).toBe("y");
      ctrl(openCellEl(), "z"); // Why: The cell's change is applied and then undone.
      expect(app.ui.blockEdit.cellState() !== null).toBe(false);
      expect(tableRaw()).not.toContain("**y**");
      expect(tableRaw()).toContain("x1");
      ctrl(document.body, "z"); // Why: The unit before is the Tab's commit.
      expect(tableRaw()).not.toContain("x1");
      expect(root.classList.contains("edit-palette-unsaved")).toBe(false);
      expect(app.ui.palette.isMinimized()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("AT-UI-57 T-3 (5) minimized, hidden with e, then a double click on a cell outside edit mode (INV-57, INV-32)", () => {
  it("should show the palette not minimized and open the cell", async () => {
    await withDocument();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      longPressGrip();
      expect(app.ui.palette.isMinimized()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
    keydown(document.body, "e");
    expect(app.ui.palette.isShown()).toBe(false);
    const td = cellEl(2, 1);
    td.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.ui.palette.isMinimized()).toBe(false);
    expect(openCellEl()).toBe(cellEl(2, 1));
  });
});

describe("AT-UI-58 T-3 (6) a theme switch with a changed cell or block editor open (fullRenderRequested, INV-47)", () => {
  it("should commit a changed cell and then render in full, leaving no cell open", async () => {
    await withDocument("| A | B |\n|---|---|\n| x | y |\n");
    tap(cellEl(1, 0));
    selectCellText();
    press(btn("paletteFormat"));
    press(popoverButton("Text color: Red"));
    expect(openCellEl().querySelector("span[style]")).not.toBe(null);
    await app.ui.renderWithTheme("dark");
    await settle();
    expect(app.ui.blockEdit.isEditing()).toBe(false);
    expect(tableRaw()).toContain(`<span style="color: ${CONFIG.edit.textColors.red.light}">x</span>`);
    expect(app.preview.querySelector(".grsmd-cell-editing, [contenteditable]")).toBe(null);
    // Why: The source keeps the light value, and the dark one is CSS (theme e2e).
    expect((cellEl(1, 0).querySelector("span") as HTMLSpanElement).getAttribute("style")).toContain(CONFIG.edit.textColors.red.light);
  });

  it("should commit a changed block editor with its marks layer and leave no layer", async () => {
    await withDocument("Para\u00a0graph.\n");
    tap(app.block((b) => b.type === "paragraph").el.firstElementChild as HTMLElement);
    await frame();
    expect(app.preview.querySelector(".md-invisible-overlay")).not.toBe(null);
    const ta = app.blockEditor();
    ta.value = "Para\u00a0graph changed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    await app.ui.renderWithTheme("light");
    await settle();
    await frame();
    expect(app.drawing.body.getBody()).toContain("graph changed.");
    expect(app.preview.querySelector(".md-invisible-overlay")).toBe(null);
    expect(app.blockEditor()).toBe(null);
  });
});

describe("AT-UI-59 T-3 (7) Ctrl+S / Ctrl+Shift+S with a changed cell open (INV-58, INV-21)", () => {
  const cases: [name: string, init: { shiftKey?: boolean }, write: string][] = [
    ["Ctrl+S", {}, "writeFile:doc.md"],
    ["Ctrl+Shift+S", { shiftKey: true }, "writeFile:picked.md"],
  ];
  for (const [name, init, write] of cases) {
    it(`should save the body with the cell's change, end the table edit and leave nothing unsaved, on ${name}`, async () => {
      await withDocument();
      tap(cellEl(1, 0));
      typeInCell("saved");
      const e = ctrl(openCellEl(), init.shiftKey ? "S" : "s", init);
      expect(e.defaultPrevented).toBe(true);
      expect(app.ui.blockEdit.cellState() !== null).toBe(false);
      await settle();
      expect(access.calls).toContain(write);
      expect(access.writes[access.writes.length - 1].text).toContain("| saved |");
      expect(document.title.startsWith(CONFIG.edit.titleUnsavedPrefix)).toBe(false);
      expect(app.paletteRoot().classList.contains("edit-palette-unsaved")).toBe(false);
    });
  }
});

describe("AT-UI-60 T-3 (8) saving with the Table Palette open", () => {
  it("should close the Table Palette on the Save button and disable alignment when the cell closes", async () => {
    await withDocument();
    tap(cellEl(1, 0));
    press(btn("paletteTable"));
    expect(tablePalette().hidden).toBe(false);
    typeInCell("s1");
    press(btn("paletteSave"));
    await settle();
    expect(btn("paletteAlignLeft").getAttribute("aria-disabled")).toBe("true");
    expect(tablePalette().hidden).toBe(true);
  });
});

describe("AT-UI-62 a long press on [?] opens the MCBSMD prompt, and lifting the finger does not close it (release test N1)", () => {
  const touch = (type: string) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    app.elements.helpBtn.dispatchEvent(e);
    return e;
  };

  it("should take the touchend of a long press so that no click (or overlay tap) follows, and open the help on a short tap", async () => {
    app = await setupApp();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      vi.mocked(ModalController.show).mockClear();
      touch("touchstart");
      vi.advanceTimersByTime(CONFIG.ui.longPressDuration);
      expect(ModalController.show).toHaveBeenCalledWith(app.elements.promptModal, app.elements.helpBtn);
      expect(touch("touchend").defaultPrevented).toBe(true);
      expect(ModalController.show).toHaveBeenCalledTimes(1);
      vi.mocked(ModalController.show).mockClear();
      touch("touchstart");
      expect(touch("touchend").defaultPrevented).toBe(true);
      expect(ModalController.show).toHaveBeenCalledWith(app.elements.helpModal, app.elements.helpBtn);
      expect(ModalController.show).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("AT-UI-66 review L3 / L4 / L5", () => {
  it("should leave a popover open on a repeated Esc (a held Esc acts once) (L3)", async () => {
    await withDocument();
    tap(cellEl(1, 0));
    press(btn("paletteFormat"));
    const menu = document.getElementById("paletteFormatMenu") as HTMLElement;
    const e = keydown(openCellEl(), "Escape", { repeat: true });
    expect(e.defaultPrevented).toBe(true);
    expect(menu.hidden).toBe(false);
    expect(app.ui.blockEdit.cellState() !== null).toBe(true);
  });

  it("should still update the deferred button states when an action of the crossing throws (L4)", async () => {
    await withDocument();
    tap(cellEl(1, 0));
    expect(btn("paletteAlignLeft").getAttribute("aria-disabled")).toBe("false");
    vi.spyOn(app.ui.blockEdit._cells, "openCell").mockImplementation(() => {
      throw new Error("boom");
    });
    typeInCell("t1");
    expect(() => app.ui.blockEdit.dispatch("nextCellRequested")).toThrow("boom"); // Why: This is the Tab's crossing.
    expect(() => app.ui.turn.checkBetweenTransitions("after the error")).not.toThrow();
    // Why: The cell closed, and the states were not left as they were inside the crossing.
    expect(btn("paletteAlignLeft").getAttribute("aria-disabled")).toBe("true");
  });

  it.each([
    ["the e key", () => keydown(document.body, "e")],
    ["Esc (the editor and Format Palette closed first)", () => {
      expect(app.ui.palette.openPopoverKey()).toBe("format");
      press(btn("paletteFormat"));
      keydown(document.body, "Escape");
    }],
  ])("should keep Paste link off, after a clipboard read that never settles, only until edit mode ends by %s (L5)", async (_name, leave) => {
    const pending = { read: vi.fn(() => new Promise<ClipboardItems>(() => {})), readText: vi.fn(() => new Promise<string>(() => {})) };
    access = fakeFileAccess();
    app = await setupApp({ fileAccess: access, clipboard: pending });
    const handle = fakeFileHandle({ name: "doc.md", content: [DOC], calls: access.calls });
    document.dispatchEvent(dropEvent(new File([DOC], "doc.md", { lastModified: 1000 }), handle));
    await settle();
    keydown(document.body, "e");
    tap(app.block((b) => b.type === "paragraph").el.firstElementChild as HTMLElement);
    const ta = app.blockEditor();
    ta.setSelectionRange(0, 5);
    press(btn("paletteFormat"));
    press(popoverButton("Paste copied link"));
    expect(pending.read).toHaveBeenCalledTimes(1);
    expect(app.ui.blockClipboard.isReading).toBe(true);
    keydown(ta, "Escape");
    leave();
    expect(app.ui.palette.isShown()).toBe(false);
    expect(app.ui.blockClipboard.isReading).toBe(false);
  });

  it("should not end the wait of a newer read when a read given up settles late (one read at a time) (L5)", async () => {
    let releaseFirst = () => {};
    const first = new Promise<void>((resolve) => (releaseFirst = resolve));
    const reads = [first, new Promise(() => {})];
    const clipboard = { read: vi.fn(() => (reads.shift() as Promise<unknown>).then(() => [])), readText: vi.fn() };
    access = fakeFileAccess();
    app = await setupApp({ fileAccess: access, clipboard });
    const handle = fakeFileHandle({ name: "doc.md", content: [DOC], calls: access.calls });
    document.dispatchEvent(dropEvent(new File([DOC], "doc.md", { lastModified: 1000 }), handle));
    await settle();
    const pasteOnce = () => {
      keydown(document.body, "e");
      tap(app.block((b) => b.type === "paragraph").el.firstElementChild as HTMLElement);
      app.blockEditor().setSelectionRange(0, 5);
      press(btn("paletteFormat"));
      press(popoverButton("Paste copied link"));
    };
    pasteOnce();
    keydown(app.blockEditor(), "Escape");
    keydown(document.body, "e"); // Why: The first read is given up here.
    pasteOnce(); // Why: A second read waits.
    expect(clipboard.read).toHaveBeenCalledTimes(2);
    vi.mocked(showToast).mockClear();
    releaseFirst(); // Why: There is no URL in it, and given up, it shows nothing.
    await settle();
    expect(app.ui.blockClipboard.isReading).toBe(true);
    expect(showToast).not.toHaveBeenCalled();
  });
});

describe("AT-UI-67 a huge block: a format that cannot be applied is told (owner ruling Q-f, INV-71)", () => {
  const HUGE = `${"- one\n- two\n".repeat(Math.ceil((CONFIG.edit.invisibleMarkMaxChars + 10) / 12))}\nsmall\n`;

  it("should change nothing and show the formatNotApplicable toast for Bold over two list items (not one inline range), with Ctrl+B too", async () => {
    await withDocument(HUGE);
    tap(app.block((b) => b.type === "list").el.firstElementChild as HTMLElement);
    const ta = app.blockEditor();
    const before = ta.value;
    ta.setSelectionRange(2, 10); // Why: The selection is "one\n- tw".
    document.dispatchEvent(new Event("selectionchange"));
    await frame(); // Why: The button states follow in the next frame (INV-51).
    expect(btn("paletteBold").getAttribute("aria-disabled")).toBe("false");
    expect(M.formatNotApplicable).toBe("You can't use this format here.");
    vi.mocked(showToast).mockClear();
    press(btn("paletteBold"));
    expect(ta.value).toBe(before);
    expect(showToast).toHaveBeenCalledWith(M.formatNotApplicable, TOAST_MS);
    vi.mocked(showToast).mockClear();
    ctrl(ta, "b");
    expect(ta.value).toBe(before);
    expect(showToast).toHaveBeenCalledWith(M.formatNotApplicable, TOAST_MS);
    // Why: A huge block is not looked into, so a color that cannot come off is told too.
    vi.mocked(showToast).mockClear();
    app.ui.paletteCommands.runCommand("textColor", "none");
    expect(showToast).toHaveBeenCalledWith(M.formatNotApplicable, TOAST_MS);
    // Why: Remove link on a selection without a link does the same (on without checking).
    vi.mocked(showToast).mockClear();
    app.ui.paletteCommands.runCommand("linkRemove");
    expect(ta.value).toBe(before);
    expect(M.linkNotRemovable).toBe("There's no link to remove here.");
    expect(showToast).toHaveBeenCalledWith(M.linkNotRemovable, TOAST_MS);
  });

  it("should tell a refused format below the limit too, where the button is on, but not a color taken off where there is none", async () => {
    await withDocument("a [text](https://a.example/) b\n");
    tap(app.block((b) => b.type === "paragraph").el.firstElementChild as HTMLElement);
    const ta = app.blockEditor();
    const before = ta.value;
    ta.setSelectionRange(before.indexOf("example"), before.indexOf("example") + 7);
    document.dispatchEvent(new Event("selectionchange"));
    await frame();
    expect(btn("paletteBold").getAttribute("aria-disabled")).toBe("false");
    vi.mocked(showToast).mockClear();
    app.ui.paletteCommands.runCommand("textColor", "none");
    expect(showToast).not.toHaveBeenCalled();
    press(btn("paletteBold"));
    expect(ta.value).toBe(before);
    expect(showToast).toHaveBeenCalledWith(M.formatNotApplicable, TOAST_MS);
  });

  it("should show no toast below the limit, where the buttons are off for a format that cannot go", async () => {
    await withDocument("- one\n- two\n");
    tap(app.block((b) => b.type === "list").el.firstElementChild as HTMLElement);
    const ta = app.blockEditor();
    ta.setSelectionRange(2, 10);
    document.dispatchEvent(new Event("selectionchange"));
    await frame();
    expect(btn("paletteBold").getAttribute("aria-disabled")).toBe("true");
    vi.mocked(showToast).mockClear();
    app.ui.paletteCommands.runCommand("bold");
    expect(showToast).not.toHaveBeenCalled();
    expect(ta.value).toBe("- one\n- two");
  });
});

describe("AT-UI-116 / 117 quick presses while the render before an opening block runs (11-k, INV-31, INV-52)", () => {
  const RENDER_MS = 20;

  beforeEach(() => {
    vi.mocked(waitForDOMStability).mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(true), RENDER_MS)));
  });

  afterEach(() => {
    vi.mocked(waitForDOMStability).mockResolvedValue(true);
  });

  /** Summary: The function shall let the first render start and draw, but not end. */
  const drawFirst = () => new Promise((resolve) => setTimeout(resolve, 0));
  const drawnAll = () => new Promise((resolve) => setTimeout(resolve, 10 * RENDER_MS));
  const startEmpty = async () => {
    app.elements.editBtn.click();
    await drawFirst();
  };

  it("AT-UI-116a should open the first cell of the table on the page on [Edit] in the initial state and then Insert table at once", async () => {
    app = await setupApp();
    await startEmpty();
    insertTable();
    await drawnAll();
    expect(app.ui.blockEdit.cellState() !== null).toBe(true);
    expect(openCellEl().textContent).toBe("Col1");
  });

  it("AT-UI-116b should open the empty block on the page on [Edit], [Clear], [Edit] at once", async () => {
    app = await setupApp();
    await startEmpty();
    app.elements.clearBtn.click();
    app.elements.editBtn.click();
    await drawnAll();
    expect(app.blockEditor()).not.toBeNull();
    expect(document.activeElement).toBe(app.blockEditor());
  });

  it.each([
    ["[Edit] in the initial state", async () => {
      app = await setupApp();
      await startEmpty();
    }],
    ["Insert table, [Clear], [Edit]", async () => {
      await withDocument();
      await drawnAll();
      insertTable();
      await drawFirst();
      app.elements.clearBtn.click();
      app.elements.editBtn.click();
    }],
  ])("AT-UI-117a should not take l at once after %s as a shortcut, open the empty block and take a later l as one again (D5)", async (_name, act) => {
    await act();
    const render = vi.spyOn(app.ui, "renderWithTheme").mockResolvedValue(undefined);
    keydown(document.body, "l");
    expect(render).not.toHaveBeenCalled();
    await drawnAll();
    expect(app.blockEditor()).not.toBeNull();
    keydown(app.blockEditor(), "Escape");
    keydown(document.body, "l");
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("AT-UI-117b should not take c typed in the editor of another block opened after Insert table as a shortcut, and keep that editor", async () => {
    await withDocument();
    await drawnAll();
    insertTable();
    await drawFirst();
    tap(app.block((b) => b.raw.startsWith("Hello")).el.firstElementChild as HTMLElement);
    const editor = app.blockEditor();
    expect(app.ui.blockEdit.takeOneKey()).toBe(false);
    expect(keydown(editor, "c").defaultPrevented).toBe(false);
    await drawnAll();
    expect(app.blockEditor()).toBe(editor);
    expect(document.activeElement).toBe(editor);
  });
});

describe("AT-UI-118 / 119 the document is left, or #editor typed in, while the render before an opening block runs (11-k, L1)", () => {
  let endRenders: () => void;

  beforeEach(() => {
    const waiting = new Promise<boolean>((resolve) => (endRenders = () => resolve(true)));
    vi.mocked(waitForDOMStability).mockImplementation(() => waiting);
  });

  afterEach(() => {
    endRenders();
    vi.mocked(waitForDOMStability).mockResolvedValue(true);
  });

  const dropFile = async (name: string) => {
    document.dispatchEvent(dropEvent(new File(["# B\n\nPara b.\n"], name), null));
    await settle();
  };
  const LEAVING: [name: string, leave: () => unknown][] = [
    ["[Clear]", () => app.elements.clearBtn.click()],
    ["a .md dropped", () => dropFile("b.md")],
    ["a code file dropped", () => dropFile("b.py")],
    ["Esc", () => keydown(document.body, "Escape")],
  ];

  it.each(LEAVING)("AT-UI-118a should make l work at once and leave no editor open afterwards for [Edit] in the initial state and then %s before the render ends", async (_name, leave) => {
    app = await setupApp();
    app.elements.editBtn.click();
    await settle();
    await leave();
    const render = vi.spyOn(app.ui, "renderWithTheme").mockResolvedValue(undefined);
    keydown(document.body, "l");
    expect(render).toHaveBeenCalledTimes(1);
    endRenders();
    await settle();
    expect(app.ui.blockEdit.isEditing()).toBe(false);
  });

  it.each(LEAVING.filter(([name]) => name !== "Esc"))("AT-UI-118c (INV-31 (7)) should not enter the edit mode of what is there after %s, when [Edit] was pressed on text of #editor and the render ends later", async (_name, leave) => {
    app = await setupApp();
    app.elements.editor.value = "# Typed\n";
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    app.elements.editBtn.click();
    await settle();
    await leave();
    endRenders();
    await settle();
    expect(app.ui.palette.isShown()).toBe(false);
  });

  it("AT-UI-118b should leave no editor open off the page when the theme is switched with [Light] before the render ends", async () => {
    app = await setupApp();
    app.elements.editBtn.click();
    await settle();
    app.elements.renderLightBtn.click();
    endRenders();
    await settle();
    expect(app.ui.blockEdit.isEditing()).toBe(false);
    tap(app.preview.querySelector(".md-block-empty") as HTMLElement);
    expect(app.blockEditor()).not.toBeNull();
  });

  it("AT-UI-119 should keep the focus and the text in #editor when typing there after [Edit] in the initial state and before the render ends", async () => {
    app = await setupApp();
    app.elements.editBtn.click();
    await settle();
    app.elements.editor.focus();
    app.elements.editor.value = "typed";
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    endRenders();
    await settle();
    expect(document.activeElement).toBe(app.elements.editor);
    expect(app.elements.editor.value).toBe("typed");
    expect(app.ui.blockEdit.isEditing()).toBe(false);
  });
});
