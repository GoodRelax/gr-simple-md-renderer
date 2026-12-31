import { describe, it, expect, vi, afterEach } from "vitest";
import CodeEditHistory from "../js/classes/CodeEditHistory.ts";
import { watchWholeTextWork } from "./helpers/wholeText.ts";
import type { TextEdit } from "../js/classes/MarkdownTextOps.ts";
import { textChange } from "../js/textChanges.ts";

// Spec: INV-88.
// Why: The clock is injected.

function makeHistory(options = {}) {
  const clock = { t: 0 };
  const history = new CodeEditHistory({ now: () => clock.t, ...options });
  return { history, clock };
}

const state = (text: string, selStart: number, selEnd = selStart) => ({ text, selStart, selEnd });

describe("CodeEditHistory (INV-88; NE-7, NE-18, NE-26)", () => {
  it("AT-CEH-01 should have nothing to undo or redo in a fresh or reset history", () => {
    const { history } = makeHistory();
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(false);
    expect(history.undo()).toBeNull();
    expect(history.redo()).toBeNull();
    history.reset("abc", 1, 2);
    expect(history.canUndo()).toBe(false);
    expect(history.undo()).toBeNull();
  });

  it("AT-CEH-02 should make one step of typing without a pause of 1 s, and restore the text and selection before it on undo", () => {
    const { history, clock } = makeHistory();
    history.reset("x", 1, 1);
    history.recordTyping("xa", 2, 2);
    clock.t = 600;
    history.recordTyping("xab", 3, 3);
    clock.t = 1500; // Why: This is 900 ms after the last key.
    history.recordTyping("xabc", 4, 4);
    expect(history.canUndo()).toBe(true);
    expect(history.undo()).toEqual(state("x", 1));
    expect(history.canUndo()).toBe(false);
  });

  it("AT-CEH-03 should start a new step after a pause of 1 s (pauseMs) since the last key", () => {
    const { history, clock } = makeHistory();
    history.reset("", 0, 0);
    history.recordTyping("a", 1, 1);
    clock.t = 999;
    history.recordTyping("ab", 2, 2);
    clock.t = 1999; // Why: This is exactly 1000 ms after the last key.
    history.recordTyping("abc", 3, 3);
    expect(history.undo()).toEqual(state("ab", 2));
    expect(history.undo()).toEqual(state("", 0));
  });

  it("AT-CEH-04 should end the typing step on a caret move, with the next step beginning at the selection before its first input (M2)", () => {
    const { history } = makeHistory();
    history.reset("abc", 3, 3);
    history.recordTyping("abcd", 4, 4);
    history.noteCaretMove();
    history.recordTyping("Xabcd", 1, 1, [0, 0]); // Why: The caret was moved to 0.
    expect(history.undo()).toEqual(state("abcd", 0));
    expect(history.undo()).toEqual(state("abc", 3));
  });

  it("AT-CEH-05 should make each operation its own step, also right after typing", () => {
    const { history } = makeHistory();
    history.reset("a b", 0, 0);
    history.recordTyping("a bc", 4, 4);
    history.recordOperation("A B C", 0, 5); // Why: This stands for, e.g., replace all.
    history.recordOperation("  A B C", 0, 7); // Why: This stands for, e.g., indent.
    expect(history.undo()).toEqual(state("A B C", 0, 5));
    expect(history.undo()).toEqual(state("a bc", 4));
    expect(history.undo()).toEqual(state("a b", 0));
    expect(history.undo()).toBeNull();
  });

  it("AT-CEH-06 should walk forward again on redo with the selection after each step", () => {
    const { history } = makeHistory();
    history.reset("one", 0, 0);
    history.recordOperation("one two", 7, 7);
    history.recordTyping("one two!", 8, 8);
    history.undo();
    history.undo();
    expect(history.canRedo()).toBe(true);
    expect(history.redo()).toEqual(state("one two", 7));
    expect(history.redo()).toEqual(state("one two!", 8));
    expect(history.canRedo()).toBe(false);
    expect(history.redo()).toBeNull();
  });

  it("AT-CEH-07 should clear redo on a new record", () => {
    const { history } = makeHistory();
    history.reset("a", 1, 1);
    history.recordOperation("ab", 2, 2);
    history.undo();
    history.recordTyping("ac", 2, 2);
    expect(history.canRedo()).toBe(false);
    expect(history.redo()).toBeNull();
    history.undo();
    history.recordOperation("z", 1, 1);
    expect(history.canRedo()).toBe(false);
  });

  it("AT-CEH-08 should keep at most limit steps and drop the oldest (typing steps count too)", () => {
    const { history } = makeHistory({ limit: 3 });
    history.reset("0", 1, 1);
    for (const t of ["1", "2", "3"]) history.recordOperation(t, 1, 1);
    history.noteCaretMove();
    history.recordTyping("4", 1, 1);
    const undone = [];
    let r;
    while ((r = history.undo())) undone.push(r.text);
    expect(undone).toEqual(["3", "2", "1"]);
  });

  it("AT-CEH-09 should have 30 as the default limit", () => {
    const { history } = makeHistory();
    history.reset("", 0, 0);
    for (let i = 1; i <= 35; i++) history.recordOperation(String(i), 0, 0);
    let n = 0;
    let last = null;
    for (let r = history.undo(); r; r = history.undo()) {
      n++;
      last = r.text;
    }
    expect(n).toBe(30);
    expect(last).toBe("5");
  });

  it("AT-CEH-10 should add no step for a record that does not change the text (known once settled)", () => {
    const { history } = makeHistory();
    history.reset("same", 0, 0);
    history.recordOperation("same", 1, 1);
    expect(history.canUndo()).toBe(false);
    history.recordTyping("same", 2, 2);
    history.shrinkClosedSteps();
    expect(history.canUndo()).toBe(false);
    expect(history.undo()).toBeNull();
  });

  it("AT-CEH-13 should turn Undo off, and undo nothing, once settled (the pause) after typing and deleting back to the text before (L17)", () => {
    const { history } = makeHistory();
    history.reset("same", 4, 4);
    history.recordTyping("sameX", 5, 5);
    history.recordTyping("same", 4, 4);
    expect(history.canUndo()).toBe(true); // Why: The text is not compared on a key.
    history.shrinkClosedSteps();
    expect(history.canUndo()).toBe(false);
    expect(history.undo()).toBeNull();
    // Why: A step closed by a caret move that changed nothing is dropped as well.
    history.recordTyping("sameY", 5, 5);
    history.recordTyping("same", 4, 4);
    history.noteCaretMove();
    expect(history.canUndo()).toBe(true);
    history.shrinkClosedSteps();
    expect(history.canUndo()).toBe(false);
  });

  it("AT-CEH-14 should put back on Undo of typing the selection just before its first input, also after an operation and a reset (M2)", () => {
    const { history } = makeHistory();
    history.reset("hello world", 0, 0);
    history.noteSelection(6, 6); // Why: This is the caret placed (start), or a selection made.
    history.recordTyping("hello Xworld", 7, 7);
    expect(history.undo()).toEqual(state("hello world", 6));
    history.recordTyping("hello Yworld", 7, 7, [6, 11]); // Why: The text is typed over a selection.
    history.recordTyping("hello YZworld", 8, 8, [7, 7]); // Why: This is the same step, so its before is not used.
    expect(history.undo()).toEqual(state("hello world", 6, 11));
    history.recordOperation("HELLO world", 0, 5, [0, 5]);
    expect(history.undo()).toEqual(state("hello world", 0, 5));
  });

  it("AT-CEH-15 should cost no work on the whole text for a key, with no character compared until settle() (count-based, G10) (M1)", () => {
    const { history, clock } = makeHistory();
    const big = "x".repeat(5 * 1024 * 1024);
    history.reset(big, 0, 0);
    const spy = vi.spyOn(String.prototype, "charCodeAt");
    let text = big;
    for (let i = 0; i < 20; i++) {
      text += "a";
      clock.t += 10;
      history.recordTyping(text, text.length, text.length);
    }
    history.noteCaretMove(); // Why: The step closes, still not compared.
    history.recordTyping(text + "b", text.length + 1, text.length + 1);
    expect(history.canUndo()).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    history.shrinkClosedSteps(); // Why: At the pause the changed parts are worked out.
    expect(history._undo[0].change).toEqual({ at: big.length, removed: "", inserted: "a".repeat(20) });
    expect((history.undo() as TextEdit).text).toBe(text);
    expect((history.undo() as TextEdit).text).toBe(big);
  });

  it("AT-CEH-11 should undo and redo exactly the changes in the middle of a long text (stored as changed parts)", () => {
    const { history } = makeHistory();
    const base = "head\n" + "x".repeat(10000) + "\ntail";
    history.reset(base, 0, 0);
    const edited = base.slice(0, 2000) + "INSERTED" + base.slice(2500);
    history.recordOperation(edited, 2000, 2008);
    const again = edited.replace("head", "HEAD") + "!";
    history.recordOperation(again, 0, 4);
    expect(history.undo()).toEqual(state(edited, 2000, 2008));
    expect(history.undo()).toEqual(state(base, 0));
    expect((history.redo() as TextEdit).text).toBe(edited);
    expect((history.redo() as TextEdit).text).toBe(again);
    const step = history._undo[0].change;
    expect(step).toEqual({ at: 2000, removed: "x".repeat(500), inserted: "INSERTED" });
  });

  it("AT-CEH-12 should have 1000 ms as the default pause and take the clock from the caller (L21: no clock of its own)", () => {
    expect(() => new CodeEditHistory(undefined as unknown as ConstructorParameters<typeof CodeEditHistory>[0])).toThrow(TypeError);
    expect(() => new CodeEditHistory({} as unknown as { now: () => number; limit?: number; pauseMs?: number })).toThrow(TypeError);
    const fixed = makeHistory();
    fixed.history.reset("", 0, 0);
    fixed.history.recordTyping("a", 1, 1);
    fixed.clock.t = 999;
    fixed.history.recordTyping("ab", 2, 2);
    expect(fixed.history.undo()).toEqual(state("", 0));
    const { history: h2, clock } = makeHistory({ pauseMs: 200 });
    h2.reset("", 0, 0);
    h2.recordTyping("a", 1, 1);
    clock.t = 200;
    h2.recordTyping("ab", 2, 2);
    expect(h2.undo()).toEqual(state("a", 1));
  });
});

