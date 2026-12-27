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
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileHandle } from "./helpers/fakeFs.ts";
import { fakePaletteLayout } from "./helpers/paletteLayout.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { MockInstance } from "vitest";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

const DOC = "# Title\n\nHello world.\n\nSecond para.\n";
const isPara = (start: string) => (b: MarkdownBlock) => b.type === "paragraph" && b.raw.startsWith(start);

let app: TestApp;
let confirmSpy: MockInstance<typeof window.confirm>;

beforeEach(() => {
  confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function withDocument(md = DOC, isApple = false) {
  app = await setupApp({ isApple });
  const handle = fakeFileHandle({ name: "doc.md", content: [md] });
  document.dispatchEvent(dropEvent(new File([md], "doc.md", { lastModified: 1000 }), handle));
  await settle();
  return app;
}

function openChanged(start = "Hello", text = "Changed A.") {
  if (!app.ui.palette.isShown()) keydown(document.body, "e");
  tap(app.block(isPara(start)).el.firstElementChild as HTMLElement);
  const ta = app.blockEditor();
  ta.value = text;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  return ta;
}

function spyShortcuts() {
  return {
    renderWithTheme: vi.spyOn(app.ui, "renderWithTheme"),
    reloadDocument: vi.spyOn(app.ui, "reloadDocument"),
    clearDocument: vi.spyOn(app.ui.opening, "clearDocument"),
    toggleEditPalette: vi.spyOn(app.ui, "toggleEditPalette"),
    open: vi.spyOn(window, "open").mockImplementation(() => null),
    startScroll: app.scrollEngine.startScroll,
    dispatch: vi.spyOn(app.ui.blockEdit, "dispatch"),
  };
}

describe("AT-UI-19 key guards (INV-14)", () => {
  const KEYS = ["l", "d", "r", "n", "c", "e", "Escape", "ArrowUp", "ArrowDown"];
  const TARGETS = {
    INPUT: () => {
      const i = document.createElement("input");
      document.body.appendChild(i);
      return i;
    },
    "#editor": () => app.elements.editor,
    "block editor": () => openChanged(),
    contenteditable: () => {
      const d = document.createElement("div");
      d.tabIndex = 0;
      Object.defineProperty(d, "isContentEditable", { value: true });
      document.body.appendChild(d);
      return d;
    },
    "palette (role=toolbar)": () => {
      keydown(document.body, "e");
      return app.paletteRoot().querySelector("#paletteSave");
    },
  };
  const CASES = Object.keys(TARGETS).flatMap((t) => KEYS.map((k) => [t, k]));

  it.each(CASES)("should run no document shortcut with the focus on %s for key %s", async (target, key) => {
    await withDocument();
    const el = TARGETS[target as keyof typeof TARGETS]() as HTMLElement;
    el.focus();
    expect(document.activeElement).toBe(el);
    app.scrollEngine.startScroll.mockClear();
    const spies = spyShortcuts();
    // Why: The event is fired on the document so that only the document handler can react.
    document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    for (const [name, spy] of Object.entries(spies)) expect(spy, name).not.toHaveBeenCalled();
    if (el.parentNode === document.body && el !== app.elements.editor) el.remove();
  });

  it("should not run the render shortcut on a modifier key (Ctrl+L)", async () => {
    await withDocument();
    const spies = spyShortcuts();
    keydown(document.body, "l", { ctrlKey: true });
    expect(spies.renderWithTheme).not.toHaveBeenCalled();
  });

  it.each([
    ["Ctrl+L", { ctrlKey: true }, false],
    ["Cmd+L on a Mac", { metaKey: true }, true],
  ])("AT-UI-121 should let %s go through to the browser and keep the theme", async (_name, modifier, isApple) => {
    await withDocument(DOC, isApple);
    keydown(document.body, "d"); // Why: From the dark theme, the light theme of a plain L would show.
    await settle();
    const e = keydown(document.body, "l", modifier);
    await settle();
    expect(e.defaultPrevented).toBe(false);
    expect(app.state.currentThemeState).toBe("dark");
  });
});

describe("AT-UI e / [Edit], double click, double tap (INV-31, OS-06)", () => {
  it("AT-UI-20a should toggle the palette with e and [Edit] in the markdown view", async () => {
    await withDocument();
    keydown(document.body, "e");
    expect(app.ui.palette.isShown()).toBe(true);
    app.elements.editBtn.click();
    expect(app.ui.palette.isShown()).toBe(false);
  });

  it("AT-UI-20b should start an empty document with the palette and the editor on [Edit] in the initial state with an empty #editor", async () => {
    app = await setupApp();
    app.elements.editBtn.click();
    await settle();
    expect(app.drawing.viewKind.isInitialState()).toBe(false);
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.blockEditor()).not.toBeNull();
    expect(document.activeElement).toBe(app.blockEditor());
  });

  it("AT-UI-20c should render #editor with the system theme and then show the palette on e in the initial state when #editor is not empty", async () => {
    app = await setupApp();
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("prefers-color-scheme: dark") }));
    app.elements.editor.value = "# From editor";
    keydown(document.body, "e");
    await settle();
    expect(app.state.currentThemeState).toBe("dark");
    expect((app.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("From editor");
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.blockEditor()).toBeNull();
  });

  it("AT-UI-34 should hide the palette of the Markdown view in the code view, and keep [Edit] and [Save] for the code document", async () => {
    await withDocument();
    keydown(document.body, "e");
    document.dispatchEvent(dropEvent(new File(["print(1)"], "a.py"), null));
    await settle();
    expect(app.ui.palette.isShown()).toBe(false);
    expect([app.elements.editBtn.disabled, app.elements.saveBtn?.disabled, app.codeEdit.currentCodeDocument.document !== null]).toEqual([false, false, true]);
  });

  it.each([
    ["a double click", () => app.preview.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))],
    ["[Edit]", () => app.elements.editBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }))],
  ])("PRT-U16 should keep the 16 px bottom margin of the palette after its status arrives, for an empty document started by %s (INV-32)", async (_name, start) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });
    const layout = fakePaletteLayout({ statusHeight: 11 });
    app = await setupApp();
    start();
    await settle();
    const root = app.paletteRoot();
    expect((root.querySelector("#paletteStatus") as Element).textContent).not.toBe("");
    const box = root.getBoundingClientRect();
    expect(768 - box.bottom).toBe(CONFIG.edit.paletteMarginPx);
    expect(1024 - box.right).toBe(CONFIG.edit.paletteMarginPx);
    layout.restore();
  });

  it("AT-UI-21 should open the empty block's editor on a click (focus to #editor, FS-16) then dblclick in the initial state with an empty #editor", async () => {
    app = await setupApp();
    app.preview.click();
    expect(document.activeElement).toBe(app.elements.editor);
    app.preview.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await settle();
    expect(app.ui.palette.isShown()).toBe(true);
    expect(document.activeElement).toBe(app.blockEditor());
    expect(app.drawing.viewKind.isInitialState()).toBe(false);
  });

  it.each(["touch"])("AT-UI-22 INV-31 should start no empty document on a %s double tap (0 ms, 0 px apart, then the browser's dblclick) in the initial state with an empty #editor (AQ3)", async (pointerType) => {
    app = await setupApp();
    for (let i = 0; i < 2; i++) {
      pointer(app.preview, "pointerdown", { x: 100, y: 100, pointerType });
      pointer(app.preview, "pointerup", { x: 100, y: 100, pointerType });
    }
    app.preview.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await settle();
    expect(app.drawing.viewKind.isInitialState()).toBe(true);
    expect(app.ui.palette.isShown()).toBe(false);
  });

  it("AT-UI-23 should do nothing on a double click when #editor is not empty", async () => {
    app = await setupApp();
    app.elements.editor.value = "text";
    app.preview.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await settle();
    expect(app.drawing.viewKind.isInitialState()).toBe(true);
    expect(app.ui.palette.isShown()).toBe(false);
  });
});

