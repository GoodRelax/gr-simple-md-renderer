import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import CodeEditor from "../js/classes/CodeEditor.ts";
import CaretGapMeter from "../js/classes/CaretGapMeter.ts";
import LongLineSyntaxColors from "../js/classes/LongLineSyntaxColors.ts";
import { charSpacingPx } from "../js/longLineTokens.ts";
import CodeEditHistory from "../js/classes/CodeEditHistory.ts";
import { FIND_HIGHLIGHTS } from "../js/classes/MatchHighlight.ts";
import { CONFIG } from "../js/config.ts";
import { escapeHtml } from "../js/textTransforms.ts";
import { keydown } from "./helpers/editDom.ts";
import { watchWholeTextWork } from "./helpers/wholeText.ts";
import type { Mock } from "vitest";

// Spec: INV-85, INV-86, INV-87, INV-88, INV-92, SC-27.

const PAUSE = CONFIG.codeEdit.highlightPauseMs;

let preview: HTMLDivElement;
let host: {
  highlight: Mock<(text: string, language?: string | null) => string | null>;
  canFold: Mock<() => boolean>;
  onFold: Mock;
  onTextChanged: Mock;
  onTextSettled: Mock;
  onLayoutChanged: Mock;
};
let history: CodeEditHistory;
let clock: number;
let editor: CodeEditor;

/** Why: The highlighter marks its whole input, so a colored layer is told from a plain one. */
const colored = (text: string) => `<span class="hljs-string">${escapeHtml(text)}</span>`;

beforeEach(() => {
  preview = document.createElement("div");
  preview.innerHTML = '<div id="codeViewBody"><span class="code-line">x</span></div>';
  document.body.append(preview);
  host = {
    highlight: vi.fn(colored),
    canFold: vi.fn(() => true),
    onFold: vi.fn(),
    onTextChanged: vi.fn(),
    onTextSettled: vi.fn(),
    onLayoutChanged: vi.fn(),
  };
  clock = 0;
  history = new CodeEditHistory({ limit: CONFIG.edit.undoMaxSteps, pauseMs: CONFIG.codeEdit.undoPauseMs, now: () => clock });
});

