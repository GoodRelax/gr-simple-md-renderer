import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CodeEditor from "../js/classes/CodeEditor.ts";
import CodeEditHistory from "../js/classes/CodeEditHistory.ts";
import CaretGapMeter from "../js/classes/CaretGapMeter.ts";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import { CONFIG } from "../js/config.ts";
import { textOfNotice } from "../js/documentNotices.ts";
import type { CodeEditorHost } from "../js/codeEditPorts.ts";

// Spec: INV-148, INV-130, INV-85, AT-JWC.

const limit = CONFIG.codeEdit.jsonColorMaxChars;
const small = CONFIG.codeEdit.highlightMaxChars;
const pause = CONFIG.codeEdit.highlightPauseMs;
const library = new HljsColorizer();

let preview: HTMLElement;
let info: HTMLElement;
let editor: CodeEditor;
let history: CodeEditHistory;
let json: boolean;
let host: CodeEditorHost;

beforeEach(() => {
  vi.useFakeTimers();
  preview = document.createElement("div");
  info = document.createElement("div");
  document.body.append(info, preview);
  json = true;
  host = {
    highlight: vi.fn((text: string) => library.color(text, "json").html),
    isJson: () => json,
    canFold: () => json,
    isColoringOff: vi.fn(() => false),
    stopWholeColoring: vi.fn(),
    onFold: vi.fn(),
    onTextChanged: vi.fn(),
    onTextSettled: vi.fn(),
    onLayoutChanged: vi.fn(),
    onAlignmentChanged: vi.fn(),
  };
  editor = new CodeEditor(preview, host, { fileInfo: info });
  history = new CodeEditHistory({ now: () => 0, limit: 50, pauseMs: 1000 });
});