describe("the browser's Undo / Redo never reaches #editor from elsewhere (spec 5.7 (6))", () => {
  const historyEvent = (inputType: string) => new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true });

  it.each(["historyUndo", "historyRedo"])("should cancel %s on #editor while the block editor has the focus", async (inputType) => {
    await withDocument();
    const ta = openChanged();
    expect(document.activeElement).toBe(ta);
    const e = historyEvent(inputType);
    app.elements.editor.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(app.blockEditor()).toBe(ta);
  });

  it("should cancel it also while the focus is on the palette or the body", async () => {
    await withDocument();
    keydown(document.body, "e");
    (app.paletteRoot().querySelector("#paletteSave") as HTMLElement).focus(); // Why: The button is focused only by script, as its tabindex is -1 (INV-53).
    const fromPalette = historyEvent("historyUndo");
    app.elements.editor.dispatchEvent(fromPalette);
    expect(fromPalette.defaultPrevented).toBe(true);
    (document.activeElement as HTMLElement).blur();
    const fromBody = historyEvent("historyUndo");
    app.elements.editor.dispatchEvent(fromBody);
    expect(fromBody.defaultPrevented).toBe(true);
  });

  it("should leave Undo typed in #editor itself to the browser, and never touch other input types", async () => {
    await withDocument();
    openChanged();
    const typing = new InputEvent("beforeinput", { inputType: "insertText", data: "x", bubbles: true, cancelable: true });
    app.elements.editor.dispatchEvent(typing);
    expect(typing.defaultPrevented).toBe(false);
    app.elements.editor.focus(); // Why: This focus commits the block editor (editorFocused).
    app.elements.editor.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: "y", bubbles: true }));
    const own = historyEvent("historyUndo");
    app.elements.editor.dispatchEvent(own);
    expect(own.defaultPrevented).toBe(false);
  });
});

