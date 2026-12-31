// Spec: INV-148, INV-85, AT-XFE.
// Summary: The tests shall check the size, colors and width of edited JSON windows.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CodeEditor from "../js/classes/CodeEditor.ts";
import CodeEditHistory from "../js/classes/CodeEditHistory.ts";
import { CONFIG } from "../js/config.ts";
import { jsonDraft, jsonPieces } from "../js/jsonTokens.ts";
import type { CodeEditorHost } from "../js/codeEditPorts.ts";

const { highlightMaxChars, jsonColorMaxChars, jsonPieceChars } = CONFIG.codeEdit;
let editor: CodeEditor;
let preview: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  preview = document.createElement("div");
  document.body.append(preview);
  const host: CodeEditorHost = {
    highlight: () => null,
    isJson: () => true,
    canFold: () => true,
    onFold: vi.fn(),
    onTextChanged: vi.fn(),
    onTextSettled: vi.fn(),
    onLayoutChanged: vi.fn(),
  };
  editor = new CodeEditor(preview, host);
});

afterEach(() => {
  editor.stop();
  preview.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Spec: INV-148. @purity non-pure */
function start(text: string): HTMLTextAreaElement {
  const history = new CodeEditHistory({ now: () => 0, limit: 50, pauseMs: 1000 });
  history.reset(text, 0, 0);
  editor.start(text, history);
  vi.runAllTimers();
  return editor.input as HTMLTextAreaElement;
}

/** Spec: INV-148. @purity semi-pure-mutable */
function row(): HTMLElement {
  return preview.querySelector<HTMLElement>(".code-edit-json-row")!;
}

/** Spec: INV-148. @purity non-pure */
function type(input: HTMLTextAreaElement, at: number, inserted: string, removed = 0) {
  input.setRangeText(inserted, at, at + removed, "end");
  input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: inserted }));
}

/** Spec: INV-148. @purity non-pure */
function finish<T>(work: Generator<void, T>): { value: T; turns: number } {
  let result = work.next();
  let turns = 0;
  while (!result.done) {
    turns++;
    result = work.next();
  }
  return { value: result.value, turns };
}