describe("CodeEditHistory: an operation, Undo and Redo do no work on the whole text (INV-88 (6), INV-86; review N1, count-based)", () => {
  const big = () => "0123456789abcdef\n".repeat(320 * 1024); // Why: The text is about 5 MB.

  afterEach(() => vi.restoreAllMocks());

  it("AT-CEH-16 (INV-88 (6)) should record an operation given its changed part without comparing the texts, and put the part back with Undo / Redo through the editor's edit (N1)", () => {
    const { history } = makeHistory();
    const base = big();
    const at = 2 * 1024 * 1024;
    const change = { at, removed: base.slice(at, at + 3), inserted: "XYZW" };
    const after = base.slice(0, at) + change.inserted + base.slice(at + 3);
    history.reset(base, 0, 0);
    const edits: [where: string, removed: string, inserted: string][] = [];
    const edit = (where: string, removed: string, inserted: string) => {
      edits.push([where, removed, inserted]);
      return inserted === change.inserted ? after : base; // Why: The return value is the editor's text after the edit.
    };
    const work = watchWholeTextWork();
    work.start();
    history.recordOperation(after, at, at + 4, [at, at + 3], change);
    const undone = history.undo(edit as unknown as (at: number, removed: string, inserted: string) => string) as TextEdit;
    const redone = history.redo(edit as unknown as (at: number, removed: string, inserted: string) => string) as TextEdit;
    work.stop();
    expect(work.calls).toEqual([]);
    expect(edits).toEqual([
      [at, "XYZW", base.slice(at, at + 3)],
      [at, base.slice(at, at + 3), "XYZW"],
    ]);
    expect([undone.text === base, undone.selStart, undone.selEnd]).toEqual([true, at, at + 3]);
    expect([redone.text === after, redone.selStart, redone.selEnd]).toEqual([true, at, at + 4]);
    // Why: A change that changes nothing adds no step.
    history.recordOperation(after, 0, 0, null, { at: 5, removed: "", inserted: "" });
    expect((history.undo(edit as unknown as (at: number, removed: string, inserted: string) => string) as TextEdit).text === base).toBe(true);
    expect(history.canUndo()).toBe(false);
  });

  it("AT-CEH-17 (INV-88 (6)) should compare the common parts in blocks in textChange, giving the same change as char by char with few char reads on a 5 MB text (N1)", () => {
    const naive = (a: string, b: string) => {
      let p = 0;
      while (p < Math.min(a.length, b.length) && a[p] === b[p]) p++;
      let q = 0;
      while (q < Math.min(a.length, b.length) - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
      return { at: p, removed: a.slice(p, a.length - q), inserted: b.slice(p, b.length - q) };
    };
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let i = 0; i < 300; i++) {
      const a = Array.from({ length: random(3000) }, () => "ab\n"[random(3)]).join("");
      const at = random(a.length + 1);
      const cut = random(Math.min(600, a.length - at) + 1);
      const b = a.slice(0, at) + Array.from({ length: random(600) }, () => "ab\n"[random(3)]).join("") + a.slice(at + cut);
      expect(textChange(a, b), `case ${i}`).toEqual(naive(a, b));
    }
    expect(textChange("", "")).toEqual({ at: 0, removed: "", inserted: "" });
    expect(textChange("same", "same")).toEqual({ at: 4, removed: "", inserted: "" });
    const base = big();
    const mid = Math.floor(base.length / 2);
    const edited = base.slice(0, mid) + "!" + base.slice(mid + 1);
    const reads = vi.spyOn(String.prototype, "charCodeAt");
    expect(textChange(base, edited)).toEqual({ at: mid, removed: base[mid], inserted: "!" });
    expect(reads.mock.calls.length).toBeLessThan(2000); // Why: Char by char would take about 5,000,000 reads.
  });
});