describe("#editor's own Undo / Redo waits for the user's own input after a system write (spec 5.7 (6))", () => {
  const historyEvent = (inputType: string) => new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true });
  const ownUndoPrevented = (inputType = "historyUndo") => {
    app.elements.editor.focus();
    const e = historyEvent(inputType);
    app.elements.editor.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const userInput = (inputType: string) =>
    app.elements.editor.dispatchEvent(new InputEvent("input", { inputType, data: "z", bubbles: true }));

  it.each(["historyUndo", "historyRedo"])("should cancel %s in #editor after a document is loaded (#editor written)", async (inputType) => {
    await withDocument();
    expect(ownUndoPrevented(inputType)).toBe(true);
  });

  it("should cancel #editor's own Undo after a block commit (onModelChanged writes #editor)", async () => {
    await withDocument();
    userInput("insertText"); // Why: This input lifts the wait that loading left.
    await app.ui.renderWithTheme("light"); // Why: The render takes #editor in without writing it.
    await settle();
    expect(ownUndoPrevented()).toBe(false);
    app.elements.editor.blur();
    openChanged("Hello", "Committed B.");
    app.elements.editor.focus(); // Why: This focus commits through editorFocused, which is a system write.
    expect(app.elements.editor.value).toContain("Committed B.");
    expect(ownUndoPrevented()).toBe(true);
  });

  it("should lift the wait on the user's own input in #editor, and not on a history input", async () => {
    await withDocument();
    userInput("historyUndo");
    expect(ownUndoPrevented()).toBe(true);
    userInput("insertText");
    expect(ownUndoPrevented()).toBe(false);
    expect(ownUndoPrevented("historyRedo")).toBe(false);
  });

  it("should leave #editor's own Undo to the browser before any system write (initial typing)", async () => {
    app = await setupApp();
    userInput("insertText");
    expect(ownUndoPrevented()).toBe(false);
  });

  it("should cancel #editor's own Undo after Clear (#editor emptied by the system)", async () => {
    await withDocument();
    userInput("insertText");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    app.ui.opening.clearDocument();
    await settle();
    expect(app.elements.editor.value).toBe("");
    expect(ownUndoPrevented()).toBe(true);
  });
});