describe("AT-XFE editing large JSON (INV-148, INV-85)", () => {
  it("AT-XFE-01 should patch a middle piece and retain its window and colors through scrolling", () => {
    const text = '"' + "a".repeat(500000) + '"';
    const input = start(text);
    let left = 250000;
    vi.spyOn(input, "getBoundingClientRect").mockImplementation(() => new DOMRect(-left, 0, text.length, 20));
    document.dispatchEvent(new Event("scroll"));
    const mounted = row();
    const first = mounted.firstElementChild;
    const indent = parseFloat(mounted.style.textIndent);
    type(input, left, "X");
    expect(row()).toBe(mounted);
    expect(mounted.textContent).toContain("X");
    expect(mounted.firstElementChild).toBe(first);
    vi.advanceTimersByTime(1);
    expect(row().textContent!.length).toBeLessThan(6000);
    expect(row().textContent).toBe(input.value.slice(indent, indent + row().textContent!.length));
    left = 400000;
    document.dispatchEvent(new Event("scroll"));
    expect(row().textContent).not.toContain("X");
    left = 250000;
    document.dispatchEvent(new Event("scroll"));
    expect(row().querySelector(".hljs-string")).not.toBeNull();
    expect(row().textContent).toContain("X");
    vi.runAllTimers();
    expect(row().textContent!.length).toBeLessThan(6000);
    expect(row().textContent).toContain("X");
  });

  it("AT-XFE-02 should avoid assembling a detached row for an edit among many numbers", () => {
    const line = "[" + "12,".repeat(20000) + "0]";
    const input = start(line);
    const original = row();
    const create = vi.spyOn(document, "createElement");
    type(input, 2, "9", 1);
    vi.advanceTimersByTime(1);
    expect(row()).toBe(original);
    expect(row().textContent).toMatch(/^\[19,12,/);
    expect(row().textContent!.length).toBeLessThan(6000);
    expect(create.mock.calls.filter(([tag]) => tag === "span").length).toBeLessThan(20);
    vi.runAllTimers();
    expect(row().querySelector(".hljs-number")?.textContent).toBe("19");
  });

  it("AT-XFE-03 should stop scanning at an unchanged token state after a local replacement", () => {
    const line = "[" + "12,".repeat(20000) + "0]";
    const old = finish(jsonPieces(line, false, jsonPieceChars));
    const edited = line.slice(0, 30001) + "9" + line.slice(30002);
    const changed = finish(jsonPieces(edited, false, jsonPieceChars, old.value));
    const fresh = finish(jsonPieces(edited, false, jsonPieceChars));
    expect(changed.value.cuts).toEqual(fresh.value.cuts);
    expect(changed.value.states).toEqual(fresh.value.states);
    expect(changed.turns).toBeLessThan(old.turns / 2);
  });

  it("AT-XFE-04 should keep a very long bidirectional line in the textarea and recover after deletion", () => {
    const at = 250000;
    const line = '"' + "x".repeat(at - 1) + "\u05d0" + "x".repeat(at) + '"';
    const input = start(line);
    expect(editor.plainReason).toBe("longLine");
    expect(row()).toBeNull();
    expect(input.value).toBe(line);
    document.dispatchEvent(new Event("scroll"));
    expect(row()).toBeNull();
    type(input, at, "", 1);
    vi.runAllTimers();
    expect(editor.plainReason).toBeNull();
    expect(row().textContent!.length).toBeLessThan(6000);
    type(input, at, "\u05d0");
    expect(preview.querySelector(".code-edit-json-pending")).not.toBeNull();
    vi.runAllTimers();
    expect(editor.plainReason).toBe("longLine");
    expect(row()).toBeNull();
  });

  it("AT-XFE-05 should measure the new plain width on crossing the limit and on the next expansion", () => {
    const rest = "\n" + "0,\n".repeat(Math.floor((jsonColorMaxChars - 100) / 3));
    const input = start('"Z"' + rest);
    const stack = input.parentElement!;
    stack.style.minWidth = "120px";
    preview.scrollLeft = 40;
    vi.spyOn(input, "scrollWidth", "get").mockImplementation(() => {
      const floor = input.style.width === "0px" ? 0 : parseFloat(stack.style.minWidth);
      return Math.max(floor, input.value.indexOf("\n") + 16);
    });
    for (const length of [4000, 8000]) {
      const text = '"' + "x".repeat(length) + '"' + rest;
      editor.setText(text, 0, 0);
      vi.runAllTimers();
      expect(editor.plainReason).toBe("jsonLength");
      expect(stack.style.minWidth).toBe(`${length + 18}px`);
      expect(preview.scrollLeft).toBe(40);
      expect(input.style.width).toBe("");
    }
  });

  it("AT-XFE-06 should window both surviving sides of a split long string before the pause", () => {
    const text = '"' + "x".repeat(2 * highlightMaxChars) + '"';
    const input = start(text);
    type(input, highlightMaxChars, "\n");
    vi.advanceTimersByTime(1);
    const rows = [...preview.querySelectorAll<HTMLElement>(".code-edit-json-row")];
    expect(rows).toHaveLength(2);
    for (const part of rows) {
      expect(part.textContent!.length).toBeLessThan(6000);
      expect(part.querySelector(".hljs-string")).not.toBeNull();
    }
  });

  /** Spec: INV-148. @purity non-pure */
  it("AT-XFE-07 should keep a colored row visible while deleting its last bidi character", () => {
    const line = '"\u05d0' + "x".repeat(2500) + '"';
    const input = start(line + "\n" + "0,\n".repeat(highlightMaxChars / 2));
    expect(row().textContent).toContain("\u05d0");
    type(input, 1, "", 1);
    vi.advanceTimersByTime(1);
    const editedRow = [...preview.querySelectorAll(".code-edit-json-row")].find(
      (part) => part.textContent?.startsWith('"'),
    );
    expect(editedRow?.textContent).toContain("xxxx");
    expect(editedRow?.textContent).not.toContain("\u05d0");
    expect(editedRow?.querySelector(".hljs-string")).toBeTruthy();
    expect(preview.querySelector(".code-edit-json-pending")).toBeNull();
  });

  /** Spec: INV-148. @purity non-pure */
  it("AT-XFE-08 should keep tab stops and the surviving suffix at their horizontal positions during an edit", () => {
    const line = "\t".repeat(512) + '"' + "x".repeat(2000) + '"';
    const old = finish(jsonPieces(line, false, jsonPieceChars)).value;
    old.xPx = old.cuts.map(/** @purity pure */ (cut) => cut + 3 * Math.min(cut, 512));
    const value = line.slice(0, 511) + " " + line.slice(511);
    const draft = jsonDraft(value, old, old, 511, line.length - 511, jsonPieceChars, 1);
    expect(draft.xPx[draft.cuts.indexOf(513)]).toBe(2048);
    expect(draft.xPx.at(-1)).toBe(old.xPx.at(-1));
  });

  /** Spec: INV-80, INV-148. @purity non-pure */
  it("AT-XFE-09 should keep the full bidi line as context for the Find range in plain mode", () => {
    const first = '"\u05d0' + "\u05d1".repeat(4000) + '"';
    start(first + "\n" + "0,\n".repeat(highlightMaxChars / 2));
    expect(editor.plainReason).toBe("longLine");
    const range = editor.rangeOf(1, 2);
    expect(range?.toString()).toBe("\u05d0");
    expect(range?.startContainer.textContent).toBe(first);
  });

  /** Spec: INV-85. @purity non-pure */
  it("AT-XFE-10 should refit a large plain code line after resize without another edit", () => {
    vi.spyOn(editor._host, "isJson").mockReturnValue(false);
    const input = start("x".repeat(highlightMaxChars + 1));
    const stack = input.parentElement!;
    stack.style.minWidth = "200px";
    vi.spyOn(input, "scrollWidth", "get").mockReturnValue(400);
    window.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
    expect(stack.style.minWidth).toBe("400px");
  });

  /** Spec: INV-148. @purity non-pure */
  it("AT-XFE-11 should keep a combining mark and its base in the same draft piece", () => {
    const line = '"' + "x".repeat(2500) + '"';
    const old = finish(jsonPieces(line, false, jsonPieceChars)).value;
    old.xPx = [...old.cuts];
    const cut = old.cuts[1];
    const value = line.slice(0, cut) + "\u0301" + line.slice(cut);
    const draft = jsonDraft(value, old, old, cut, line.length - cut, jsonPieceChars, 1);
    expect(draft.cuts).not.toContain(cut);
    expect(draft.cuts).toContain(cut + 1);
  });

  /** Spec: INV-148. @purity non-pure */
  it("AT-XFE-12 should carry a surviving number's color through typing and then splitting a short row", () => {
    const input = start("12345,\n" + "0,\n".repeat(highlightMaxChars / 2));
    type(input, 2, "x");
    expect(row().querySelector(".hljs-number")?.textContent).toBe("12x345");
    type(input, 3, "\n");
    vi.advanceTimersByTime(1);
    const rows = [...preview.querySelectorAll(".code-edit-json-row")];
    const suffix = rows.find(/** @purity semi-pure-mutable */ (part) => part.textContent === "345,");
    expect(suffix?.querySelector(".hljs-number")?.textContent).toBe("345");
  });
});