afterEach(() => {
  editor.stop();
  preview.remove();
  info.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function start(text: string) {
  history.reset(text, 0, 0);
  editor.start(text, history);
}

function input() {
  return editor.input as HTMLTextAreaElement;
}

function type(text: string, caret = text.length) {
  input().value = text;
  input().setSelectionRange(caret, caret);
  input().dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
}

function rows() {
  return [...preview.querySelectorAll<HTMLElement>(".code-edit-json-row")];
}

function root() {
  return preview.querySelector("#codeEditBody") as HTMLElement;
}

function large(length: number) {
  return '{"key":true}\n'.repeat(Math.ceil(length / 13)).slice(0, length);
}

function finish() {
  vi.runAllTimers();
}

describe("AT-JWC the JSON window (INV-148)", () => {
  it("AT-JWC-21 should keep the whole-text path at the old limit", () => {
    const text = " ".repeat(small);
    start(text);
    expect(host.highlight).toHaveBeenCalledWith(text);
    expect(rows()).toHaveLength(0);
    expect(editor.plainReason).toBeNull();
  });

  it.each([small + 1, 350 * 1024, limit])("AT-JWC-22 should color only nearby lines at %i characters", (length) => {
    const text = large(length);
    start(text);
    finish();
    expect(editor.plainReason).toBeNull();
    expect(editor.text()).toBe(text);
    expect(rows().length).toBeGreaterThan(0);
    expect(rows().length).toBeLessThan(100);
    expect(preview.querySelector(".hljs-attr")?.textContent).toBe('"key"');
    expect(vi.mocked(host.highlight).mock.calls.every(([part]) => part.length <= 2048)).toBe(true);
    expect(host.stopWholeColoring).toHaveBeenCalled();
  });

  it("AT-JWC-23 should use the JSON limit and its own notice above the limit", () => {
    start(large(limit + 1));
    finish();
    expect(editor.plainReason).toBe("jsonLength");
    expect(rows()).toHaveLength(0);
    expect(host.highlight).not.toHaveBeenCalled();
    expect(textOfNotice("jsonColorsOff")).toBe("Colors are off while editing JSON over 1 MB.");
  });

  it("AT-JWC-24 should retain the old length reason for another language", () => {
    json = false;
    start(large(small + 1));
    expect(editor.plainReason).toBe("length");
    expect(host.highlight).not.toHaveBeenCalled();
    expect(host.stopWholeColoring).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(0);
  });

  it("AT-JWC-25 should color short pieces after the whole-file coloring was given up", () => {
    host.isColoringOff = vi.fn(() => true);
    start(large(350 * 1024));
    finish();
    expect(editor.plainReason).toBeNull();
    expect(preview.querySelector(".hljs-literal")?.textContent).toBe("true");
    expect(host.isColoringOff).not.toHaveBeenCalled();
  });

  it("AT-JWC-26 should switch both ways when Save as changes the language", () => {
    start(large(small + 1));
    finish();
    json = false;
    editor.recolor();
    expect(editor.plainReason).toBe("length");
    expect(rows()).toHaveLength(0);
    json = true;
    editor.recolor();
    finish();
    expect(editor.plainReason).toBeNull();
    expect(rows().length).toBeGreaterThan(0);
  });

  it("AT-JWC-27 should cross the two limits after typing, deletion, Undo and Redo", () => {
    const text = large(small + 1);
    start(text);
    finish();
    editor.setText(large(limit + 1), 0, 0);
    finish();
    expect(editor.plainReason).toBe("jsonLength");
    expect(editor.undo()).toBe(true);
    finish();
    expect(editor.plainReason).toBeNull();
    expect(rows().length).toBeGreaterThan(0);
    expect(editor.redo()).toBe(true);
    finish();
    expect(editor.plainReason).toBe("jsonLength");
    type("true", 4);
    finish();
    expect(editor.plainReason).toBeNull();
    expect(rows()).toHaveLength(0);
    type(text, 0);
    finish();
    expect(rows().length).toBeGreaterThan(0);
  });

  it("AT-JWC-28 should inherit the visible token on a key and recolor at the pause", () => {
    const text = large(small + 1);
    start(text);
    finish();
    vi.mocked(host.highlight).mockClear();
    const original = rows()[0];
    type(text.slice(0, 3) + "X" + text.slice(3), 4);
    expect(rows()[0]).toBe(original);
    expect(original.querySelector(".hljs-attr")?.textContent).toBe('"kXey"');
    expect(host.highlight).not.toHaveBeenCalled();
    vi.advanceTimersByTime(pause - 1);
    expect(host.highlight).not.toHaveBeenCalled();
    finish();
    expect(host.highlight).toHaveBeenCalled();
    expect(rows()[0].querySelector(".hljs-attr")?.textContent).toBe('"kXey"');
  });

  it("AT-JWC-29 should keep the textarea visible before checking a very long line", () => {
    const line = '{"key":"' + "x".repeat(160000) + '"}';
    start(line);
    expect(root().classList.contains("code-edit-json-pending")).toBe(true);
    expect(editor.plainReason).toBeNull();
    expect(rows()).toHaveLength(0);
    finish();
    expect(root().classList.contains("code-edit-json-pending")).toBe(false);
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent!.length).toBeLessThan(line.length);
    expect(host.highlight).not.toHaveBeenCalled();
  });

  it("AT-JWC-30 should hide colors after a failed check and recover after the next check", () => {
    const meter = vi.spyOn(CaretGapMeter.prototype, "checkJson");
    meter.mockImplementationOnce(function* () {
      yield;
      return true;
    });
    const text = '"' + "x".repeat(130000) + '"';
    start(text);
    expect(editor.plainReason).toBeNull();
    finish();
    expect(editor.plainReason).toBe("longLine");
    expect(host.onAlignmentChanged).toHaveBeenCalledTimes(1);
    expect(rows()).toHaveLength(0);
    input().setSelectionRange(7, 9);
    window.dispatchEvent(new Event("resize"));
    finish();
    expect(editor.plainReason).toBeNull();
    expect(rows()).toHaveLength(1);
    expect([input().selectionStart, input().selectionEnd]).toEqual([7, 9]);
  });

  it("AT-JWC-31 should discard a previous document's unfinished work and its alignment notice", () => {
    start('"' + "x".repeat(160000) + '"');
    editor.stop();
    start("true");
    finish();
    expect(editor.text()).toBe("true");
    expect(host.onAlignmentChanged).not.toHaveBeenCalled();
    expect(document.querySelector(".code-edit-json-check")).toBeNull();
    expect(rows()).toHaveLength(0);
  });

  it("AT-JWC-32 should discard an unfinished result after an edit before the first turn", () => {
    start('"' + "x".repeat(160000) + '"');
    type("null", 4);
    finish();
    expect(editor.text()).toBe("null");
    expect(host.onAlignmentChanged).not.toHaveBeenCalled();
    expect(preview.querySelector(".hljs-literal")?.textContent).toBe("null");
  });

  it("AT-JWC-33 should keep Find's offscreen match separate from the colored rows", () => {
    const text = large(350 * 1024) + "\nfalse";
    start(text);
    finish();
    const first = rows()[0];
    const range = editor.rangeOf(text.length - 5, text.length);
    expect(range?.toString()).toBe("false");
    expect(rows()[0]).toBe(first);
    document.dispatchEvent(new Event("scroll"));
    expect(range?.toString()).toBe("false");
    expect(editor.placeOf(text.length - 5)?.element).toBe(input());
  });

  it("AT-JWC-34 should color a line that starts in a block comment after a direct jump", () => {
    const text = "/* start\n" + "true\n".repeat(12000) + "*/\nfalse";
    const read = vi.spyOn(editor, "_readLineTops").mockReturnValue((line) => line * 20.75);
    vi.spyOn(editor, "_metrics").mockReturnValue({ top: 8, lineHeight: 20.75 });
    start(text);
    finish();
    vi.spyOn(input(), "getBoundingClientRect").mockReturnValue(new DOMRect(0, -10000 * 20.75, 1000, 250000));
    document.dispatchEvent(new Event("scroll"));
    expect(rows().some((row) => row.querySelector(".hljs-comment")?.textContent === "true")).toBe(true);
    expect(rows().some((row) => row.textContent === "/* start")).toBe(false);
    expect(read).toHaveBeenCalled();
  });

  it("AT-JWC-35 should retain the overlap of two nearby vertical windows", () => {
    vi.spyOn(editor, "_readLineTops").mockReturnValue((line) => line * 20);
    vi.spyOn(editor, "_metrics").mockReturnValue({ top: 0, lineHeight: 20 });
    start(large(350 * 1024));
    finish();
    const old = rows();
    vi.spyOn(input(), "getBoundingClientRect").mockReturnValue(new DOMRect(0, -400, 1000, 500000));
    document.dispatchEvent(new Event("scroll"));
    expect(old[0].isConnected).toBe(false);
    expect(old[25].isConnected).toBe(true);
    expect(rows().length).toBeLessThan(100);
  });

  it("AT-JWC-36 should use the horizontal window for an edit with a single long line", () => {
    const line = '"' + "a".repeat(80000) + "LAST" + '"';
    start(line);
    finish();
    expect(rows()[0].textContent).not.toContain("LAST");
    vi.spyOn(input(), "getBoundingClientRect").mockReturnValue(new DOMRect(-79000, 0, 81000, 20));
    document.dispatchEvent(new Event("scroll"));
    expect(rows()[0].textContent).toContain("LAST");
    expect(rows()[0].textContent!.length).toBeLessThan(6000);
    expect(host.highlight).not.toHaveBeenCalled();
  });

  it("AT-JWC-37 should use the library at 2048 and the tokenizer at 2049", () => {
    const short = '"' + "a".repeat(2046) + '"';
    const long = '"' + "b".repeat(2047) + '"';
    start(short + "\n" + long + "\n" + large(small));
    finish();
    const calls = vi.mocked(host.highlight).mock.calls.map(([value]) => value);
    expect(calls).toContain(short);
    expect(calls).not.toContain(long);
    expect(rows()[1].textContent).toBe(long);
  });

  it("AT-JWC-38 should print unsaved text from beyond the window and remove the copy on cancellation", () => {
    const text = large(small + 1) + '\n"OLD"';
    start(text);
    finish();
    const updated = text.slice(0, -5) + '"NEW"';
    type(updated);
    window.dispatchEvent(new Event("beforeprint"));
    const paper = preview.querySelector(".code-edit-json-paper") as HTMLElement;
    expect(paper.textContent).toBe(updated + "\n");
    expect(paper.querySelector(".code-edit-json-paper-line:last-child .hljs-string")?.textContent).toBe('"NEW"');
    window.dispatchEvent(new Event("afterprint"));
    expect(paper.isConnected).toBe(false);
    finish();
    expect(editor.text()).toBe(updated);
    expect(rows().length).toBeGreaterThan(0);
  });

  it("AT-JWC-39 should color paper even when the length disabled screen colors", () => {
    const text = '"' + "a".repeat(limit) + '"\nfalse';
    start(text);
    expect(editor.plainReason).toBe("jsonLength");
    window.dispatchEvent(new Event("beforeprint"));
    const paper = preview.querySelector(".code-edit-json-paper") as HTMLElement;
    expect(paper.querySelector(".hljs-string")).not.toBeNull();
    expect(paper.querySelector(".hljs-literal")?.textContent).toBe("false");
    expect(paper.textContent).toBe(text + "\n");
    window.dispatchEvent(new Event("afterprint"));
    expect(editor.plainReason).toBe("jsonLength");
    expect(paper.isConnected).toBe(false);
  });

  it("AT-JWC-53 should keep lazily read gutter tops relative to the first line after scrolling", () => {
    start(large(small + 1));
    const gutter = root().querySelector<HTMLElement>(".code-edit-gutter")!;
    let top = 100;
    vi.spyOn(gutter, "offsetHeight", "get").mockReturnValue(80000);
    vi.spyOn(gutter, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, 40, 80000));
    const createRange = document.createRange.bind(document);
    vi.spyOn(document, "createRange").mockImplementation(() => {
      const range = createRange();
      range.getBoundingClientRect = () => {
        const before = range.startContainer.textContent!.slice(0, range.startOffset);
        const line = before.split("\n").length - 1;
        return new DOMRect(0, top + 8 + line * 20, 8, 20);
      };
      return range;
    });
    editor.recolor();
    top -= 2000;
    finish();
    const read = editor._readLineTops();
    top -= 400;
    expect(read(120)).toBe(2400);
  });

  it("AT-JWC-54 should mount identical long text in both lexical states", () => {
    const line = '"' + "x".repeat(2200) + '",';
    start(`[\n${line}\n/*\n${line}\n*/\n` + "0,\n".repeat(17000) + "0\n]");
    finish();
    expect(rows().some((row) => row.textContent?.startsWith('"xxx') && row.querySelector(".hljs-string"))).toBe(true);
    expect(rows().some((row) => row.textContent?.startsWith('"xxx') && row.querySelector(".hljs-comment"))).toBe(true);
  });

  it("AT-JWC-55 should mount the entire bidi line before and after horizontal scrolling", () => {
    const line = '"head ' + "\u05d0".repeat(1300) + "\u05d1".repeat(1300) + ' tail"';
    start(line + "\n" + large(small));
    finish();
    expect(rows()[0].textContent).toBe(line);
    vi.spyOn(input(), "getBoundingClientRect").mockReturnValue(new DOMRect(-1800, 0, 3000, 80000));
    document.dispatchEvent(new Event("scroll"));
    expect(rows()[0].textContent).toBe(line);
  });

  it("AT-JWC-56 should fill the horizontal window after undo removes most of a piece", () => {
    vi.stubGlobal("innerWidth", 1024);
    vi.spyOn(CaretGapMeter.prototype, "measureJsonScale").mockReturnValue(4);
    // Why: At scale 4, the viewport and horizontal margin reach into the second piece.
    const mountedChars = 2 * CONFIG.codeEdit.jsonPieceChars;
    const line = '"' + "x".repeat(600) + "y".repeat(59400) + '"';
    const edited = '"' + "A".repeat(500) + line.slice(1);
    start(line);
    finish();
    type(edited, 501);
    finish();
    expect(rows()[0].textContent).toBe(edited.slice(0, mountedChars));
    expect(editor.undo()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(rows()[0].textContent?.slice(0, mountedChars)).toBe(line.slice(0, mountedChars));
    expect(rows()[0].querySelector(".hljs-string")).not.toBeNull();
    expect(root().classList.contains("code-edit-json-pending")).toBe(false);
    finish();
    expect(rows()[0].textContent).toBe(line.slice(0, mountedChars));
  });

  it("AT-JWC-57 should cancel an in-progress alignment check on resize", () => {
    let time = 0;
    vi.spyOn(performance, "now").mockImplementation(() => time += 10);
    const check = vi.spyOn(CaretGapMeter.prototype, "checkJson").mockImplementationOnce(function* () {
      yield;
      return true;
    });
    const reasons: Array<typeof editor.plainReason> = [];
    vi.mocked(host.onAlignmentChanged!).mockImplementation(() => reasons.push(editor.plainReason));
    start('"' + "x".repeat(6000) + '"\n' + large(small));
    for (let turn = 0; turn < 32 && check.mock.calls.length === 0; turn++) vi.advanceTimersToNextTimer();
    expect(check).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("resize"));
    finish();
    expect(reasons).toEqual([null]);
    expect(rows().length).toBeGreaterThan(0);
  });

  it("AT-JWC-58 should cancel a whole-file failure before the next typing pause", () => {
    const oldText = " ".repeat(40000);
    const failed = vi.fn();
    let job: number | undefined;
    vi.mocked(host.highlight).mockImplementation((text) => {
      if (text === oldText) job = window.setTimeout(failed, pause / 2);
      return null;
    });
    vi.mocked(host.stopWholeColoring!).mockImplementation(() => clearTimeout(job));
    start("true");
    type(oldText);
    vi.advanceTimersByTime(pause);
    expect(job).toBeDefined();
    type(large(60000));
    vi.advanceTimersByTime(pause / 2);
    expect(failed).not.toHaveBeenCalled();
  });

  it("AT-JWC-59 should shrink width after the widest line is deleted", () => {
    const wide = '"' + "x".repeat(100000) + '"\n';
    const rest = large(small + 1);
    const floorOf = (ta: HTMLTextAreaElement) => (ta.style.width === "0px" ? 0 : parseFloat(ta.parentElement!.style.minWidth) || 0);
    vi.spyOn(HTMLTextAreaElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLTextAreaElement) {
      return floorOf(this);
    });
    vi.spyOn(HTMLTextAreaElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLTextAreaElement) {
      return Math.max(this.value.startsWith(wide) ? 100016 : 120, floorOf(this));
    });
    start(wide + rest);
    const stack = root().querySelector<HTMLElement>(".code-edit-stack")!;
    finish();
    expect(stack.style.minWidth).toBe("100016px");
    type(rest, 0);
    finish();
    expect(stack.style.minWidth).toBe("120px");
  });

  it("AT-JWC-60 should keep inherited and untouched colors through newline, typing and scroll", () => {
    vi.spyOn(editor, "_readLineTops").mockReturnValue((line) => line * 20);
    vi.spyOn(editor, "_metrics").mockReturnValue({ top: 0, lineHeight: 20 });
    const text = '"split",\n"KEEP",\n' + large(small);
    start(text);
    finish();
    const kept = rows()[1];
    vi.mocked(host.highlight).mockClear();
    const split = text.slice(0, 3) + "\n" + text.slice(3);
    type(split, 4);
    expect(host.highlight).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(rows().some((row) => row.querySelector(".hljs-string")?.textContent === 'lit"')).toBe(true);
    const typed = split.slice(0, 5) + "X" + split.slice(5);
    type(typed, 6);
    expect(host.highlight).not.toHaveBeenCalled();
    vi.spyOn(input(), "getBoundingClientRect").mockReturnValue(new DOMRect(0, -20, 1000, 80000));
    document.dispatchEvent(new Event("scroll"));
    expect(root().classList.contains("code-edit-json-pending")).toBe(false);
    expect(root().classList.contains("code-edit-typing")).toBe(false);
    expect(kept.isConnected).toBe(true);
    expect(kept.style.top).toBe("40px");
    expect(kept.querySelector(".hljs-string")?.textContent).toBe('"KEEP"');
    expect(rows().some((row) => row.querySelector(".hljs-string")?.textContent === 'lXit"')).toBe(true);
  });

  it("AT-JWC-61 should restore the underline for a composition begun while colors are hidden", () => {
    const text = large(small + 1);
    start(text);
    finish();
    type(large(limit + 1), 0);
    type("\n" + text, 1);
    expect(root().classList.contains("code-edit-typing")).toBe(true);
    const highlights = new Map<string, Set<Range>>();
    vi.stubGlobal("CSS", { highlights });
    vi.stubGlobal("Highlight", class extends Set<Range> {
      constructor(...ranges: Range[]) {
        super(ranges);
      }
    });
    input().dispatchEvent(new CompositionEvent("compositionstart"));
    input().value = "\n\u3042" + text;
    input().setSelectionRange(2, 2);
    input().dispatchEvent(new InputEvent("input", { data: "\u3042", inputType: "insertCompositionText" }));
    finish();
    const mark = highlights.get("grsmd-code-composing");
    expect([...mark ?? []].map((range) => range.toString())).toEqual(["\u3042"]);
  });

  it("AT-NF6-10 (11-w) should restore the IME underline when a retry brings back colors", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(CaretGapMeter.prototype, "checkJson").mockImplementationOnce(() => {
      throw new Error("check failed");
    });
    const text = large(small + 1);
    start(text);
    finish();
    expect(editor.plainReason).toBe("failed");

    const highlights = new Map<string, Set<Range>>();
    vi.stubGlobal("CSS", { highlights });
    vi.stubGlobal("Highlight", class extends Set<Range> {
      constructor(...ranges: Range[]) {
        super(ranges);
      }
    });
    input().setSelectionRange(0, 0);
    input().dispatchEvent(new CompositionEvent("compositionstart"));
    input().value = "\u3042" + text;
    input().setSelectionRange(1, 1);
    input().dispatchEvent(new InputEvent("input", { data: "\u3042", inputType: "insertCompositionText" }));
    editor.recolor();
    expect(highlights.has("grsmd-code-composing")).toBe(false);
    finish();
    expect(editor.plainReason).toBeNull();
    const mark = highlights.get("grsmd-code-composing");
    expect([...mark ?? []].map((range) => range.toString())).toEqual(["\u3042"]);
  });

  it("AT-JWC-63 should print Boolean and null keywords inside their literal spans", () => {
    start("[true,false,null,42]\n" + large(small));
    window.dispatchEvent(new Event("beforeprint"));
    const first = preview.querySelector(".code-edit-json-paper-line")!;
    const literals = [...first.querySelectorAll(".hljs-literal > .hljs-keyword")];
    expect(literals.map((node) => node.textContent)).toEqual(["true", "false", "null"]);
    expect(first.querySelector(".hljs-number")?.textContent).toBe("42");
  });

  it("AT-JWC-40 should escape code on paper and carry comments across line feeds", () => {
    const text = '/* <img>\n<script> */\n["<b>"]\n' + " ".repeat(small);
    start(text);
    window.dispatchEvent(new Event("beforeprint"));
    const paper = preview.querySelector(".code-edit-json-paper") as HTMLElement;
    expect(paper.querySelector("img,script,b")).toBeNull();
    expect(paper.querySelectorAll(".hljs-comment")).toHaveLength(2);
    expect(paper.textContent).toBe(text + "\n");
    window.dispatchEvent(new Event("keydown"));
    expect(paper.isConnected).toBe(false);
  });
});