describe("PRT-D01 the key hint stays after a button click that renders", () => {
  const click = (el: HTMLElement) => el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  const hintShown = () => app.elements.keyHint.style.display === "block" && app.elements.keyHint.style.opacity === "1";

  it.each([
    ["[Light] in the initial state", "renderLightBtn", false],
    ["[Dark] in the markdown view", "renderDarkBtn", true],
    ["[Edit] in the initial state with #editor text (U30)", "editBtn", false],
  ])("should show the hint and not hide it by the same click, and hide it by a later click, for %s", async (_name, button, withDoc) => {
    if (withDoc) await withDocument();
    else {
      app = await setupApp();
      app.elements.editor.value = "# Test\n";
    }
    click(app.elements[button as "renderLightBtn" | "renderDarkBtn" | "editBtn"]);
    await settle();
    expect(hintShown()).toBe(true);
    click(document.body);
    expect(app.elements.keyHint.style.opacity).toBe("0");
  });
});

describe("AT-UI-24 Esc (Ctrl+S: UIController.shortcuts.test.ts)", () => {
  it("should hide the palette on Esc with the focus on the body", async () => {
    await withDocument();
    keydown(document.body, "e");
    keydown(document.body, "Escape");
    expect(app.ui.palette.isShown()).toBe(false);
  });

  it("should not hide the palette on Esc with the focus on #editor", async () => {
    await withDocument();
    keydown(document.body, "e");
    app.elements.editor.focus();
    keydown(app.elements.editor, "Escape");
    expect(app.ui.palette.isShown()).toBe(true);
  });

  it("should do nothing on Esc in the initial state and the code view", async () => {
    app = await setupApp();
    const dispatch = vi.spyOn(app.ui.blockEdit, "dispatch");
    keydown(document.body, "Escape");
    expect(dispatch).not.toHaveBeenCalled();
    expect(app.drawing.viewKind.isInitialState()).toBe(true);
    document.dispatchEvent(dropEvent(new File(["x"], "a.py"), null));
    await settle();
    dispatch.mockClear();
    keydown(document.body, "Escape");
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("should apply the edit and close the editor on Esc in it, and keep the palette (the key does not reach the shortcuts)", async () => {
    await withDocument();
    const ta = openChanged();
    keydown(ta, "Escape");
    expect(app.blockEditor()).toBeNull();
    expect(app.drawing.body.getBody()).toContain("Changed A.");
    expect(app.ui.palette.isShown()).toBe(true);
  });
});

describe("AT-UI-42 the editor stays open while the focus is on the body", () => {
  it.each([
    ["l", () => keydown(document.body, "l")],
    ["d", () => keydown(document.body, "d")],
    ["[Dark] click()", () => app.elements.renderDarkBtn.click()],
  ])("should commit A and then render, with no confirm, for %s", async (_name, act) => {
    await withDocument();
    const ta = openChanged();
    ta.blur();
    const rerender = vi.spyOn(app.drawing.rendering, "reRender");
    act();
    expect(app.drawing.body.getBody()).toContain("Changed A.");
    expect(rerender).toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    await settle();
    expect(app.blockEditor()).toBeNull();
  });

  it("should commit A and then hide the palette on e", async () => {
    await withDocument();
    openChanged().blur();
    keydown(document.body, "e");
    expect(app.drawing.body.getBody()).toContain("Changed A.");
    expect(app.ui.palette.isShown()).toBe(false);
  });

  it("should apply the edit and close it on Esc, and keep the palette (D1)", async () => {
    await withDocument();
    openChanged().blur();
    keydown(document.body, "Escape");
    expect(app.blockEditor()).toBeNull();
    expect(app.drawing.body.getBody()).toContain("Changed A.");
    expect(app.ui.palette.isShown()).toBe(true);
  });

  it.each([
    ["r", async () => app.ui.reloadDocument()],
    ["c", async () => keydown(document.body, "c")],
    [".md drop", async () => { document.dispatchEvent(dropEvent(new File(["# N\n"], "n.md"), null)); await settle(); }],
  ])("should confirm on %s, keep the editor and its text on Cancel, and discard without commit on OK", async (_name, act) => {
    await withDocument();
    const ta = openChanged();
    ta.blur();
    const commit = vi.spyOn(app.drawing.editing, "commitBlock");
    confirmSpy.mockReturnValueOnce(false);
    await act();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(app.blockEditor()).toBe(ta);
    expect(ta.value).toBe("Changed A.");
    await act();
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(app.blockEditor()).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });
});

describe("AT-UI-43 focus moving into #editor commits the open editor", () => {
  async function focusEditorAndType() {
    await withDocument();
    openChanged();
    app.elements.editor.focus();
    expect(app.blockEditor()).toBeNull();
    expect(app.elements.editor.value).toContain("Changed A.");
    app.elements.editor.value += "XYZ\n";
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    expect(document.title.startsWith(CONFIG.edit.titleUnsavedPrefix)).toBe(true);
  }

  it("(a) should include XYZ after [Light]", async () => {
    await focusEditorAndType();
    await app.ui.renderWithTheme("light");
    expect(app.drawing.body.getBody()).toContain("XYZ");
    expect(app.drawing.body.getBody()).toContain("Changed A.");
  });

  it.each([
    ["Reload", async () => app.ui.reloadDocument()],
    ["Clear", async () => app.ui.opening.clearDocument()],
    [".md drop", async () => { document.dispatchEvent(dropEvent(new File(["# N\n"], "n.md"), null)); await settle(); }],
  ])("(c) should ask first on %s, so that XYZ is never lost silently", async (_name, act) => {
    await focusEditorAndType();
    confirmSpy.mockReturnValue(false);
    await act();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(app.elements.editor.value).toContain("XYZ");
  });
});

describe("AT-UI-40 the palette stays directly under body", () => {
  it("should keep the palette directly under body after a commit, an undo and a full render", async () => {
    await withDocument();
    openChanged();
    pointer(document.body, "pointerdown");
    await settle();
    expect(app.paletteRoot().parentNode).toBe(document.body);
    app.drawing.editing.undoLastCommit();
    await settle();
    expect(app.paletteRoot().parentNode).toBe(document.body);
    await app.ui.renderWithTheme("dark");
    expect(app.paletteRoot().parentNode).toBe(document.body);
    expect(app.preview.contains(app.paletteRoot())).toBe(false);
  });
});

describe("AT-BSM stimuli from the UI (Q-d2)", () => {
  const state = () => {
    if (app.ui.blockEdit.isEditing()) return "editingBlock";
    return app.ui.palette.isShown() ? "editModeIdle" : "browsingPreview";
  };

  it("AT-BSM-01 / 02 should go from browsingPreview to editModeIdle and back with e and [Edit], and commit first when hiding while editing", async () => {
    await withDocument();
    expect(state()).toBe("browsingPreview");
    keydown(document.body, "e");
    expect(state()).toBe("editModeIdle");
    app.elements.editBtn.click();
    expect(state()).toBe("browsingPreview");
    keydown(document.body, "e");
    openChanged();
    pointer(app.elements.editBtn, "pointerdown");
    app.elements.editBtn.click();
    expect(state()).toBe("browsingPreview");
    expect(app.drawing.body.getBody()).toContain("Changed A.");
  });

  it("AT-BSM-03c should go from browsingPreview to editingBlock on a double click on the empty initial preview", async () => {
    app = await setupApp();
    app.preview.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await settle();
    expect(state()).toBe("editingBlock");
  });

  it("AT-BSM-08d should go from editModeIdle to browsingPreview on Esc on the body, and from editingBlock to editModeIdle (the edit is applied)", async () => {
    await withDocument();
    keydown(document.body, "e");
    openChanged().blur();
    keydown(document.body, "Escape");
    expect(state()).toBe("editModeIdle");
    expect(app.drawing.body.getBody()).toContain("Changed A.");
    keydown(document.body, "Escape");
    expect(state()).toBe("browsingPreview");
  });

  it.each([
    ["AT-BSM-11 Reload", async () => app.ui.reloadDocument(), "editModeIdle"],
    ["AT-BSM-11 .md drop", async () => { document.dispatchEvent(dropEvent(new File(["# N\n\nP.\n"], "n.md"), null)); await settle(); }, "editModeIdle"],
    ["AT-BSM-12 Clear", async () => keydown(document.body, "c"), "browsingPreview"],
    ["AT-BSM-13 a .py drop", async () => { document.dispatchEvent(dropEvent(new File(["x"], "a.py"), null)); await settle(); }, "browsingPreview"],
  ])("should discard the editor on %s while editing (OK), with state %s", async (_name, act, next) => {
    await withDocument();
    const ta = openChanged();
    ta.blur();
    const commit = vi.spyOn(app.drawing.editing, "commitBlock");
    await act();
    await settle();
    expect(commit).not.toHaveBeenCalled();
    expect(state()).toBe(next);
  });

  it("AT-BSM-14a should commit first on a mouse press on [Light], and include the commit in the full render", async () => {
    await withDocument();
    openChanged();
    pointer(app.elements.renderLightBtn, "pointerdown");
    expect(state()).toBe("editModeIdle");
    app.elements.renderLightBtn.click();
    await settle();
    expect(app.preview.textContent).toContain("Changed A.");
  });

  it("AT-BSM-14b should commit and render on focus on the body by blur() and then l", async () => {
    await withDocument();
    openChanged().blur();
    keydown(document.body, "l");
    expect(state()).toBe("editModeIdle");
    await settle();
    expect(app.preview.textContent).toContain("Changed A.");
  });

  it("AT-BSM-14c should commit and render when [Dark] is focused and pressed by keyboard (click() without pointer events)", async () => {
    await withDocument();
    openChanged();
    app.elements.renderDarkBtn.focus();
    app.elements.renderDarkBtn.click();
    expect(state()).toBe("editModeIdle");
    await settle();
    expect(app.preview.textContent).toContain("Changed A.");
  });

  it("AT-BSM-16 should go from editingBlock to editModeIdle with a commit on #editor.focus() while editing", async () => {
    await withDocument();
    openChanged();
    app.elements.editor.focus();
    expect(state()).toBe("editModeIdle");
    expect(app.drawing.body.getBody()).toContain("Changed A.");
  });
});

describe("AT-CFG-04 / 05 text and key hints", () => {
  it("AT-CFG-04 should keep messages.edit ASCII only (functions called with 'a.md')", () => {
    for (const [key, value] of Object.entries(CONFIG.messages.edit)) {
      const text = (typeof value === "function" ? value("a.md") : value) as string;
      expect(/^[\x20-\x7e\n]*$/.test(text), key).toBe(true); // Why: A confirm may break lines (A08).
    }
  });

  it("AT-CFG-05 should hold '[E] Edit;' exactly once in keyHints.markdown and keyHints.code (SC-27), and Index, Commands and the fold keys in code too", () => {
    expect(CONFIG.keyHints.markdown.split("[E] Edit;").length - 1).toBe(1);
    expect(CONFIG.keyHints.code.split("[E] Edit;").length - 1).toBe(1);
    expect(CONFIG.keyHints.code).toBe(
      "[I] Index; [F] Find; [P] Commands; [L] Light; [D] Dark; [R] Reload; [N] New Tab; [C] Clear; [E] Edit;\n[Up][Down] Scroll Up/Down; [Ctrl+Left][Ctrl+Right] Fold (JSON);",
    );
  });
});