afterEach(() => {
  editor?.stop();
  editor = null as unknown as CodeEditor;
  preview.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function start(text: string, { isApple = false } = {}) {
  editor = new CodeEditor(preview, host, { isApple });
  history.reset(text, 0, 0);
  editor.start(text, history);
  return editor;
}

const input = () => preview.querySelector("#codeEditBody textarea.code-edit-input") as HTMLTextAreaElement;
const layer = () => preview.querySelector("#codeEditBody pre.code-edit-layer > code") as Element;
const gutter = () => preview.querySelector("#codeEditBody .code-edit-gutter") as Element;

/**
 * Summary: The function shall type as the browser does.
 * Why: The selection at beforeinput is still the one before, then the value changes and an input event follows.
 */
function type(value: string, caret = value.length) {
  const ta = input() as HTMLTextAreaElement;
  const grown = value.length - ta.value.length;
  // Why: InputEvent.data is the text typed before the caret, and a deletion has none.
  const init = grown > 0 ? { inputType: "insertText", data: value.slice(caret - grown, caret) } : { inputType: "deleteContentBackward" };
  ta.dispatchEvent(new InputEvent("beforeinput", { ...init, bubbles: true, cancelable: true }));
  ta.value = value;
  ta.setSelectionRange(caret, caret);
  ta.dispatchEvent(new InputEvent("input", { ...init, bubbles: true }));
}

const body = () => preview.querySelector("#codeEditBody") as HTMLElement;
const extraLines = () => (input().parentElement as HTMLElement).style.getPropertyValue("--code-extra-lines");

/** Summary: The function shall return the layer's HTML of these lines, in blocks of CONFIG.codeEdit.layerBlockLines lines, each line with its line feed. */
function lineHtml(...lines: string[]) {
  const size = CONFIG.codeEdit.layerBlockLines;
  let html = "";
  for (let at = 0; at < lines.length; at += size) html += `<span class="code-edit-block">${lines.slice(at, at + size).join("\n")}\n</span>`;
  return html;
}
/** Why: The colored highlighter closes its span and opens it again at each line feed, so the HTML is built line by line. */
const coloredLines = (text: string) => lineHtml(...text.split("\n").map((line) => `<span class="hljs-string">${escapeHtml(line)}</span>`));
/** Why: A test that sets layerBlockLines to 1 gets one block a line. */
const lineNodes = () => [...layer().children];

describe("CodeEditor: the surface (INV-85, INV-86)", () => {
  it("AT-CED-01 should take the view's place on start, with textarea, colored layer and gutter, and no spell check and no wrap", () => {
    start("a\nb\n");
    expect(preview.querySelector("#codeViewBody")).toBeNull();
    expect([...preview.children].map((el) => el.id)).toEqual(["codeEditBody"]);
    const ta = input();
    expect([ta.value, ta.spellcheck, ta.getAttribute("wrap"), ta.getAttribute("aria-label")]).toEqual(["a\nb\n", false, "off", CONFIG.messages.codeEdit.editorLabel]);
    expect(layer().innerHTML).toBe(coloredLines("a\nb\n"));
    expect(layer().textContent).toBe("a\nb\n\n");
    expect(gutter().textContent).toBe("1\n2\n3");
    expect([gutter().getAttribute("aria-hidden"), (layer().parentElement as HTMLElement).getAttribute("aria-hidden")]).toEqual(["true", "true"]);
    expect(document.activeElement).toBe(ta);
    expect(editor.isActive()).toBe(true);
  });

  it("AT-CED-02 should keep the layer shown and color the line typed at once (that line alone) on typing, and color the whole layer again once typing stops for highlightPauseMs (BI-26)", () => {
    vi.useFakeTimers();
    start("a\nz");
    host.highlight.mockClear();
    type("a<b\nz", 3);
    expect(host.highlight.mock.calls).toEqual([["a<b"]]);
    expect(layer().innerHTML).toBe(coloredLines("a<b\nz"));
    expect(body().classList.contains("code-edit-typing")).toBe(false); // Why: The textarea's text stays transparent.
    expect(editor.rangeOf(0, 1)).toBeNull(); // Why: The Search's offsets wait for the pause.
    expect(host.onTextChanged).toHaveBeenLastCalledWith("a<b\nz");
    type("a<bc\nz", 4);
    vi.advanceTimersByTime(PAUSE - 1);
    expect([host.highlight.mock.calls.length, host.onTextSettled.mock.calls.length]).toEqual([2, 0]);
    vi.advanceTimersByTime(1);
    expect(host.highlight.mock.calls.at(-1)).toEqual(["a<bc\nz"]); // Why: A construct over several lines gets its colors only from the whole text.
    expect(layer().innerHTML).toBe(coloredLines("a<bc\nz"));
    expect(body().classList.contains("code-edit-typing")).toBe(false);
    expect((editor.rangeOf(0, 1) as Range).toString()).toBe("a");
    expect(host.onTextSettled).toHaveBeenCalledTimes(1);
  });

  it("AT-CED-03 should write the gutter when typing stops, only when the number of lines changed, and show a line typed at once in the layer (no room added) (BI-26)", () => {
    vi.useFakeTimers();
    start("a\nb");
    const before = gutter().firstChild;
    type("a\nbc");
    vi.advanceTimersByTime(PAUSE);
    expect(gutter().firstChild).toBe(before);
    type("a\nbc\n");
    expect([gutter().firstChild, extraLines(), layer().textContent]).toEqual([before, "", "a\nbc\n\n"]);
    type("a\nbc\n\n");
    expect([extraLines(), layer().textContent]).toEqual(["", "a\nbc\n\n\n"]);
    vi.advanceTimersByTime(PAUSE);
    expect(gutter().firstChild).not.toBe(before);
    expect([gutter().textContent, extraLines()]).toEqual(["1\n2\n3\n4", ""]);
  });

  it("AT-CED-04 should be plain (the textarea's text shows) and never colored over highlightMaxChars, with the layer empty but for print and the lines giving the height", () => {
    vi.useFakeTimers();
    const big = "x".repeat(CONFIG.codeEdit.highlightMaxChars) + "\n";
    start(big);
    expect(body().classList.contains("code-edit-plain")).toBe(true);
    expect(host.highlight).not.toHaveBeenCalled();
    expect(layer().textContent).toBe("");
    expect((input().parentElement as HTMLElement).style.getPropertyValue("--code-lines")).toBe("2");
    type(big + "y");
    vi.advanceTimersByTime(PAUSE);
    expect(layer().textContent).toBe("");
    window.dispatchEvent(new Event("beforeprint"));
    expect(layer().textContent).toBe(big + "y\n");
    window.dispatchEvent(new Event("afterprint"));
    expect(layer().textContent).toBe("");
    expect(host.highlight).not.toHaveBeenCalled();
  });

  it("AT-CED-65 (INV-85 (7-c)) should fill the empty layer once where the browser never tells the end of a print, and empty it at the next press or key", () => {
    const big = "x".repeat(CONFIG.codeEdit.highlightMaxChars) + "\n";
    start(big);
    for (const type of ["pointerdown", "keydown", "afterprint"]) {
      window.dispatchEvent(new Event("beforeprint"));
      window.dispatchEvent(new Event("beforeprint"));
      expect(layer().textContent, type).toBe(`${big}\n`);
      window.dispatchEvent(new Event(type));
      expect(layer().textContent, type).toBe("");
    }
  });

  it("AT-CED-65a should leave the colors alone at a key when no print filled the layer", () => {
    const colored = vi.spyOn(LongLineSyntaxColors.prototype, "colorNearScreen");
    vi.spyOn(LongLineSyntaxColors, "isSupported").mockReturnValue(true);
    start("let a = 1;\n");
    colored.mockClear();
    window.dispatchEvent(new Event("keydown"));
    expect(colored).not.toHaveBeenCalled();
  });

  it("AT-CED-65b should hear no end of a print after it is closed", () => {
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    start("a\n");
    const heard = added.mock.calls.filter(([type]) => ["afterprint", "pointerdown", "keydown"].includes(type));
    expect(heard.map(([type]) => type)).toEqual(expect.arrayContaining(["afterprint", "pointerdown", "keydown"]));
    editor.stop();
    expect(removed.mock.calls).toEqual(expect.arrayContaining(heard));
  });

  it("AT-CED-37 (INV-86 (2)) should be plain with one character more than the plain limit of 48 KB (49,152 characters; WebKit's recolor measured back to back stays about 100 ms, spec 5.19.12)", () => {
    expect(CONFIG.codeEdit.highlightMaxChars).toBe(48 * 1024);
    vi.useFakeTimers();
    start("x".repeat(48 * 1024) + "\n");
    expect(body().classList.contains("code-edit-plain")).toBe(true);
    expect(host.highlight).not.toHaveBeenCalled();
  });

  it("AT-CED-05 should color a text shrinking under the limit again when typing stops", () => {
    vi.useFakeTimers();
    const big = "x".repeat(CONFIG.codeEdit.highlightMaxChars + 1);
    start(big);
    type("short");
    expect(body().classList.contains("code-edit-plain")).toBe(true);
    vi.advanceTimersByTime(PAUSE);
    expect(body().classList.contains("code-edit-plain")).toBe(false);
    expect(layer().innerHTML).toBe(coloredLines("short"));
  });

  it("AT-CED-57 (INV-86 (2)) should give isPlain true from the start over the limit and false at it, follow the pause and not the key, and give false once stopped (JGQA B1 = a)", () => {
    vi.useFakeTimers();
    start("x".repeat(CONFIG.codeEdit.highlightMaxChars));
    expect(editor.isPlain).toBe(false);
    type("x".repeat(CONFIG.codeEdit.highlightMaxChars + 1));
    expect(editor.isPlain).toBe(false);
    vi.advanceTimersByTime(PAUSE);
    expect(editor.isPlain).toBe(true);
    type("short");
    vi.advanceTimersByTime(PAUSE);
    expect(editor.isPlain).toBe(false);
    editor.stop();
    start("x".repeat(CONFIG.codeEdit.highlightMaxChars + 1));
    expect(editor.isPlain).toBe(true);
    editor.stop();
    expect(editor.isPlain).toBe(false);
  });

  it("AT-NF6-11 (11-w) should clear a failed color reason when the same editor starts a second document", () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(CaretGapMeter.prototype, "checkJson").mockImplementationOnce(() => {
      throw new Error("check failed");
    });
    const first = "0\n" + " ".repeat(CONFIG.codeEdit.highlightMaxChars);
    editor = new CodeEditor(preview, { ...host, isJson: () => true });
    history.reset(first, 0, 0);
    editor.start(first, history);
    vi.runAllTimers();
    expect(editor.plainReason).toBe("failed");
    expect(editor.stop()).toBe(first);

    const second = "1" + first.slice(1);
    const nextHistory = new CodeEditHistory({ now: () => clock, limit: CONFIG.edit.undoMaxSteps, pauseMs: CONFIG.codeEdit.undoPauseMs });
    nextHistory.reset(second, 0, 0);
    editor.start(second, nextHistory);
    expect(editor.plainReason).toBeNull();
    vi.runAllTimers();
    expect(layer().querySelector(".code-edit-json-row")?.textContent).toBe("1");
  });

  it("AT-CED-59 (INV-127 (4)) should be plain at the start and at a pause when the host turns the colors off for a short text too, and bring the colors back when the host allows them", () => {
    vi.useFakeTimers();
    const isColoringOff = vi.fn((_text: string) => true);
    Object.assign(host, { isColoringOff });
    start("a = 1\n");
    expect(isColoringOff).toHaveBeenCalledWith("a = 1\n");
    expect(host.highlight).not.toHaveBeenCalled();
    expect(editor.isPlain).toBe(true);
    isColoringOff.mockReturnValue(false);
    editor.recolor();
    expect(editor.isPlain).toBe(false);
    expect(host.highlight).toHaveBeenCalledWith("a = 1\n");
    isColoringOff.mockReturnValue(true);
    type("a = 12\n");
    vi.advanceTimersByTime(PAUSE);
    expect(editor.isPlain).toBe(true);
  });

  it("AT-CED-60 (INV-130 (8), INV-127 (4)) should give plainReason \"slow\" while the host turns the colors off, a line that stands off or not, and \"longLine\" once it allows them", () => {
    const checkGapOverLimit = vi.spyOn(CaretGapMeter.prototype, "checkGapOverLimit").mockReturnValue(true);
    const isColoringOff = vi.fn((_text: string) => true);
    Object.assign(host, { isColoringOff });
    const long = "y".repeat(CONFIG.codeEdit.snapLineChars + 1);
    start(long);
    expect([editor.plainReason, body().classList.contains("code-edit-plain"), checkGapOverLimit.mock.calls.length]).toEqual(["slow", true, 0]);
    isColoringOff.mockReturnValue(false);
    editor.recolor();
    expect(editor.plainReason).toBe("longLine");
    checkGapOverLimit.mockReturnValue(false);
    isColoringOff.mockReturnValue(true);
    editor.recolor();
    expect(editor.plainReason).toBe("slow");
    isColoringOff.mockReturnValue(false);
    editor.recolor();
    expect([editor.plainReason, body().classList.contains("code-edit-plain")]).toEqual([null, false]);
  });

  it("AT-CED-61 (INV-86 (4)) should do the pause's work and tell that typing stopped, once, on recolor() while a typing pause waits, and tell nothing with no pause waiting", () => {
    vi.useFakeTimers();
    start("abc");
    type("abcd");
    type("abc");
    editor.recolor();
    expect(host.onTextSettled).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(PAUSE * 2);
    expect(host.onTextSettled).toHaveBeenCalledTimes(1);
    editor.recolor();
    expect(host.onTextSettled).toHaveBeenCalledTimes(1);
  });

  it("AT-CED-06 should return the edited text on stop, take the editor out of the preview and fire no pause after", () => {
    vi.useFakeTimers();
    start("a");
    type("ab");
    expect(editor.stop()).toBe("ab");
    expect(preview.querySelector("#codeEditBody")).toBeNull();
    expect([editor.isActive(), editor.text()]).toEqual([false, ""]);
    vi.advanceTimersByTime(PAUSE * 2);
    expect(host.onTextSettled).not.toHaveBeenCalled();
  });

  it("AT-CED-07 should keep the plain text in the layer when highlight.js is not there (null)", () => {
    vi.useFakeTimers();
    host.highlight.mockReturnValue(null);
    start("a<");
    expect(layer().innerHTML).toBe(lineHtml("a&lt;"));
    type("a<b");
    expect(layer().innerHTML).toBe(lineHtml("a&lt;b"));
    vi.advanceTimersByTime(PAUSE);
    expect(layer().innerHTML).toBe(lineHtml("a&lt;b"));
  });
});

describe("CodeEditor: keys (INV-87, INV-92)", () => {
  it("AT-CED-08 should indent / outdent the selected lines by the file's unit (2 spaces here) on Tab / Shift+Tab, one undo step each", () => {
    start("{\n  a\nb\n}");
    const ta = input() as HTMLTextAreaElement;
    ta.setSelectionRange(6, 9); // Why: Offsets 6 to 9 select "b\n}".
    const e = keydown(ta, "Tab");
    expect(e.defaultPrevented).toBe(true);
    expect(ta.value).toBe("{\n  a\n  b\n  }");
    expect(host.onTextChanged).toHaveBeenLastCalledWith("{\n  a\n  b\n  }");
    expect(keydown(ta, "Tab", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(ta.value).toBe("{\n  a\nb\n}");
    editor.undo();
    expect(ta.value).toBe("{\n  a\n  b\n  }");
    editor.undo();
    expect(ta.value).toBe("{\n  a\nb\n}");
    expect(editor.canUndo()).toBe(false);
  });

  it("AT-CED-09 should carry the line's indent to the new line on Enter, as typing", () => {
    start("    x");
    const ta = input() as HTMLTextAreaElement;
    ta.setSelectionRange(5, 5);
    const e = keydown(ta, "Enter");
    expect(e.defaultPrevented).toBe(true);
    expect([ta.value, ta.selectionStart]).toEqual(["    x\n    ", 10]);
    expect(host.onTextChanged).toHaveBeenLastCalledWith("    x\n    ");
    expect(layer().textContent).toBe("    x\n    \n"); // Why: The new line is in the layer at once, and the gutter is written when typing stops.
  });

  it("AT-CED-10 should leave Shift+Enter and Enter with a modifier to the browser", () => {
    start("x");
    expect(keydown(input(), "Enter", { shiftKey: true }).defaultPrevented).toBe(false);
    expect(keydown(input(), "Enter", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(input().value).toBe("x");
  });

  it("AT-CED-11 should take the focus out of the textarea on Esc, and keep edit mode", () => {
    start("x");
    const e = keydown(input(), "Escape");
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).not.toBe(input());
    expect(editor.isActive()).toBe(true);
  });

  it("AT-CED-12 should not take keys during IME composition", () => {
    start("x");
    expect(keydown(input(), "Tab", { isComposing: true }).defaultPrevented).toBe(false);
    expect(keydown(input(), "Enter", { keyCode: 229 }).defaultPrevented).toBe(false);
    expect(input().value).toBe("x");
  });

  it("AT-CED-13 should fold with Ctrl+Shift+[ and unfold with Ctrl+Shift+] by key place, not take them when the file cannot fold, and leave Ctrl+Left to the browser", () => {
    start("{}");
    const ta = input();
    expect(keydown(ta, "{", { code: "BracketLeft", ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    expect(keydown(ta, "}", { code: "BracketRight", ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    expect(host.onFold.mock.calls).toEqual([["fold"], ["unfold"]]);
    expect(keydown(ta, "ArrowLeft", { ctrlKey: true }).defaultPrevented).toBe(false);
    host.canFold.mockReturnValue(false);
    expect(keydown(ta, "{", { code: "BracketLeft", ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    expect(host.onFold).toHaveBeenCalledTimes(2);
  });

  it("AT-CED-14 should fold and unfold with Cmd+Option+[ / ] on Mac, and not take Ctrl+Shift+[", () => {
    start("{}", { isApple: true });
    const ta = input();
    expect(keydown(ta, "[", { code: "BracketLeft", metaKey: true, altKey: true }).defaultPrevented).toBe(true);
    expect(keydown(ta, "]", { code: "BracketRight", metaKey: true, altKey: true }).defaultPrevented).toBe(true);
    expect(keydown(ta, "{", { code: "BracketLeft", ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    expect(host.onFold.mock.calls).toEqual([["fold"], ["unfold"]]);
  });

  it("AT-CED-15 should run its own Undo and Redo on primary+Z / primary+Shift+Z / Ctrl+Y", () => {
    start("a");
    type("ab");
    const ta = input();
    expect(keydown(ta, "z", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(ta.value).toBe("a");
    expect(keydown(ta, "z", { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    expect(ta.value).toBe("ab");
    keydown(ta, "z", { ctrlKey: true });
    expect(keydown(ta, "y", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(ta.value).toBe("ab");
    expect(host.onTextChanged).toHaveBeenLastCalledWith("ab");
  });

  it("AT-CED-16 should take Cmd+Z / Cmd+Shift+Z on Mac, and not Ctrl+Z and Cmd+Y", () => {
    start("a", { isApple: true });
    type("ab");
    const ta = input();
    expect(keydown(ta, "z", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(keydown(ta, "y", { metaKey: true }).defaultPrevented).toBe(false);
    expect(ta.value).toBe("ab");
    keydown(ta, "z", { metaKey: true });
    expect(ta.value).toBe("a");
    keydown(ta, "z", { metaKey: true, shiftKey: true });
    expect(ta.value).toBe("ab");
  });

  it("AT-CED-17 should replace the browser's Undo (beforeinput historyUndo / historyRedo) by its own", () => {
    start("a");
    type("ab");
    const undo = new InputEvent("beforeinput", { inputType: "historyUndo", cancelable: true, bubbles: true });
    input().dispatchEvent(undo);
    expect([undo.defaultPrevented, input().value]).toEqual([true, "a"]);
    const redo = new InputEvent("beforeinput", { inputType: "historyRedo", cancelable: true, bubbles: true });
    input().dispatchEvent(redo);
    expect([redo.defaultPrevented, input().value]).toEqual([true, "ab"]);
  });
});

describe("CodeEditor: Undo steps (INV-88)", () => {
  it("AT-CED-18 should keep typing one step until it pauses for undoPauseMs", () => {
    start("");
    type("a");
    clock += CONFIG.codeEdit.undoPauseMs - 1;
    type("ab");
    clock += CONFIG.codeEdit.undoPauseMs;
    type("abc");
    editor.undo();
    expect(input().value).toBe("ab");
    editor.undo();
    expect(input().value).toBe("");
    expect(editor.canUndo()).toBe(false);
  });

  it("AT-CED-19 should end the typing step on a caret move (arrow key, press in the textarea, a selection made)", () => {
    start("");
    type("a");
    keydown(input(), "ArrowLeft");
    type("ba", 1);
    input().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    type("bac");
    editor.select(0, 0);
    type("xbac", 1);
    const seen = [];
    while (editor.undo()) seen.push(input().value);
    expect(seen).toEqual(["bac", "ba", "a", ""]);
  });

  it("AT-CED-20 should make setText one step, and put the text and the selection of that moment back on Undo (M2)", () => {
    start("abc");
    input().setSelectionRange(1, 2);
    editor.setText("aXc", 1, 2);
    expect(input().value).toBe("aXc");
    editor.undo();
    expect([input().value, input().selectionStart, input().selectionEnd]).toEqual(["abc", 1, 2]);
    editor.redo();
    expect([input().value, input().selectionStart, input().selectionEnd]).toEqual(["aXc", 1, 2]);
  });
});

describe("CodeEditor: Undo puts the selection back (INV-88 (3)), held keys (INV-14 (2), INV-87 (4)), the Mac fold key (INV-87 (5)); review M2, L18, L23", () => {
  it("AT-CED-25 should put the caret where typing began, not at the file's start, on Undo of typing where the caret was put", () => {
    start("one\ntwo\nthree\n");
    const ta = input() as HTMLTextAreaElement;
    ta.setSelectionRange(8, 8); // Why: A press moves the caret to offset 8, on "three".
    ta.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    type("one\ntwo\nXthree\n", 9);
    type("one\ntwo\nXYthree\n", 10);
    editor.undo();
    expect([ta.value, ta.selectionStart, ta.selectionEnd]).toEqual(["one\ntwo\nthree\n", 8, 8]);
    editor.redo();
    expect([ta.value, ta.selectionStart]).toEqual(["one\ntwo\nXYthree\n", 10]);
  });

  it("AT-CED-26 should act once on a held Undo / Redo key (its repeats are taken but do nothing), as the shortcuts outside the editor", () => {
    start("a");
    type("ab");
    clock += CONFIG.codeEdit.undoPauseMs;
    type("abc");
    const ta = input();
    expect(keydown(ta, "z", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(ta.value).toBe("ab");
    expect(keydown(ta, "z", { ctrlKey: true, repeat: true }).defaultPrevented).toBe(true);
    expect(ta.value).toBe("ab");
    keydown(ta, "z", { ctrlKey: true });
    expect(keydown(ta, "y", { ctrlKey: true, repeat: true }).defaultPrevented).toBe(true);
    expect(ta.value).toBe("a");
  });

  it("AT-CED-27 should not take Cmd+Option+Shift+[ as a fold key on Mac (Shift is not held for it)", () => {
    start("{}", { isApple: true });
    expect(keydown(input(), "{", { code: "BracketLeft", metaKey: true, altKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    expect(host.onFold).not.toHaveBeenCalled();
  });

  it("AT-CED-28 should turn Undo off once typing that changed nothing stops (L17)", () => {
    vi.useFakeTimers();
    start("a");
    type("ab");
    type("a", 1);
    expect(editor.canUndo()).toBe(true);
    vi.advanceTimersByTime(PAUSE);
    expect(editor.canUndo()).toBe(false);
  });
});

describe("CodeEditor: behaviour of the spec without a test before (INV-85 (2), INV-87 (5); review L22)", () => {
  it("AT-CED-31 INV-85 (2): should start editing with the caret at the start of the first line shown at the preview's top", () => {
    editor = new CodeEditor(preview, host);
    history.reset("l0\nl1\nl2\nl3\nl4\n", 0, 0);
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ paddingTop: "8px", lineHeight: "20px" } as unknown as CSSStyleDeclaration);
    vi.spyOn(preview, "getBoundingClientRect").mockReturnValue({ top: 0 } as unknown as DOMRect);
    vi.spyOn(HTMLTextAreaElement.prototype, "getBoundingClientRect").mockReturnValue({ top: -48 } as unknown as DOMRect); // Why: A top of -48 is 2 lines scrolled up.
    editor.start("l0\nl1\nl2\nl3\nl4\n", history);
    expect([input().selectionStart, input().selectionEnd]).toEqual([6, 6]);
    expect(document.activeElement).toBe(input());
  });

  it("AT-JWC-51 should use the existing first shown line calculation for small JSON under zoom", () => {
    const text = "[\n0,\n1,\n2\n]\n";
    editor = new CodeEditor(preview, { ...host, isJson: () => true });
    history.reset(text, 0, 0);
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ paddingTop: "8px", lineHeight: "20px" } as CSSStyleDeclaration);
    vi.spyOn(preview, "getBoundingClientRect").mockReturnValue({ top: 0 } as DOMRect);
    vi.spyOn(HTMLTextAreaElement.prototype, "offsetHeight", "get").mockReturnValue(120);
    vi.spyOn(HTMLTextAreaElement.prototype, "getBoundingClientRect").mockReturnValue({ top: -48, height: 240 } as DOMRect);
    editor.start(text, history);
    expect([input().selectionStart, input().selectionEnd]).toEqual([5, 5]);
  });

  it("AT-CED-32 INV-87 (5): should take a held fold key in the editor and fold once", () => {
    start("{}");
    keydown(input(), "{", { code: "BracketLeft", ctrlKey: true, shiftKey: true });
    expect(keydown(input(), "{", { code: "BracketLeft", ctrlKey: true, shiftKey: true, repeat: true }).defaultPrevented).toBe(true);
    expect(host.onFold.mock.calls).toEqual([["fold"]]);
  });
});

describe("CodeEditor: the size while typing (INV-85 (1), INV-86; review M1)", () => {
  it("AT-CED-29 should grow the stack to the text of a textarea that scrolled itself, unscroll it and scroll the page where the caret went past the window", () => {
    start("a\nb");
    const ta = input() as Element;
    Object.defineProperty(ta, "scrollHeight", { configurable: true, value: 500 });
    vi.spyOn(ta, "getBoundingClientRect").mockReturnValue({ top: 0, left: 0, right: 100, bottom: window.innerHeight, width: 100, height: window.innerHeight } as unknown as DOMRect);
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    const scrolled = { top: 40, left: 0 };
    Object.defineProperty(ta, "scrollTop", { configurable: true, get: () => scrolled.top, set: (v) => (scrolled.top = v) });
    Object.defineProperty(ta, "scrollLeft", { configurable: true, get: () => scrolled.left, set: (v) => (scrolled.left = v) });
    ta.dispatchEvent(new Event("scroll"));
    expect([ta.scrollTop, ta.scrollLeft]).toEqual([0, 0]);
    expect((ta.parentElement as HTMLElement).style.minHeight).toBe("564px");
    expect(scrollBy).toHaveBeenCalledWith(0, 40);
  });

  it("AT-CED-30 should take the view's lines away from the last up on start (WebKit: linear, not quadratic) (M1)", () => {
    preview.innerHTML = '<div id="codeViewBody"><span class="code-line">1</span><span class="code-line">2</span><span class="code-line">3</span></div>';
    const viewBody = preview.firstChild;
    const removed: (string | null)[] = [];
    const original = Element.prototype.remove;
    vi.spyOn(Element.prototype, "remove").mockImplementation(function (this: Element) {
      if (this.parentNode === viewBody) removed.push(this.textContent);
      return original.call(this);
    });
    start("x");
    expect(removed).toEqual(["3", "2", "1"]);
    expect(preview.querySelector("#codeViewBody")).toBeNull();
  });
});

describe("CodeEditor: places (INV-80, INV-91)", () => {
  it("AT-CED-21 should move the selection, not the focus, with select and moveCaretToLine", () => {
    start("a\nbc\nd");
    input().blur();
    editor.select(2, 4);
    expect([input().selectionStart, input().selectionEnd, document.activeElement === input()]).toEqual([2, 4, false]);
    editor.moveCaretToLine(2);
    expect([input().selectionStart, input().selectionEnd]).toEqual([5, 5]);
    editor.moveCaretToLine(9);
    expect(input().selectionStart).toBe(6);
  });

  it("AT-CED-22 should give in linePlace / placeOf the textarea and the line's top below it (top padding + line x line height)", () => {
    start("a\nbc\nd");
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ paddingTop: "8px", lineHeight: "20.8px" } as unknown as CSSStyleDeclaration);
    expect(editor.linePlace(2)).toEqual({ element: input(), offset: 8 + 2 * 20.8, heightPx: 20.8 });
    expect(editor.placeOf(3)).toEqual({ element: input(), offset: 8 + 20.8, heightPx: 20.8 });
  });

  it("AT-CED-62 (INV-80 (5)) should take in linePlace the line's top from the gutter, whose lines the browser rounds as the textarea's, at any zoom, and without it from the line height", () => {
    const text = "\n".repeat(1200);
    start(text);
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ paddingTop: "8px", lineHeight: "20.8px" } as unknown as CSSStyleDeclaration);
    const offsetOf = (line: number) => (editor.linePlace(line) as { offset: number }).offset;
    expect(offsetOf(1000)).toBe(8 + 1000 * 20.8);
    const zoom = 1.5;
    const pitch = 20.75; // Why: a browser's own rounding of 20.8 px
    vi.spyOn(gutter() as HTMLElement, "offsetHeight", "get").mockReturnValue(1000);
    vi.spyOn(gutter(), "getBoundingClientRect").mockReturnValue({ height: 1000 * zoom } as DOMRect);
    const read: string[] = [];
    Range.prototype.getBoundingClientRect = function (this: Range) {
      const before = (this.startContainer as Text).data.slice(0, this.startOffset);
      read.push((this.startContainer as Text).data.slice(this.startOffset).split("\n")[0]);
      return { top: (100 + (before.split("\n").length - 1) * pitch) * zoom } as DOMRect;
    };
    try {
      for (const line of [0, 1, 8, 9, 10, 98, 99, 100, 999, 1000, 1200]) {
        read.length = 0;
        expect(offsetOf(line)).toBeCloseTo(8 + line * pitch, 6);
        expect(read.at(-1)).toBe(String(line + 1)); // Why: from the number's first digit, whatever the digits before
      }
      expect(offsetOf(1201)).toBe(8 + 1201 * 20.8); // Why: the gutter has no such line before the pause
    } finally {
      delete (Range.prototype as Partial<Range>).getBoundingClientRect;
    }
  });

  it("AT-CED-64 (INV-85 (2)) should find on start the first line shown among many from one reading of the gutter's size and of its first line", () => {
    const text = "\n".repeat(1200);
    let sizes = 0;
    let firstLines = 0;
    const isGutter = (el: Element) => el.classList.contains("code-edit-gutter");
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ paddingTop: "8px", lineHeight: "21px" } as unknown as CSSStyleDeclaration);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      if (!isGutter(this)) return 0;
      sizes++;
      return 1000;
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return { top: this.matches("textarea") ? -8 - 500 * 20 : 0, height: isGutter(this) ? 1000 : 0 } as DOMRect; // Why: 500 lines of 20 px are scrolled up.
    });
    Range.prototype.getBoundingClientRect = function (this: Range) {
      if (this.startOffset === 0) firstLines++;
      return { top: ((this.startContainer as Text).data.slice(0, this.startOffset).split("\n").length - 1) * 20 } as DOMRect;
    };
    try {
      start(text);
      expect([input().selectionStart, sizes, firstLines]).toEqual([500, 1, 1]);
    } finally {
      delete (Range.prototype as Partial<Range>).getBoundingClientRect;
    }
  });

  describe("AT-CED-66 (INV-85 (1-k)) blocks of the layer where a browser adds up the rounding of the lines' heights", () => {
    const PITCH = 20.75;
    const ZOOM = 1.15;
    const FLAT = 3000; // Summary: The value shall be the line from which each line of one long text stands 0.25 px lower than its pitch says.
    const extra = (line: number) => Math.max(0, line - FLAT) * 0.25;
    let blockReads = 0;

    /**
     * Summary: The function shall lay the gutter out as one long text and the layer as blocks.
     * Why: jsdom has no layout.
     */
    function layOut() {
      const size = CONFIG.codeEdit.layerBlockLines;
      blockReads = 0;
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1000);
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        if (!this.classList.contains("code-edit-block")) return { top: 0, height: 1000 * ZOOM } as DOMRect;
        blockReads++;
        const top = lineNodes().indexOf(this) * size * PITCH + (parseFloat((this as HTMLElement).style.top) || 0);
        return { top: top * ZOOM, height: size * PITCH * ZOOM } as DOMRect;
      });
      Range.prototype.getBoundingClientRect = function (this: Range) {
        const line = (this.startContainer as Text).data.slice(0, this.startOffset).split("\n").length - 1;
        return { top: (line * PITCH + extra(line)) * ZOOM } as DOMRect;
      };
    }
    afterEach(() => void delete (Range.prototype as Partial<Range>).getBoundingClientRect);

    /** Summary: The function shall return how far the middle line of each block stands off the same line of the gutter. */
    const off = () =>
      lineNodes().map((el, i) => {
        const size = CONFIG.codeEdit.layerBlockLines;
        return (parseFloat((el as HTMLElement).style.top) || 0) - extra(i * size + size / 2);
      });

    it("AT-CED-66a should put each block at its lines of the textarea, on start and again after a zoom", () => {
      vi.useFakeTimers();
      layOut();
      start("\n".repeat(CONFIG.codeEdit.layerBlockLines * 64 - 1));
      expect(lineNodes()).toHaveLength(64);
      expect(Math.max(...off().map(Math.abs))).toBeLessThan(1);
      expect(lineNodes()[10].getAttribute("style") ?? "").toBe("");
      const reads = blockReads;
      expect(reads).toBeLessThan(32); // Why: Each reading takes WebKit milliseconds, so half of the 64 blocks are too many.
      window.dispatchEvent(new Event("resize"));
      vi.advanceTimersByTime(PAUSE);
      expect(blockReads).toBeGreaterThan(reads);
      expect(Math.max(...off().map(Math.abs))).toBeLessThan(1);
    });

    it("AT-CED-66c should read three blocks and move none when no line is off", () => {
      layOut();
      start("\n".repeat(CONFIG.codeEdit.layerBlockLines * 40 - 1));
      expect(blockReads).toBe(3);
      expect(lineNodes().filter((el) => el.hasAttribute("style"))).toEqual([]);
    });

    it("AT-CED-66b should keep a block that a key cuts in two where it was, and measure no block of a text of 2,499 lines", () => {
      vi.useFakeTimers();
      layOut();
      const lines = CONFIG.codeEdit.layerBlockLines * 64;
      start("\n".repeat(lines - 1));
      const { top } = (lineNodes()[63] as HTMLElement).style;
      expect(top).not.toBe("");
      type("\n".repeat(lines), lines);
      expect(lineNodes().slice(63).map((el) => (el as HTMLElement).style.top)).toEqual([top, top]);
      editor.stop();
      blockReads = 0;
      start("\n".repeat(2498));
      expect(blockReads).toBe(0);
    });
  });

  describe("AT-CED-63 (INV-80 (5), INV-86 (2)) the Search's match in a text too long for colors: alone in the empty layer", () => {
    const big = "x = 1;\n".repeat(CONFIG.codeEdit.highlightMaxChars / 4);
    const found = (text: string, word: string) => editor.rangeOf(text.indexOf(word), text.indexOf(word) + word.length) as Range;
    const match = () => layer().querySelector(".code-edit-match") as HTMLElement;

    beforeEach(() => {
      vi.useFakeTimers();
      const computed = window.getComputedStyle;
      vi.spyOn(window, "getComputedStyle").mockImplementation((el) => (el === input() ? ({ paddingTop: "8px", lineHeight: "20px" } as CSSStyleDeclaration) : computed(el)));
    });

    it("(a) should show its line from the start up to it, at the line's height, escaped, and let the next match take its place", () => {
      const text = `${big}\ta <b>Z</b>\n${big}Y`;
      start(text);
      expect([editor.plainReason, layer().textContent]).toEqual(["length", ""]);
      expect(found(text, "<b>Z").toString()).toBe("<b>Z");
      const line = text.slice(0, text.indexOf("<b>")).split("\n").length - 1;
      expect([layer().textContent, layer().querySelector("b"), match().style.top, match().style.textIndent]).toEqual(["\ta <b>Z", null, `${8 + line * 20}px`, ""]);
      expect(found(text, "Y").toString()).toBe("Y");
      expect([layer().childElementCount, layer().textContent]).toEqual([1, "Y"]);
    });

    it("(b) should show the match alone, at the place measured for the caret, far along a long line", () => {
      const place = vi.spyOn(CaretGapMeter.prototype, "caretPlacePx").mockReturnValue(1234.5);
      const before = "y".repeat(CONFIG.codeEdit.highlightMaxChars);
      const text = `ab\n${before}Z1${before}`;
      start(text);
      expect(found(text, "Z1").toString()).toBe("Z1");
      expect(place.mock.calls).toEqual([[before]]);
      expect([layer().textContent, match().style.textIndent, match().style.top]).toEqual(["Z1", "1234.5px", "28px"]);
    });

    it("(c) should hide it on a key and give no range until the pause, which empties the layer, and then put the next match again", () => {
      const text = `${big}Z`;
      start(text);
      found(text, "Z");
      type(`${text}Z`);
      expect([body().classList.contains("code-edit-typing"), editor.rangeOf(0, 1)]).toEqual([true, null]);
      vi.advanceTimersByTime(PAUSE);
      expect([body().classList.contains("code-edit-typing"), layer().textContent]).toEqual([false, ""]);
      expect(found(`${text}Z`, "ZZ").toString()).toBe("ZZ");
    });

    it("(d) should hold only as much as a colored layer holds for a match over the whole text", () => {
      const text = big + big;
      start(text);
      const range = editor.rangeOf(0, text.length) as Range;
      expect(range.toString()).toBe(text.slice(0, CONFIG.codeEdit.highlightMaxChars));
      expect(editor.rangeOf(text.length - 1, text.length + 1)).toBeNull();
    });

    it("(e) should write the whole text once for print, and after it the match with its range as before", () => {
      const text = `${big}Z`;
      start(text);
      const range = found(text, "Z");
      window.dispatchEvent(new Event("beforeprint"));
      expect([...layer().childNodes].filter((node) => node !== match()).map((node) => node.textContent)).toEqual([`${text}\n`]);
      window.dispatchEvent(new Event("afterprint"));
      expect([layer().textContent, range.toString(), range.startContainer.isConnected]).toEqual(["Z", "Z", true]);
    });

    it("(g) should move the match to its new place with its range on a zoom or a new window size, with the same reason, and tell the host of no change of the text", () => {
      let lineHeight = 20;
      let caretPx = 1000;
      vi.mocked(window.getComputedStyle).mockImplementation(() => ({ paddingTop: "8px", lineHeight: `${lineHeight}px` }) as CSSStyleDeclaration);
      vi.spyOn(CaretGapMeter.prototype, "caretPlacePx").mockImplementation(() => caretPx);
      vi.spyOn(CaretGapMeter.prototype, "checkGapOverLimit").mockReturnValue(false);
      const text = `ab\n${"y".repeat(CONFIG.codeEdit.highlightMaxChars)}Z1`;
      start(text);
      const range = found(text, "Z1");
      const line = match();
      const place = () => [line.style.top, line.style.textIndent];
      expect([place(), editor.plainReason]).toEqual([["28px", "1000px"], "length"]);
      lineHeight = 21;
      caretPx = 1010;
      window.dispatchEvent(new Event("resize"));
      vi.advanceTimersByTime(PAUSE);
      expect([place(), match() === line, range.toString(), host.onTextSettled.mock.calls.length]).toEqual([["29px", "1010px"], true, "Z1", 0]);
      expect(editor.plainReason).toBe("length");
      type(`${text}y`);
      vi.advanceTimersByTime(PAUSE);
      window.dispatchEvent(new Event("resize"));
      vi.advanceTimersByTime(PAUSE);
      expect(layer().textContent).toBe("");
    });

    it("(f) should do the same where the colors are off for their time (INV-127 (4))", () => {
      Object.assign(host, { isColoringOff: () => true });
      start("ab\ncZ");
      expect([editor.plainReason, (editor.rangeOf(4, 5) as Range).toString(), layer().textContent]).toEqual(["slow", "Z", "cZ"]);
    });
  });

  it("AT-CED-23 should give from rangeOf a range over the colored layer's text of the same offsets", () => {
    host.highlight.mockImplementation((text) => `<span class="k">${escapeHtml(text.slice(0, 3))}</span>${escapeHtml(text.slice(3))}`);
    start('abc "de" f');
    const range = editor.rangeOf(2, 7) as Range;
    expect(range.toString()).toBe('c "de');
    expect((range.startContainer.parentElement as HTMLElement).className).toBe("k");
  });
});

describe("CodeEditor: performance (INV-86, G10; review M1; count-based, L7)", () => {
  it("AT-CED-24 should write no layer or gutter, read no layout or (but at a step's start) selection, count no lines and compare nothing on a key on a 5 MB text", () => {
    vi.useFakeTimers();
    const line = "0123456789".repeat(5) + "\n";
    const text = line.repeat(Math.ceil((5 * 1024 * 1024) / line.length));
    start(text);
    expect(host.highlight).not.toHaveBeenCalled(); // Why: The text is over highlightMaxChars.
    const layerNode = layer().firstChild;
    const gutterNode = gutter().firstChild;
    const reads = (["scrollTop", "scrollLeft", "scrollWidth", "scrollHeight", "clientWidth", "clientHeight"] as const).map((name) =>
      vi.spyOn(Element.prototype, name, "get"),
    );
    const rects = vi.spyOn(Element.prototype, "getBoundingClientRect");
    // Why: In WebKit reading the selection costs time growing with the text, so only the key that begins a step reads it.
    const selectionReads = (["selectionStart", "selectionEnd"] as const).map((name) => vi.spyOn(HTMLTextAreaElement.prototype, name, "get"));
    const styles = vi.spyOn(window, "getComputedStyle");
    // Why: Only string work on the whole text (longer than any piece typed) is counted, and jsdom's own short strings are left out.
    const wholeTextCalls: string[] = [];
    let recording = false;
    for (const name of ["indexOf", "lastIndexOf", "charCodeAt", "split", "slice", "localeCompare"]) {
      const strings = String.prototype as unknown as Record<string, (this: string, ...args: unknown[]) => unknown>;
      const original = strings[name];
      vi.spyOn(strings, name).mockImplementation(function (this: string, ...args: unknown[]) {
        if (recording && this.length > 1000) wholeTextCalls.push(name);
        return original.apply(this, args);
      });
    }
    for (const ch of "ab\nc") {
      const ta = input() as HTMLTextAreaElement;
      const at = ta.value.length;
      recording = true; // Why: Only the editor's handlers are recorded, as the browser's own edit is setRangeText here.
      ta.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: ch, bubbles: true, cancelable: true }));
      recording = false;
      ta.setRangeText(ch, at, at, "end");
      recording = true;
      ta.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: ch, bubbles: true }));
      recording = false;
    }
    expect([layer().firstChild, gutter().firstChild]).toEqual([layerNode, gutterNode]);
    for (const read of reads) expect(read).not.toHaveBeenCalled();
    expect([rects.mock.calls.length, styles.mock.calls.length]).toEqual([0, 0]);
    expect(wholeTextCalls).toEqual([]);
    expect(host.onTextChanged).toHaveBeenCalledTimes(4);
    expect(selectionReads.map((read) => read.mock.calls.length)).toEqual([1, 1]);
    expect(extraLines()).toBe("1");
  });
});

describe("CodeEditor: operations, Undo and Redo write only the changed part (INV-86, INV-87 (1), INV-88; review N1, count-based)", () => {
  // Why: These are about 5 MB of short lines, over highlightMaxChars (plain).
  const bigText = () => "function f(a) {\n  return a + 1;\n}\n".repeat(150000);

  it("AT-CED-33 (INV-87 (1), INV-88) should never assign the whole value or work on the whole text, and should write only the touched lines by setRangeText, on Tab, Shift+Tab on lines, Undo and Redo on a 5 MB text (N1)", () => {
    vi.useFakeTimers();
    const text = bigText();
    start(text);
    const ta = input() as HTMLTextAreaElement;
    const at = text.indexOf("\n", text.length / 2) + 1; // Why: This is a line's start in the middle.
    const end = text.indexOf("\n", at + 40); // Why: Three lines are touched.
    ta.setSelectionRange(at, end);
    const work = watchWholeTextWork(); // Why: This watch comes first, so that the spy below is the one it puts on setRangeText.
    const writes = vi.spyOn(HTMLTextAreaElement.prototype, "setRangeText");
    work.start();
    keydown(ta, "Tab");
    const indented = input().value;
    keydown(ta, "Tab", { shiftKey: true });
    const outdented = input().value;
    editor.undo();
    const undone = input().value;
    editor.redo();
    work.stop();
    expect(work.calls).toEqual([]);
    expect(work.valueWrites).toBe(0);
    const lines = text.slice(at, end);
    const deeper = "  " + lines.replace(/\n/g, "\n  ");
    expect(writes.mock.calls.map(([inserted, from, to]) => [inserted, from, to])).toEqual([
      [deeper, at, end],
      [lines, at, at + deeper.length],
      [deeper, at, at + lines.length],
      [lines, at, at + deeper.length],
    ]);
    expect([indented.length, outdented === text, undone.length, input().value === text]).toEqual([text.length + deeper.length - lines.length, true, indented.length, true]);
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([at, end]);
    expect(host.onTextChanged).toHaveBeenCalledTimes(4);
    expect(body().classList.contains("code-edit-typing")).toBe(true); // Why: The layer and the gutter follow at the pause.
  });

  it("AT-CED-34 (INV-80 (5), INV-88) should write only the part that changed, found by block comparison, on setText (a replace, a fold) on a 5 MB text, and write it back on Undo (N1)", () => {
    vi.useFakeTimers();
    const text = bigText();
    start(text);
    const at = text.length - 1000;
    const replaced = text.slice(0, at) + "return b;" + text.slice(at + 9);
    const writes = vi.spyOn(HTMLTextAreaElement.prototype, "setRangeText");
    const reads = vi.spyOn(String.prototype, "charCodeAt");
    const valueWrites = vi.spyOn(HTMLTextAreaElement.prototype, "value", "set");
    editor.setText(replaced, at, at);
    editor.undo();
    expect(valueWrites).not.toHaveBeenCalled();
    expect(reads.mock.calls.length).toBeLessThan(2000); // Why: A comparison char by char would read about 2 x 5,000,000.
    const changed = writes.mock.calls.map(([inserted, from, to]) => [inserted, from, to]);
    expect(changed).toHaveLength(2);
    expect((changed[0][2] as number) - (changed[0][1] as number)).toBeLessThan(20);
    expect(input().value === text).toBe(true);
    expect([input().selectionStart, input().selectionEnd]).toEqual([0, 0]); // Why: This is the selection before the operation.
  });

  it("AT-CED-35 (INV-86) should make room at once for the lines an operation adds when plain, and take that room back on its Undo (N1)", () => {
    const big = "x".repeat(CONFIG.codeEdit.highlightMaxChars) + "\na\nb";
    start(big);
    const ta = input() as HTMLTextAreaElement;
    ta.setSelectionRange(0, 0);
    editor.setText(big + "\nx\ny", 4, 4);
    expect(extraLines()).toBe("2");
    editor.undo();
    expect(extraLines()).toBe("0");
    type(big + "\n");
    expect(extraLines()).toBe("1");
  });

  it("AT-CED-36 (INV-88 (1)(3)) should end the typing step with the selection before an operation right after typing, so that Redo of the typing puts the caret where typing left it (N1)", () => {
    start("x\ny");
    editor.select(1, 1);
    type("xa\ny", 2);
    keydown(input(), "Tab"); // Why: Tab makes the line one unit (4 spaces) deeper, and the caret moves with its text.
    expect([input().value, input().selectionStart]).toEqual(["    xa\ny", 6]);
    editor.undo();
    expect([input().value, input().selectionStart]).toEqual(["xa\ny", 2]);
    editor.undo();
    expect([input().value, input().selectionStart]).toEqual(["x\ny", 1]);
    editor.redo();
    expect([input().value, input().selectionStart, input().selectionEnd]).toEqual(["xa\ny", 2, 2]);
  });
});

describe("CodeEditor: the layer follows each edit at once (INV-86, BI-26)", () => {
  // Why: With one line a block a test sees which lines a key writes (AT-CED-48 has blocks of 2 lines).
  const blockLines = CONFIG.codeEdit.layerBlockLines;
  beforeEach(() => {
    CONFIG.codeEdit.layerBlockLines = 1;
  });
  afterEach(() => {
    CONFIG.codeEdit.layerBlockLines = blockLines;
  });

  /** Why: The highlighter colors block comments, so a line inside one is told from a line outside. */
  const comments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, (m: string) => `<span class="hljs-comment">${m}</span>`);

  /** Why: jsdom has no CSS Custom Highlight API, so a stub keeps the ranges. */
  function stubHighlights() {
    vi.stubGlobal("StaticRange", undefined); // Why: the spans of a long line are the path without chunks
    vi.stubGlobal(
      "Highlight",
      class {
        declare ranges: Range[];

        constructor(...ranges: Range[]) {
          this.ranges = ranges;
        }

        [Symbol.iterator]() {
          return this.ranges[Symbol.iterator]();
        }
      },
    );
    vi.stubGlobal("CSS", { highlights: new Map() });
  }

  /** Summary: The function shall return the text under the composition's underline, or null when there is none. */
  const composingText = () => (CSS.highlights.get("grsmd-code-composing") as unknown as { ranges: Range[] } | undefined)?.ranges[0].toString() ?? null;

  /** Why: The browser makes this input without data (a paste): its own change, then the input event. */
  function paste(piece: string, at: number) {
    const ta = input() as HTMLTextAreaElement;
    ta.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromPaste", bubbles: true, cancelable: true }));
    ta.setRangeText(piece, at, at, "end");
    ta.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste", bubbles: true }));
  }

  /** Why: In an IME composition's update the composition's text replaces the one before it. */
  function compose(data: string, start: number, oldLength: number) {
    const ta = input() as HTMLTextAreaElement;
    ta.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertCompositionText", data, bubbles: true, cancelable: true }));
    ta.setRangeText(data, start, start + oldLength, "end");
    ta.dispatchEvent(new InputEvent("input", { inputType: "insertCompositionText", data, bubbles: true }));
  }

  it("AT-CED-38 should hold the new lines in the layer at once on Enter, Backspace over a line feed and a paste of lines, keep the lines around them the same nodes, and keep the layer's text the textarea's", () => {
    start("ab\ncd\nef");
    const [first, , last] = lineNodes();
    type("ab\nc\nd\nef", 5); // Why: This types Enter in the middle of "cd".
    expect([layer().textContent, lineNodes().length]).toEqual(["ab\nc\nd\nef\n", 4]);
    expect(lineNodes()[0] === first && lineNodes()[3] === last).toBe(true);
    type("ab\ncd\nef", 4); // Why: Backspace at the start of "d" joins the lines.
    expect([layer().textContent, lineNodes().length]).toEqual(["ab\ncd\nef\n", 3]);
    expect(lineNodes()[0] === first && lineNodes()[2] === last).toBe(true);
    paste("x\ny\n", 0);
    expect(layer().innerHTML).toBe(coloredLines("x\ny\nab\ncd\nef"));
    expect(lineNodes()[4] === last).toBe(true);
    expect(body().classList.contains("code-edit-typing")).toBe(false);
  });

  it("AT-CED-39 should keep a construct's colors on a line inside a construct of several lines (a block comment) while typed, color a line outside alone, and color them in context at the pause", () => {
    vi.useFakeTimers();
    host.highlight.mockImplementation(comments);
    start("/* a\nb */\nc");
    expect(layer().innerHTML).toBe(lineHtml('<span class="hljs-comment">/* a</span>', '<span class="hljs-comment">b */</span>', "c"));
    host.highlight.mockClear();
    type("/* a\nbx */\nc", 7);
    expect(host.highlight).not.toHaveBeenCalled();
    expect(lineNodes()[1].innerHTML).toBe('<span class="hljs-comment">bx */</span>\n');
    type("/* a\nbx */\nc /*d*/", 18);
    expect(host.highlight.mock.calls).toEqual([["c /*d*/"]]);
    expect(lineNodes()[2].innerHTML).toBe('c <span class="hljs-comment">/*d*/</span>\n');
    vi.advanceTimersByTime(PAUSE);
    expect(host.highlight).toHaveBeenLastCalledWith("/* a\nbx */\nc /*d*/");
  });

  it("AT-CED-40 should show IME composition text on the layer at once, the line colored whole (one highlight.js call), underline the composition by a CSS highlight over a pause during it and not at its end, and give an empty composition none", () => {
    vi.useFakeTimers();
    stubHighlights();
    host.highlight.mockImplementation((t: string) => t.split("\n").map(colored).join("\n")); // Why: No span goes over a line feed.
    start("x\nab");
    const ta = input() as HTMLTextAreaElement;
    ta.setSelectionRange(3, 3);
    ta.dispatchEvent(new CompositionEvent("compositionstart", { data: "", bubbles: true }));
    expect(composingText()).toBeNull();
    host.highlight.mockClear();
    compose("k", 3, 0);
    expect(host.highlight.mock.calls).toEqual([["akb"]]);
    expect(lineNodes()[1].innerHTML).toBe('<span class="hljs-string">akb</span>\n');
    expect(composingText()).toBe("k");
    compose("ka", 3, 1);
    expect([layer().textContent, composingText()]).toEqual(["x\nakab\n", "ka"]);
    expect(body().classList.contains("code-edit-typing")).toBe(false);
    vi.advanceTimersByTime(PAUSE); // Why: The whole layer is written again, so the underline is set again.
    expect(composingText()).toBe("ka");
    ta.dispatchEvent(new CompositionEvent("compositionend", { data: "ka", bubbles: true }));
    expect(composingText()).toBeNull();
    expect(layer().innerHTML).toBe(coloredLines("x\nakab"));
  });

  it("AT-CED-41 should let the layer follow the changed lines at once (no typing look) on Tab, Undo, Redo and an operation on a colored text, and keep the other lines the same nodes", () => {
    start("a\nb\nc");
    const [first, , last] = lineNodes();
    editor.select(2, 2);
    keydown(input(), "Tab");
    expect(layer().innerHTML).toBe(coloredLines("a\n    b\nc"));
    expect(lineNodes()[0] === first && lineNodes()[2] === last).toBe(true);
    editor.undo();
    expect(layer().innerHTML).toBe(coloredLines("a\nb\nc"));
    editor.redo();
    expect(layer().innerHTML).toBe(coloredLines("a\n    b\nc"));
    editor.setText("a\n    b\nc\nd\ne", 0, 0);
    expect([layer().innerHTML, lineNodes()[0] === first]).toEqual([coloredLines("a\n    b\nc\nd\ne"), true]);
    expect(body().classList.contains("code-edit-typing")).toBe(false);
  });

  it("AT-CED-42 should write an edit's characters into the colored text of a line over typedColorMaxChars (no highlight.js, the colors kept), the IME underline too, split it on Enter and join it on Backspace at the next line's start, and color it at the pause", () => {
    vi.useFakeTimers();
    stubHighlights();
    const long = "y".repeat(CONFIG.codeEdit.typedColorMaxChars + 10);
    start(long);
    host.highlight.mockClear();
    const middle = long.length / 2;
    const typed = long.slice(0, middle) + "ab" + long.slice(middle);
    type(typed, middle + 2);
    expect(host.highlight).not.toHaveBeenCalled();
    expect(layer().innerHTML).toBe(coloredLines(typed)); // Why: The typed characters are in the line's colored text.
    const backed = long.slice(0, middle) + "a" + long.slice(middle);
    type(backed, middle + 1); // Why: This types Backspace.
    expect(layer().innerHTML).toBe(coloredLines(backed));
    const ta = input() as HTMLTextAreaElement;
    ta.setSelectionRange(1, 1);
    ta.dispatchEvent(new CompositionEvent("compositionstart", { data: "", bubbles: true }));
    compose("k", 1, 0);
    expect([host.highlight.mock.calls.length, composingText()]).toEqual([0, "k"]);
    ta.dispatchEvent(new CompositionEvent("compositionend", { data: "k", bubbles: true }));
    const text = ta.value;
    const split = `${text.slice(0, 3)}\n${text.slice(3)}`;
    type(split, 4); // Why: Enter in the long line leaves two lines in the string's colored text.
    expect(host.highlight).not.toHaveBeenCalled();
    expect([layer().textContent, layer().querySelectorAll(".hljs-string").length]).toEqual([`${split}\n`, 1]);
    expect(editor.rangeOf(0, 1)).toBeNull(); // Why: This is still before the pause.
    type(text, 3); // Why: Backspace at the second line's start makes one line again.
    expect(host.highlight).not.toHaveBeenCalled();
    expect(layer().innerHTML).toBe(coloredLines(text));
    type(split, 4);
    vi.advanceTimersByTime(PAUSE);
    expect(host.highlight).toHaveBeenLastCalledWith(split);
    expect(layer().innerHTML).toBe(lineHtml(`<span class="hljs-string">${text.slice(0, 3)}</span>`, `<span class="hljs-string">${text.slice(3)}</span>`));
  });

  it("AT-CED-43 should let the layer leave (the typing look: the textarea's text shows) with room for the lines added on an edit that takes a colored text over highlightMaxChars, and be plain at the pause", () => {
    vi.useFakeTimers();
    start("a");
    const lines = CONFIG.codeEdit.highlightMaxChars / 2;
    const big = "a" + "x\n".repeat(lines);
    type(big);
    expect([body().classList.contains("code-edit-typing"), extraLines()]).toEqual([true, String(lines)]);
    const shown = layer().innerHTML;
    type(big + "z");
    expect(layer().innerHTML).toBe(shown);
    vi.advanceTimersByTime(PAUSE);
    expect([body().classList.contains("code-edit-plain"), body().classList.contains("code-edit-typing"), extraLines()]).toEqual([true, false, ""]);
  });

  it("AT-CED-44 should write one line of the layer, run highlight.js on that line only, write no gutter and read no layout or (but at a step's start) selection on a key on a colored text at the limit (48 KB)", () => {
    vi.useFakeTimers();
    const line = "const value = 1234567890; // a line of a big file\n";
    const text = line.repeat(Math.floor(CONFIG.codeEdit.highlightMaxChars / line.length));
    host.highlight.mockImplementation((t: string) => t.split("\n").map(colored).join("\n")); // Why: No span goes over a line feed.
    start(text);
    expect(body().classList.contains("code-edit-plain")).toBe(false);
    const nodes = lineNodes();
    const gutterNode = gutter().firstChild;
    host.highlight.mockClear();
    const reads = (["scrollTop", "scrollLeft", "scrollWidth", "scrollHeight", "clientWidth", "clientHeight"] as const).map((name) =>
      vi.spyOn(Element.prototype, name, "get"),
    );
    const rects = vi.spyOn(Element.prototype, "getBoundingClientRect");
    const styles = vi.spyOn(window, "getComputedStyle");
    const selectionReads = (["selectionStart", "selectionEnd"] as const).map((name) => vi.spyOn(HTMLTextAreaElement.prototype, name, "get"));
    const middle = text.indexOf("\n", text.length / 2) + 1;
    for (const [n, ch] of [..."ab"].entries()) {
      const ta = input() as HTMLTextAreaElement;
      ta.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: ch, bubbles: true, cancelable: true }));
      ta.setRangeText(ch, middle + n, middle + n, "end");
      ta.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: ch, bubbles: true }));
    }
    expect(host.highlight.mock.calls).toEqual([["a" + line.slice(0, -1)], ["ab" + line.slice(0, -1)]]);
    const replaced = lineNodes().filter((node, i) => node !== nodes[i]);
    expect([lineNodes().length, replaced.length]).toEqual([nodes.length, 0]); // Why: The same line element has its content written.
    expect(lineNodes()[middle / line.length].textContent).toBe("ab" + line);
    expect(layer().textContent).toBe(input().value + "\n");
    expect(gutter().firstChild).toBe(gutterNode);
    for (const read of reads) expect(read).not.toHaveBeenCalled();
    expect([rects.mock.calls.length, styles.mock.calls.length]).toEqual([0, 0]);
    expect(selectionReads.map((read) => read.mock.calls.length)).toEqual([1, 1]);
  });

  it("AT-CED-45 should color by highlight.js (in the sub-language) and wrap in that span a line inside a span that is not of text (an HTML file's <script> sub-language, parameters over lines), and not leave it plain", () => {
    // Why: highlight.js colors xml with the <script> body in a "language-javascript" span over its lines and parameters over two lines in a "hljs-params" span.
    const keywords = (text: string) => text.replace(/\blet\b/g, '<span class="hljs-keyword">let</span>');
    const xml = (text: string) =>
      keywords(text)
        .replace(/<script>([\s\S]*?)<\/script>/, (_m, body: string) => `&lt;script&gt;<span class="language-javascript">${body}</span>&lt;/script&gt;`)
        .replace(/\(([^)]*\n[^)]*)\)/, (_m, params: string) => `(<span class="hljs-params">${params}</span>)`);
    host.highlight.mockImplementation((text: string, language?: string | null) => (language === "javascript" ? keywords(text) : xml(text)));
    start("<script>\nlet a;\n</script>\nf(a,\nb)");
    host.highlight.mockClear();
    type("<script>\nlet ab;\n</script>\nf(a,\nb)", 15);
    expect(host.highlight.mock.calls).toEqual([["let ab;", "javascript"]]);
    expect(lineNodes()[1].innerHTML).toBe('<span class="language-javascript"><span class="hljs-keyword">let</span> ab;</span>\n');
    host.highlight.mockClear();
    type("<script>\nlet ab;\n</script>\nf(a,\nlet b)", 36);
    expect(host.highlight.mock.calls).toEqual([["let b)"]]); // Why: The file's language is used, in the parameters' span.
    expect(lineNodes()[4].innerHTML).toBe('<span class="hljs-params"><span class="hljs-keyword">let</span> b)</span>\n');
  });

  it("AT-CED-46 (INV-86 (d)) should hide the layer (the typing look) and give null from rangeOf until the pause writes it whole, when a line element is missing or the layer's text is not the one an operation changed", () => {
    vi.useFakeTimers();
    start("a\nb");
    (layer().lastElementChild as Element).remove(); // Why: The layer has lost a line.
    type("a\nbc");
    expect([body().classList.contains("code-edit-typing"), editor.rangeOf(0, 1)]).toEqual([true, null]);
    vi.advanceTimersByTime(PAUSE);
    expect([body().classList.contains("code-edit-typing"), (editor.rangeOf(0, 1) as Range).toString(), layer().textContent]).toEqual([false, "a", "a\nbc\n"]);
    input().value = "zz\nbc"; // Why: The value changes without an input event, so the layer holds another text.
    editor.setText("zz\nbcd", 6, 6);
    expect([body().classList.contains("code-edit-typing"), editor.rangeOf(0, 1)]).toEqual([true, null]);
    vi.advanceTimersByTime(PAUSE);
    expect([body().classList.contains("code-edit-typing"), layer().textContent]).toEqual([false, "zz\nbcd\n"]);
  });

  it("AT-CED-47 should read no selection and mark nothing on an IME composition in a plain text (over highlightMaxChars) (WebKit: the read takes time growing with the text)", () => {
    stubHighlights();
    const big = "x".repeat(CONFIG.codeEdit.highlightMaxChars) + "\n";
    start(big);
    const reads = (["selectionStart", "selectionEnd"] as const).map((name) => vi.spyOn(HTMLTextAreaElement.prototype, name, "get"));
    input().dispatchEvent(new CompositionEvent("compositionstart", { data: "", bubbles: true }));
    expect(reads.map((read) => read.mock.calls.length)).toEqual([0, 0]);
    compose("k", big.length, 0);
    expect(composingText()).toBeNull();
  });

  it("AT-CED-48 (INV-86 (a)) should write by a key only its block of layerBlockLines lines, write a block grown past the size as new blocks and an edit over several blocks as one, find the IME underline inside its block, and write the blocks anew at the pause", () => {
    vi.useFakeTimers();
    stubHighlights();
    CONFIG.codeEdit.layerBlockLines = 2;
    host.highlight.mockImplementation((t: string) => t.split("\n").map(colored).join("\n")); // Why: No span goes over a line feed.
    start("l0\nl1\nl2\nl3\nl4");
    const [b0, b1, b2] = lineNodes();
    expect(lineNodes().map((b) => b.textContent)).toEqual(["l0\nl1\n", "l2\nl3\n", "l4\n"]);
    type("l0\nl1\nl2x\nl3\nl4", 9);
    expect(lineNodes()).toEqual([b0, b1, b2]);
    expect(b1.innerHTML).toBe(`${colored("l2x")}\n${colored("l3")}\n`);
    type("l0\nl1\nl2x\n\nl3\nl4", 10); // Why: After Enter b1 has 3 lines, over the size.
    expect(lineNodes().map((b) => b.textContent)).toEqual(["l0\nl1\n", "l2x\n\n", "l3\n", "l4\n"]);
    expect(lineNodes()[0] === b0 && lineNodes()[3] === b2).toBe(true);
    type("l0\nl4", 3); // Why: A selection from l1 to l4's start is deleted, so four blocks are written as one.
    expect([lineNodes().length, lineNodes()[0] === b0, layer().textContent]).toEqual([1, false, "l0\nl4\n"]);
    expect(layer().innerHTML).toBe(lineHtml(colored("l0"), colored("l4")));
    input().setSelectionRange(5, 5);
    input().dispatchEvent(new CompositionEvent("compositionstart", { data: "", bubbles: true }));
    compose("ka", 5, 0); // Why: The composition is in the block's second line.
    expect(composingText()).toBe("ka");
    vi.advanceTimersByTime(PAUSE);
    expect([lineNodes().map((b) => b.textContent), composingText()]).toEqual([["l0\nl4ka\n"], "ka"]);
  });

  it("AT-CED-49 (INV-86 (b)) should write the block again from the long line's HTML on the layer on a key in the short line of a block holding a long line written into (its colors kept, no highlight.js on it)", () => {
    CONFIG.codeEdit.layerBlockLines = 2;
    host.highlight.mockImplementation((t: string) => t.split("\n").map(colored).join("\n")); // Why: No span goes over a line feed.
    const long = "y".repeat(CONFIG.codeEdit.typedColorMaxChars + 10);
    start(`${long}\nab`);
    type(`x${long}\nab`, 1);
    host.highlight.mockClear();
    type(`x${long}\nabc`, long.length + 5);
    expect(host.highlight.mock.calls).toEqual([["abc"]]);
    expect(layer().innerHTML).toBe(lineHtml(colored(`x${long}`), colored("abc")));
  });

  it("AT-CED-50 (INV-86 (b-1)(b-2)) should put a character typed at the start of a long line not first in its block into the line's colored text, not after the line feed before it, and join it on Backspace to the line before, across blocks too, with no highlight.js (review 2 finding 3)", () => {
    CONFIG.codeEdit.layerBlockLines = 2;
    host.highlight.mockImplementation((t: string) => t.split("\n").map(colored).join("\n")); // Why: No span goes over a line feed.
    const long = "y".repeat(CONFIG.codeEdit.typedColorMaxChars + 10);
    start(`ab\n${long}\ncd\n${long}`);
    host.highlight.mockClear();
    type(`ab\nz${long}\ncd\n${long}`, 4);
    expect(lineNodes()[0].innerHTML).toBe(`${colored("ab")}\n${colored(`z${long}`)}\n`); // Why: The character is in the string, not white.
    type(`ab\nz${long}cd\n${long}`, long.length + 4); // Why: Backspace at the start of the next block joins the blocks.
    expect(host.highlight).not.toHaveBeenCalled();
    expect([lineNodes().length, layer().textContent]).toEqual([1, `ab\nz${long}cd\n${long}\n`]);
    expect(lineNodes()[0].innerHTML).toBe(`${colored("ab")}\n${colored(`z${long}`)}${colored("cd")}\n${colored(long)}\n`);
  });

  it("AT-CED-51 (INV-86 (d)) should hide the layer (the typing look) and give null from rangeOf until the pause writes it whole, for a long line whose block holds no text node there (review 2 finding 2)", () => {
    vi.useFakeTimers();
    const long = "y".repeat(CONFIG.codeEdit.typedColorMaxChars + 10);
    start(long);
    lineNodes()[0].replaceChildren(); // Why: The layer has lost the line's text.
    type(`x${long}`, 1);
    expect([body().classList.contains("code-edit-typing"), editor.rangeOf(0, 1)]).toEqual([true, null]);
    vi.advanceTimersByTime(PAUSE);
    expect([body().classList.contains("code-edit-typing"), layer().textContent]).toEqual([false, `x${long}\n`]);
  });

  it("AT-CED-52 should take away the Search's marks with an end in the text nodes written by an edit into a long line's text, and keep marks elsewhere (review 2 finding 4)", () => {
    stubHighlights();
    host.highlight.mockImplementation((t: string) => t.split("\n").map(colored).join("\n")); // Why: No span goes over a line feed.
    const long = "y".repeat(CONFIG.codeEdit.typedColorMaxChars + 10);
    start(`${long}\nab`);
    const range = (node: ChildNode) => {
      const r = document.createRange();
      r.setStart(node, 0);
      r.setEnd(node, 1);
      return r;
    };
    const longText = (lineNodes()[0].querySelector(".hljs-string") as Element).firstChild as ChildNode;
    const shortText = (lineNodes()[1].querySelector(".hljs-string") as Element).firstChild as ChildNode;
    const [all, current] = FIND_HIGHLIGHTS;
    CSS.highlights.set(current, new Highlight(range(longText)));
    CSS.highlights.set(all, new Highlight(range(shortText)));
    type(`x${long}\nab`, 1);
    expect([CSS.highlights.has(current), CSS.highlights.has(all)]).toEqual([false, true]);
  });
  it("AT-CED-53 should color a long line inside a block comment, written into and then made short, in the comment's color on the next key (the context kept when its HTML is taken back from the layer), with no highlight.js (review 3 finding 1)", () => {
    host.highlight.mockImplementation(comments);
    const long = "y".repeat(CONFIG.codeEdit.typedColorMaxChars + 10);
    start(`/* a\n${long}\nb */`);
    type(`/* a\nx${long}\nb */`, 6); // Why: This writes into the long line's text.
    host.highlight.mockClear();
    type(`/* a\nxyy\nb */`, 8); // Why: Most of the line is cut, so it is short again.
    type(`/* a\nxyyz\nb */`, 9);
    expect(host.highlight).not.toHaveBeenCalled();
    expect(lineNodes()[1].innerHTML).toBe('<span class="hljs-comment">xyyz</span>\n');
  });

  it("AT-CED-54 should take away the Search's marks with an end in the blocks moved when blocks are joined for an edit in long lines, and keep a mark wholly in the block kept (review 3 finding 2)", () => {
    stubHighlights();
    CONFIG.codeEdit.layerBlockLines = 2;
    host.highlight.mockImplementation((t: string) => t.split("\n").map(colored).join("\n")); // Why: No span goes over a line feed.
    const long = "y".repeat(CONFIG.codeEdit.typedColorMaxChars + 10);
    start(`ab\n${long}\ncd\nef`);
    const [first, second] = lineNodes();
    const text = (block: Element, n: number) => block.querySelectorAll(".hljs-string")[n].firstChild as ChildNode;
    const over = document.createRange();
    over.setStart(text(first, 0), 0); // Why: This is the offset of "ab".
    over.setEnd(text(second, 0), 1); // Why: This is "cd", in the block to move.
    const kept = document.createRange();
    kept.setStart(text(first, 0), 0);
    kept.setEnd(text(first, 0), 2);
    const [all, current] = FIND_HIGHLIGHTS;
    CSS.highlights.set(current, new Highlight(over));
    CSS.highlights.set(all, new Highlight(kept));
    type(`ab\n${long}cd\nef`, long.length + 4); // Why: Backspace at the second block's start joins the blocks.
    expect([lineNodes().length, CSS.highlights.has(current), CSS.highlights.has(all)]).toEqual([1, false, true]);
  });

  describe("AT-CED-55 (INV-86 (e), PRT-AJ19) a very long line where a text box's sum of widths is off: a character's width goes on the step", () => {
    const WIDTH = 7.1474609375;
    const spacing = () => body().style.getPropertyValue("--code-edit-spacing");
    const long = "y".repeat(CONFIG.codeEdit.snapLineChars + 1);
    let sampled: number[];
    let error: number;

    beforeEach(() => {
      sampled = [];
      error = 4e-4;
      vi.spyOn(CaretGapMeter.prototype, "checkGapOverLimit").mockReturnValue(false); // Why: only the spacing is read here; AT-CSO reads the decision
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        if (!this.classList.contains("code-edit-char-sample")) return { top: 0, left: 0, width: 0, height: 0 } as DOMRect;
        const length = this.textContent.length;
        sampled.push(length);
        return { top: 0, left: 0, width: length * (WIDTH + (length > 2000 ? error : 0)), height: 20 } as DOMRect;
      });
    });

    it("(a) should read both samples and remove them for a line over CONFIG.codeEdit.snapLineChars, with the width just under the step", () => {
      start(`ab\n${long}\ncd`);
      expect(sampled).toEqual([1024, 4096, 256]);
      expect(preview.querySelector(".code-edit-char-sample")).toBeNull();
      expect(WIDTH + parseFloat(spacing())).toBeCloseTo(7.1875 - 1e-5, 8);
    });

    it("(b) should read nothing and set no spacing for lines up to CONFIG.codeEdit.snapLineChars (the text stays as the view shows it)", () => {
      start(`ab\n${long.slice(1)}\ncd`);
      expect([sampled, spacing()]).toEqual([[], ""]);
    });

    it("(c) should read once, set no spacing and not read again in a browser that shows no error (Chromium)", () => {
      vi.useFakeTimers();
      error = 0;
      start(long);
      expect([sampled, spacing()]).toEqual([[1024, 4096], ""]);
      type(`${long}c`);
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
      expect(sampled).toEqual([1024, 4096]);
    });

    it("(d) should read on no key but at the pause for a zoom, give a line grown long the spacing, and keep it on a line cut short (no line jumps at the length)", () => {
      vi.useFakeTimers();
      start("ab");
      type(`ab${long}`);
      expect([sampled, spacing()]).toEqual([[], ""]);
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
      expect(sampled).toEqual([1024, 4096, 256]);
      const kept = spacing();
      expect(kept).not.toBe("");
      type(`ab${long}c`);
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
      expect(sampled).toEqual([1024, 4096, 256, 256]);
      type("ab");
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
      expect(spacing()).toBe(kept);
    });

    it("(e) should set no spacing for a plain text (over highlightMaxChars), which has no layer", () => {
      vi.useFakeTimers();
      start(long);
      expect(spacing()).not.toBe("");
      type("y".repeat(CONFIG.codeEdit.highlightMaxChars + 1));
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
      expect(spacing()).toBe("");
    });

    it("(f) should give a long line with no colors the spacing as well, as the layer shows it in chunks too (INV-130 (7))", () => {
      host.highlight.mockReturnValue(null);
      start(long);
      expect(sampled).toEqual([1024, 4096, 256]);
      expect(spacing()).not.toBe("");
    });

    it("(g) should set no spacing for a width not known (no layout), and read again at the next pause (not a browser without the error)", () => {
      vi.useFakeTimers();
      const rect = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
      const real = rect.getMockImplementation() as () => DOMRect;
      rect.mockReturnValue({ top: 0, left: 0, width: 0, height: 0 } as unknown as DOMRect);
      start(long);
      expect(spacing()).toBe("");
      rect.mockReset();
      rect.mockImplementation(real);
      type(`${long}c`);
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
      expect(spacing()).not.toBe("");
    });

    it("(i) should give in charSpacingPx a spacing up to the next step, the margin under it, and keep a width on the step there, the margin under it (a small negative spacing)", () => {
      expect(7.1474609375 + charSpacingPx(7.1474609375, 1 / 16, 1e-5)).toBeCloseTo(7.1875 - 1e-5, 9);
      expect(charSpacingPx(7.5, 1 / 16, 1e-5)).toBeCloseTo(-1e-5, 9);
    });

    it("(h) should read again when the same editor is started again (a browser's answer is kept for one edit only)", () => {
      error = 0;
      start(long);
      expect(sampled).toEqual([1024, 4096]);
      editor.stop();
      history.reset(long, 0, 0);
      editor.start(long, history);
      expect(sampled).toEqual([1024, 4096, 1024, 4096]);
      error = 4e-4;
      editor.stop();
      editor.start(long, history);
      expect(sampled.slice(4)).toEqual([1024, 4096, 256]);
    });
  });

  describe("AT-CED-58 (INV-130, JGQA KD2 = a) a text whose colors stand off the characters: no colors while it does", () => {
    const long = "y".repeat(CONFIG.codeEdit.snapLineChars * 2);
    let isOff: boolean;
    let asked: string[];

    beforeEach(() => {
      vi.useFakeTimers();
      isOff = true;
      asked = [];
      vi.spyOn(CaretGapMeter.prototype, "checkGapOverLimit").mockImplementation((text) => {
        asked.push(text);
        return isOff && text.length > CONFIG.codeEdit.snapLineChars;
      });
    });
    const plain = () => body().classList.contains("code-edit-plain");
    const pause = () => vi.advanceTimersByTime(PAUSE);

    it("(a) should show the textarea's text from the start, keep it in the layer with no colors, and tell the reason apart from the length", () => {
      start(long);
      expect([plain(), layer().textContent, editor.isPlain, editor.plainReason]).toEqual([true, `${long}\n`, true, "longLine"]);
      expect(layer().querySelectorAll(".hljs-string, .code-edit-chunk").length).toBe(0);
      editor.stop();
      expect(editor.plainReason).toBeNull();
      start("x".repeat(CONFIG.codeEdit.highlightMaxChars + 1));
      expect(editor.plainReason).toBe("length");
      editor.stop();
      start("short");
      expect([plain(), editor.plainReason]).toEqual([false, null]);
    });

    it("(b) should follow the pause after an edit, a paste and an operation (a fold), both ways, and ask on no key", () => {
      start("short");
      asked = [];
      type(`short${long}`);
      expect([asked, plain()]).toEqual([[], false]);
      pause();
      expect([asked.length, plain()]).toEqual([1, true]);
      type("short");
      expect([asked.length, plain()]).toEqual([1, true]);
      pause();
      expect([plain(), layer().innerHTML]).toEqual([false, coloredLines("short")]);
      editor.setText(long, 0, 0);
      pause();
      expect(plain()).toBe(true);
      editor.undo();
      pause();
      expect([plain(), input().value]).toEqual([false, "short"]);
      asked = [];
      paste(long, 0);
      expect([asked, plain()]).toEqual([[], false]);
      pause();
      expect(plain()).toBe(true);
    });

    it("(c) should follow a zoom or a new window size with one check after the last resize, and tell the host only when the answer changed", () => {
      isOff = false;
      start(long);
      expect(plain()).toBe(false);
      isOff = true;
      asked = [];
      window.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new Event("resize"));
      expect(asked).toEqual([]);
      pause();
      expect([plain(), host.onLayoutChanged.mock.calls.length]).toEqual([true, 1]);
      window.dispatchEvent(new Event("resize"));
      pause();
      expect(host.onLayoutChanged).toHaveBeenCalledTimes(1);
      isOff = false;
      window.dispatchEvent(new Event("resize"));
      pause();
      expect([plain(), host.onLayoutChanged.mock.calls.length]).toEqual([false, 2]);
      expect(host.onTextSettled).not.toHaveBeenCalled();
    });

    it("(d) should drop the check that waits on stop", () => {
      start(long);
      asked = [];
      window.dispatchEvent(new Event("resize"));
      editor.stop();
      pause();
      window.dispatchEvent(new Event("resize"));
      pause();
      expect(asked).toEqual([]);
    });

    it("(e) should decide the same with colors or none (a .txt, or colors still to come), so that nothing moves when the colors come (INV-130 (7))", () => {
      host.highlight.mockReturnValue(null);
      start(long);
      expect([editor.plainReason, plain()]).toEqual(["longLine", true]);
      isOff = false;
      editor.recolor();
      expect([editor.plainReason, plain(), layer().textContent]).toEqual([null, false, `${long}\n`]);
      host.highlight.mockImplementation(colored);
      editor.recolor();
      expect([editor.plainReason, layer().textContent]).toEqual([null, `${long}\n`]);
    });

    it("(f) should keep the caret, the selection and the Undo history when the colors go and come", () => {
      start("short");
      editor.setText(`short${long}`, 3, 4);
      pause();
      expect([plain(), input().selectionStart, input().selectionEnd, editor.canUndo()]).toEqual([true, 3, 4, true]);
      editor.undo();
      pause();
      expect([plain(), input().value, input().selectionStart, editor.canRedo()]).toEqual([false, "short", 0, true]);
      expect((editor.rangeOf(0, 5) as Range).toString()).toBe("short");
    });

    it("(g) should make the room sideways before the layer is empty, so that the view keeps its place", () => {
      isOff = false;
      start(long);
      const seen: number[] = [];
      vi.spyOn(input(), "scrollWidth", "get").mockImplementation(() => {
        seen.push((layer().textContent as string).length);
        return 70000;
      });
      isOff = true;
      type(`${long}y`);
      pause();
      expect(seen).toEqual([long.length + 2]);
      expect((input().parentElement as HTMLElement).style.minWidth).toBe("70000px");
    });

    it("(i) should keep the Search's range while the colors are off (INV-130 (6)): the same characters, escaped text too, none while typing, and again after the pause", () => {
      const text = `<b>&\n${long}Z<i>Z`;
      start(text);
      const at = text.length - 5;
      const found = () => editor.rangeOf(at, text.length)?.toString() ?? null;
      expect([found(), layer().querySelector("b, i")]).toEqual(["Z<i>Z", null]);
      type(`${text}y`);
      expect(found()).toBeNull();
      pause();
      expect(found()).toBe("Z<i>Z");
    });

    it("(j) should empty the layer once the text is over the length limit, and color it again under it", () => {
      start(long);
      type("x".repeat(CONFIG.codeEdit.highlightMaxChars + 1));
      pause();
      expect([editor.plainReason, layer().textContent]).toEqual(["length", ""]);
      type("short");
      pause();
      expect([editor.plainReason, layer().innerHTML]).toEqual([null, coloredLines("short")]);
    });

    it("(k) should leave the layer that keeps the text as it is before and after print", () => {
      start(`ab\n${long}`);
      const before = layer().innerHTML;
      window.dispatchEvent(new Event("beforeprint"));
      expect([layer().textContent, layer().innerHTML]).toEqual([`ab\n${long}\n`, before]);
      window.dispatchEvent(new Event("afterprint"));
      expect(layer().innerHTML).toBe(before);
    });

    it("(h) should keep the letter spacing of a long line while the colors are off, so that no character jumps", () => {
      vi.spyOn(CaretGapMeter.prototype, "spacingPx").mockReturnValue(0.04);
      start(long);
      expect(body().style.getPropertyValue("--code-edit-spacing")).toBe("0.04px");
    });
  });

  describe("AT-CED-56 (INV-86 (e)) a long colored line, with CSS highlights: chunks in the layer", () => {
    const long = "y".repeat(CONFIG.codeEdit.longLineChars + 1);
    const chunks = () => [...preview.querySelectorAll(".code-edit-chunk")];
    const blockLines = CONFIG.codeEdit.layerBlockLines;
    let registry: Map<string, FakeHighlight>;

    afterEach(() => {
      CONFIG.codeEdit.layerBlockLines = blockLines;
    });

    class FakeHighlight extends Set<StaticRange> {}
    const stringRanges = () => [...(registry.get("grsmd-code-string") as FakeHighlight)];
    class FakeRange {
      constructor(init: StaticRangeInit) {
        Object.assign(this, init);
      }
    }

    beforeEach(() => {
      registry = new Map();
      vi.stubGlobal("CSS", { highlights: registry });
      vi.stubGlobal("Highlight", FakeHighlight);
      vi.stubGlobal("StaticRange", FakeRange);
      host.highlight.mockImplementation((t: string) => t.split("\n").map(colored).join("\n"));
      if (typeof requestAnimationFrame !== "function") {
        vi.stubGlobal("requestAnimationFrame", () => 1);
        vi.stubGlobal("cancelAnimationFrame", () => {});
      }
    });

    it("(a) should make chunks with no token span of the long line at the start, hold the text in the layer, and keep the spans of the other lines", () => {
      start(`ab\n${long}`);
      expect(chunks()).toHaveLength(1);
      expect(chunks()[0].querySelector("span")).toBeNull();
      expect(layer().textContent).toBe(`ab\n${long}\n`);
      expect(layer().querySelectorAll(".hljs-string")).toHaveLength(1);
    });

    it("(a-2) should make chunks of a very long line with no colors too, and keep them, the caret and the selection when the colors come later (INV-130 (7))", () => {
      const veryLong = "y".repeat(CONFIG.codeEdit.snapLineChars + 1);
      host.highlight.mockReturnValue(null);
      start(veryLong);
      const uncolored = chunks().map((chunk) => chunk.textContent);
      expect([uncolored.join(""), uncolored.length > 1, registry.size]).toEqual([veryLong, true, 0]);
      input().setSelectionRange(5, 9);
      host.highlight.mockImplementation((t: string) => t.split("\n").map(colored).join("\n"));
      editor.recolor();
      expect(chunks().map((chunk) => chunk.textContent)).toEqual(uncolored);
      expect([registry.size, input().selectionStart, input().selectionEnd]).toEqual([1, 5, 9]);
      expect((editor.rangeOf(5, 9) as Range).toString()).toBe("yyyy");
    });

    it("(b) should write a key in a line over typedColorMaxChars into its chunk, let its tokens follow with no highlight.js, and keep the chunk colored", () => {
      const longer = "y".repeat(CONFIG.codeEdit.typedColorMaxChars + 10);
      start(longer);
      const first = chunks()[0];
      const end = () => (stringRanges().find((range) => range.startContainer === first.firstChild) as StaticRange).endOffset;
      const before = end();
      host.highlight.mockClear();
      type(`yz${longer.slice(1)}`, 2);
      expect(host.highlight).not.toHaveBeenCalled();
      expect(chunks()[0]).toBe(first);
      expect(end()).toBe(before + 1);
    });

    it("(c) should color the line again at once, as chunks, on a key in a line up to typedColorMaxChars", () => {
      start(long);
      type(`${long}y`);
      expect(chunks()).toHaveLength(1);
      expect((registry.get("grsmd-code-string") as FakeHighlight).size).toBe(1);
      expect(stringRanges()[0].startContainer).toBe(chunks()[0].firstChild);
    });

    it("(d) should not write the chunk of a long line again, and keep it colored, on a key in a short line beside it, as the long line has a block of its own", () => {
      CONFIG.codeEdit.layerBlockLines = 64;
      start(`ab\n${long}`);
      const chunk = chunks()[0];
      type(`abc\n${long}`, 3);
      expect(chunks()[0]).toBe(chunk);
      expect(lineNodes()).toHaveLength(2);
      expect(stringRanges()[0].startContainer).toBe(chunk.firstChild);
    });

    it("(e) should keep the chunks colored before when the pause writes the layer again", () => {
      vi.useFakeTimers();
      start(long);
      type(`${long}y`);
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
      expect(stringRanges()[0].startContainer).toBe(chunks()[0].firstChild);
    });

    it("(f) should color every chunk for print, and after it take the ranges from the chunks far from the screen", () => {
      start(`${long}\n${long}`);
      const [, far] = chunks();
      vi.spyOn(far, "getBoundingClientRect").mockReturnValue({ left: 90000, right: 90100, top: 0, bottom: 20 } as unknown as DOMRect);
      window.dispatchEvent(new Event("resize"));
      expect((registry.get("grsmd-code-string") as FakeHighlight).size).toBe(1);
      window.dispatchEvent(new Event("beforeprint"));
      expect((registry.get("grsmd-code-string") as FakeHighlight).size).toBe(2);
      window.dispatchEvent(new Event("afterprint"));
      expect((registry.get("grsmd-code-string") as FakeHighlight).size).toBe(1);
    });

    it("(g) should leave no highlight on stop", () => {
      start(long);
      expect(registry.size).toBe(1);
      editor.stop();
      expect(registry.size).toBe(0);
    });

    it("(j) should give a long line a block of its own, whatever the lines around it", () => {
      CONFIG.codeEdit.layerBlockLines = 64;
      start(`a\nb\n${long}\nc`);
      expect(lineNodes().filter((block) => block.textContent.includes(long)).map((block) => block.textContent)).toEqual([`${long}\n`]);
    });

    it("(k) should leave no highlight and no chunk when a text turns plain", () => {
      vi.useFakeTimers();
      start(long);
      type("y".repeat(CONFIG.codeEdit.highlightMaxChars + 1));
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
      expect([registry.size, chunks().length]).toEqual([0, 0]);
    });

    it("(i) should hold the textarea's text in the layer with no tag among it on Enter in a long line and then a key before the pause, with the chunks one line each with their tokens", () => {
      const head = "y".repeat(CONFIG.codeEdit.typedColorMaxChars + 300);
      const tail = "x".repeat(400);
      start(head + tail);
      type(`${head}\n${tail}`, head.length + 1);
      expect(layer().textContent).toBe(`${head}\n${tail}\n`);
      type(`${head}\nZ${tail}`, head.length + 2);
      expect(layer().textContent).toBe(`${head}\nZ${tail}\n`);
      expect(layer().textContent).not.toContain("code-edit-chunk");
      for (const chunk of chunks()) {
        expect(chunk.textContent).not.toContain("\n");
        const tokens = JSON.parse(chunk.getAttribute("data-tokens") as string);
        for (const [, from, to] of tokens) expect(to).toBeLessThanOrEqual(chunk.textContent.length + 1), expect(from).toBeLessThan(to);
      }
    });

    describe("(l) a key that makes chunks, or more of them, colors them in its own handler (they stayed white until the pause)", () => {
      const rangedNodes = () => new Set([...(registry.get("grsmd-code-string") ?? [])].map((range) => range.startContainer));
      const uncolored = () => {
        const ranged = rangedNodes();
        return chunks().filter((chunk) => chunk.firstChild && !ranged.has(chunk.firstChild)).length;
      };
      const y = (n: number) => "y".repeat(n);

      it.each([
        ["a line typed from 255 to 257 characters", () => start(y(255)), () => type(y(257))],
        ["one more key after it", () => (start(y(257)), type(y(257))), () => type(y(258))],
        ["a line of 512 characters typed to 513 (a second chunk)", () => start(y(512)), () => type(y(513))],
        ["a line of 1,000 characters pasted", () => start("ab"), () => paste(y(1000), 2)],
        ["two lines of 200 joined by Backspace", () => start(`${y(200)}\n${y(200)}`), () => type(y(400), 200)],
        ["Enter at 700 in a line of 1,500 characters (four chunks)", () => start(y(1500)), () => type(`${y(700)}\n${y(800)}`, 701)],
      ])("should color every chunk right after the key for %s", (_name, before, key) => {
        before();
        key();
        expect(chunks().length).toBeGreaterThan(0);
        expect(uncolored()).toBe(0);
      });

      it("should keep the ranges of the other line's chunks in the handler of a key in one line of a block", () => {
        // Spec: INV-86 (e)
        CONFIG.codeEdit.layerBlockLines = 64;
        start(y(3000));
        paste(String.fromCharCode(10), 1500);
        expect(lineNodes()).toHaveLength(1);
        expect(uncolored()).toBe(0);
        type(`${y(1500)}z${String.fromCharCode(10)}${y(1500)}`, 1501);
        expect(uncolored()).toBe(0);
      });

      it("should keep a chunk far from the screen before the key so in a line the key did not touch, and set it right in the frame after the key", () => {
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
        vi.stubGlobal("cancelAnimationFrame", () => {});
        CONFIG.codeEdit.layerBlockLines = 64;
        let far = true;
        vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
          const isFar = far && this.classList.contains("code-edit-chunk");
          return (isFar ? { left: 0, right: 100, top: 90000, bottom: 90020, width: 100, height: 20 } : { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }) as DOMRect;
        });
        const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`);
        start(`${lines.join("\n")}\n${y(600)}`);
        expect(uncolored()).toBe(chunks().length);
        type(`${lines.slice(95).join("\n")}\n${y(600)}`, 0);
        expect(uncolored()).toBe(chunks().length);
        expect(frames).toHaveLength(1);
        far = false;
        (frames.shift() as FrameRequestCallback)(0);
        expect(uncolored()).toBe(0);
      });

      it("should ask the frame too on a long removal in a line over typedColorMaxChars (the text after it comes onto the screen with no scroll)", () => {
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
        vi.stubGlobal("cancelAnimationFrame", () => {});
        start(y(6000));
        frames.length = 0;
        type(y(1000), 1000);
        expect(layer().textContent).toBe(`${y(1000)}\n`);
        expect(frames).toHaveLength(1);
      });
    });

    it("(m) should hold the textarea's text and its lines in the layer after a paste with a line feed over the cut between two chunks of a line over typedColorMaxChars", () => {
      const long = "y".repeat(3000);
      start(long);
      const ta = input() as HTMLTextAreaElement;
      ta.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromPaste", bubbles: true, cancelable: true }));
      ta.setRangeText("X\nY", 500, 530, "end");
      ta.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste", bubbles: true }));
      expect(layer().textContent).toBe(`${ta.value}\n`);
      expect(layer().textContent.split("\n")).toHaveLength(3);
      for (const chunk of chunks()) expect(chunk.textContent).not.toContain("\n");
    });

    it("(n) should let the layer follow in the key's handler, and let the pause come, on a paste of 2,000 lines into a line over typedColorMaxChars", () => {
      vi.useFakeTimers();
      // Why: 2,000 keeps this under the time limit on a loaded machine; the e2e takes the limit of line feeds, AT-LLC-05 (s) checks the one argument
      CONFIG.codeEdit.layerBlockLines = blockLines;
      const long = "y".repeat(3000);
      start(long);
      const pasted = "1\n".repeat(2000);
      paste(pasted, 1500);
      expect(layer().textContent).toBe(`${input().value}\n`);
      expect(host.onTextChanged).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
      expect(host.onTextSettled).toHaveBeenCalledTimes(1);
    });

    it("(o) should put a line of a 10-line block that a key takes over longLineChars into a block of its own at once", () => {
      // Spec: INV-86 (e)
      CONFIG.codeEdit.layerBlockLines = 64;
      const around = (line: string) => ["a", "b", "c", "d", "e", line, "g", "h", "i", "j"].join("\n");
      const line = "y".repeat(CONFIG.codeEdit.longLineChars);
      start(around(line));
      expect(lineNodes()).toHaveLength(1);
      type(around(`${line}y`), 10 + line.length + 1);
      expect(lineNodes().map((block) => block.textContent.split("\n").length - 1)).toEqual([5, 1, 4]);
      expect(lineNodes()[1].querySelector(".code-edit-chunk")).not.toBeNull();
      expect(layer().textContent).toBe(`${input().value}\n`);
    });

    it("(p) should move the nodes one per call on Backspace that joins a long line to the block before it", () => {
      // Spec: INV-86 (b-1)
      // Why: after a paste of 46,000 lines a block has 92,000 children, and a call with that many arguments overflows jsdom's stack
      CONFIG.codeEdit.layerBlockLines = 64;
      const long = "y".repeat(3000);
      start(`ab\n${long}`);
      const append = vi.spyOn(Element.prototype, "append");
      type(`ab${long}`, 2);
      expect(append.mock.calls.length).toBeGreaterThan(0);
      expect(append.mock.calls.map((args) => args.length).filter((count) => count !== 1)).toEqual([]);
      expect(layer().textContent).toBe(`${input().value}\n`);
    });

    it("(h) should keep the spans of the long line without CSS highlights", () => {
      vi.stubGlobal("Highlight", undefined);
      start(long);
      expect(chunks()).toHaveLength(0);
      expect(layer().querySelectorAll(".hljs-string")).toHaveLength(1);
    });
  });
});

describe("AT-CED-67 (INV-85, INV-148) the width of a text with no colors", () => {
  const CHAR_PX = 8;
  const WINDOW_PX = 800;
  const widthOf = (text: string) => Math.max(...text.split("\n").map((line) => line.length)) * CHAR_PX;
  /** Summary: The array shall hold each width given to the textarea, by which the browser lays the whole text out again. */
  let layouts: string[];

  const room = () => (input().parentElement as HTMLElement).style.minWidth;
  const pause = () => vi.advanceTimersByTime(PAUSE);
  /** Why: The text goes over the plain limit by its number of lines, so only the lines given first can be wide. */
  const large = (...lines: string[]) => [...lines, ..."short line\n".repeat(CONFIG.codeEdit.highlightMaxChars / 10).split("\n")].join("\n");

  beforeEach(() => {
    vi.useFakeTimers();
    layouts = [];
    const givenPx = (ta: HTMLTextAreaElement) => {
      if (ta.style.width === "0px") return 0;
      return Math.max(WINDOW_PX, parseFloat((ta.parentElement as HTMLElement).style.minWidth) || 0);
    };
    const isEditor = (ta: HTMLTextAreaElement) => ta.classList.contains("code-edit-input");
    vi.spyOn(HTMLTextAreaElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLTextAreaElement) {
      return isEditor(this) ? givenPx(this) : 0;
    });
    vi.spyOn(HTMLTextAreaElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLTextAreaElement) {
      if (!isEditor(this)) return widthOf(this.value);
      if (layouts.at(-1) !== `${givenPx(this)}`) layouts.push(`${givenPx(this)}`);
      return Math.max(widthOf(this.value), givenPx(this));
    });
  });

  it("(a) should give the textarea no other width at the start and at the pauses while the window is wider than the text", () => {
    const text = large("first");
    start(text);
    type(`x${text}`, 1);
    pause();
    type(text, 0);
    pause();
    expect(editor.plainReason).toBe("length");
    expect([room(), layouts]).toEqual(["", [`${WINDOW_PX}`]]);
  });

  it("(b) should give no other width at the pause after an edit of a line that is not the widest", () => {
    const wide = "w".repeat(300);
    start(large("first", wide));
    expect(room()).toBe("2400px");
    layouts = [];
    type(large("firstly", wide), 7);
    pause();
    type(large("fir", wide), 3);
    pause();
    type(large("fi\nr", wide), 4);
    pause();
    expect([room(), layouts.filter((px) => px !== "2400")]).toEqual(["2400px", []]);
  });

  it("(c) should make room past the text when a line grew over the width, and not again until it is used up", () => {
    const wide = "w".repeat(300);
    start(large(wide));
    type(large(`${wide}x`), 301);
    pause();
    expect(room()).toBe("2472px");
    type(large(`${wide}xx`), 302);
    pause();
    expect(room()).toBe("2472px");
    type(large("w".repeat(400)), 400);
    pause();
    expect(room()).toBe("3200px");
  });

  it("(d) should follow the text down after the widest line lost characters or was cut, also after it grew", () => {
    const wide = "w".repeat(300);
    start(large(wide));
    type(large("w".repeat(200)), 200);
    pause();
    expect(room()).toBe("1600px");
    type(large("w".repeat(201)), 201);
    pause();
    type(large(`${"w".repeat(101)}\n${"w".repeat(100)}`), 102);
    pause();
    expect(room()).toBe("808px");
  });

  it("(e) should read the width again after a zoom", () => {
    start(large("w".repeat(300)));
    layouts = [];
    window.dispatchEvent(new Event("resize"));
    pause();
    expect(layouts).toContain("0");
  });
});
