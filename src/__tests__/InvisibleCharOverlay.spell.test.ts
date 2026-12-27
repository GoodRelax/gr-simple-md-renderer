import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import { Marked } from "marked";
import { mathExtension } from "./helpers/math.ts";
import InvisibleCharOverlay from "../js/classes/InvisibleCharOverlay.ts";
import { SpellDictionary } from "../js/spellCheck.ts";
import { CONFIG } from "../js/config.ts";
import { setupEdit } from "./helpers/editStack.ts";
import { tap } from "./helpers/editDom.ts";
import type { EditStack } from "./helpers/editStack.ts";
import { withSpellMarks } from "../js/overlaySegments.ts";
import { shiftMarks } from "../js/textChanges.ts";

// Spec: INV-114.

describe("the wavy lines on the layer (INV-114 (2))", () => {
  let wrapper: HTMLDivElement;
  let frames: (() => void)[];
  afterEach(() => wrapper?.remove());
  /** Summary: The function shall make an editor with its layer, whose frames run by flush(). */
  function setup(value: string) {
    wrapper = document.createElement("div");
    const textarea = document.createElement("textarea");
    textarea.value = value;
    wrapper.append(textarea);
    document.body.append(wrapper);
    frames = [];
    const overlay = new InvisibleCharOverlay(textarea, { maxChars: 200, lineEndMarks: () => [], requestFrame: (fn) => frames.push(fn) });
    return { textarea, overlay };
  }
  const flush = () => frames.splice(0).forEach((fn) => fn());
  const layer = () => wrapper.querySelector(".md-invisible-overlay") as Element;

  it("AT-SPO-01 should draw the marks as .spell-miss, with the text unchanged and the invisible marks beside them", () => {
    const { overlay } = setup("I recieve\u00a0the langauge");
    overlay.attach();
    overlay.setSpellMarks("I recieve\u00a0the langauge", [{ start: 14, length: 8 }, { start: 2, length: 7 }]);
    flush();
    expect([...layer().querySelectorAll(".spell-miss")].map((s) => s.textContent)).toEqual(["recieve", "langauge"]);
    expect([...layer().querySelectorAll(".grsmd-invisible")].map((s) => s.textContent)).toEqual(["\u00a0"]);
    expect(layer().textContent).toBe("I recieve\u00a0the langauge");
    expect(withSpellMarks([{ text: "abcdef", mark: false }], [{ start: 1, length: 2 }])).toEqual([
      { text: "a", kind: null },
      { text: "bc", kind: "spell" },
      { text: "def", kind: null },
    ]);
  });

  it("AT-SPO-02 should let wavy lines show below the last line in a layer that has them, and make no layer with none", () => {
    const { overlay } = setup("wrongg");
    overlay.attach();
    flush();
    expect(layer()).toBeNull();
    overlay.setSpellMarks("wrongg", [{ start: 0, length: 6 }]);
    flush();
    expect(layer().classList.contains("md-invisible-overlay-spell")).toBe(true);
    const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../css/style.css"), "utf8");
    expect(css).toMatch(/\.md-invisible-overlay-spell\s*\{[^}]*overflow:\s*visible/);
    overlay.setSpellMarks("wrongg", []);
    flush();
    expect(layer()).toBeNull();
  });

  it("AT-SPO-03 should move the marks with the text on typing and drop the one it touched (an editor with an invisible mark keeps its layer)", () => {
    const before = "aaaa wrongg bbbb badd";
    const marks = [{ start: 5, length: 6 }, { start: 17, length: 4 }];
    expect(shiftMarks(before, "XX" + before, marks)).toEqual([{ start: 7, length: 6 }, { start: 19, length: 4 }]);
    expect(shiftMarks(before, before.replace("wrongg", "wrong"), marks)).toEqual([{ start: 16, length: 4 }]);
    expect(shiftMarks(before, before + "!", marks)).toEqual(marks);
    const marked = before + "\u00a0";
    const { textarea, overlay } = setup(marked);
    overlay.attach();
    overlay.setSpellMarks(marked, marks);
    flush();
    textarea.value = "XX" + marked;
    textarea.dispatchEvent(new Event("input"));
    flush();
    expect([...layer().querySelectorAll(".spell-miss")].map((s) => s.textContent)).toEqual(["wrongg", "badd"]);
  });

  it("AT-SPO-08 should have no layer while typing in an editor with no invisible mark, and draw the wavy lines again at the next check (JGQA S8 = a)", () => {
    const before = "aaaa wrongg bbbb";
    const { textarea, overlay } = setup(before);
    overlay.attach();
    overlay.setSpellMarks(before, [{ start: 5, length: 6 }]);
    flush();
    expect(layer().querySelectorAll(".spell-miss")).toHaveLength(1);
    textarea.value = before + " x";
    textarea.dispatchEvent(new Event("input"));
    flush();
    expect(layer()).toBeNull();
    textarea.value = before + " xy";
    textarea.dispatchEvent(new Event("input"));
    flush();
    expect(layer()).toBeNull();
    overlay.setSpellMarks(textarea.value, [{ start: 5, length: 6 }]);
    flush();
    expect([...layer().querySelectorAll(".spell-miss")].map((s) => s.textContent)).toEqual(["wrongg"]);
    // Why: An invisible mark typed while hidden brings the layer back with the line moved, and removing it hides the layer again.
    textarea.value = "\u00a0" + textarea.value;
    textarea.dispatchEvent(new Event("input"));
    flush();
    expect([...layer().querySelectorAll(".spell-miss")].map((s) => s.textContent)).toEqual(["wrongg"]);
    expect(layer().querySelectorAll(".grsmd-invisible")).toHaveLength(1);
    expect(layer().textContent.indexOf("wrongg")).toBe(6);
    textarea.value = textarea.value.slice(1);
    textarea.dispatchEvent(new Event("input"));
    flush();
    expect(layer()).toBeNull();
  });
});

describe("the wavy lines in a block editor (INV-114 (1)(3)(4))", () => {
  const marked = new Marked();
  marked.use(mathExtension());
  let s: EditStack;
  afterEach(() => {
    s?.teardown();
    s = null as unknown as EditStack;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** Summary: The function shall set up the edit stack with a spelling service on its host. */
  async function setupSpelling(md: string, { loaded = true } = {}) {
    const dictionary = new SpellDictionary(["receive", "here", "text", "some", "code"].map((w): [word: string, rank: number] => [w, 0]));
    let ready = loaded ? dictionary : null;
    const spelling = {
      ignored: new Set<string>(),
      lex: (text: string) => marked.lexer(text),
      peek: vi.fn(() => ready),
      load: vi.fn(() => {
        ready = dictionary;
        return Promise.resolve(dictionary);
      }),
    };
    s = await setupEdit(md, { spelling });
    return s;
  }
  const open = (start: string) => {
    const el = s.block((b) => b.raw.startsWith(start)).el;
    tap(el.firstElementChild ?? el);
    return s.editor();
  };
  const marks = () => [...s.preview.querySelectorAll(".md-invisible-overlay .spell-miss")].map((m) => m.textContent);
  const nextFrames = async () => {
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
  };

  it("AT-SPO-04 should check at the next turn after opening, not in the opening task, and only set the timer on a key", async () => {
    await setupSpelling("Some recieve here.\n\n```\ncodde\n```\n");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const textarea = open("Some");
    expect(s.host.spelling.peek).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    vi.useRealTimers();
    await nextFrames();
    expect(marks()).toEqual(["recieve"]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const calls = s.host.spelling.peek.mock.calls.length;
    textarea.value = "Some recieve here wrongg.";
    textarea.dispatchEvent(new Event("input"));
    vi.advanceTimersByTime(CONFIG.spell.squigglePauseMs - 1);
    expect(s.host.spelling.peek.mock.calls.length).toBe(calls);
    vi.advanceTimersByTime(1);
    expect(s.host.spelling.peek.mock.calls.length).toBe(calls + 1);
  });

  it("AT-SPO-05 should not check while an IME composes, and check again at its end", async () => {
    await setupSpelling("Some recieve here.\n");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const textarea = open("Some");
    textarea.dispatchEvent(new Event("compositionstart"));
    vi.advanceTimersByTime(0);
    expect(s.host.spelling.peek).not.toHaveBeenCalled();
    textarea.dispatchEvent(new Event("compositionend"));
    vi.advanceTimersByTime(CONFIG.spell.squigglePauseMs);
    expect(s.host.spelling.peek).toHaveBeenCalledTimes(1);
  });

  it("AT-SPO-06 should draw no wavy lines in a code block's editor, and load the dictionary at the first check if it has not run", async () => {
    await setupSpelling("Some recieve here.\n\n```\ncodde\n```\n", { loaded: false });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    open("```");
    vi.advanceTimersByTime(CONFIG.spell.squigglePauseMs);
    expect(s.host.spelling.peek).not.toHaveBeenCalled();
    s.bec.dispatch("escapePressed");
    open("Some");
    expect(s.host.spelling.load).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(s.host.spelling.load).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
    await nextFrames();
    expect(marks()).toEqual(["recieve"]);
  });

  it("AT-SPO-10 (INV-114 (1), 11-p) should leave no check waiting after the editor closed in the pause", async () => {
    await setupSpelling("Some recieve here.\n");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const textarea = open("Some");
    vi.advanceTimersByTime(0);
    textarea.value = "Some recieve here wrongg.";
    textarea.dispatchEvent(new Event("input"));
    expect(s.bec._spellMarks._timer._currentEventTimerState).toBe("running");
    s.bec.dispatch("escapePressed");
    expect([s.bec.isEditing(), s.bec._spellMarks._timer._currentEventTimerState]).toEqual([false, "stopped"]);
  });

  it("AT-SPO-11 (INV-114, INV-115) should check nothing more when the dictionary comes after the editor closed", async () => {
    await setupSpelling("Some recieve here.\n", { loaded: false });
    open("Some");
    s.bec.refreshSpelling();
    expect(s.host.spelling.peek).toHaveBeenCalledTimes(1);
    s.bec.dispatch("escapePressed");
    await nextFrames();
    expect(s.host.spelling.load).toHaveBeenCalledTimes(1);
    expect(s.host.spelling.peek).toHaveBeenCalledTimes(1);
  });

  it("AT-SPO-07 should check the open editor again after Ignore", async () => {
    await setupSpelling("Some recieve here.\n");
    open("Some");
    await new Promise((r) => setTimeout(r, 0));
    await nextFrames();
    expect(marks()).toEqual(["recieve"]);
    s.host.spelling.ignored.add("recieve");
    s.bec.refreshSpelling();
    await nextFrames();
    expect(marks()).toEqual([]);
  });

  it("AT-SPO-09 should check after the pause too a text edit put in without the browser (no input event)", async () => {
    await setupSpelling("Some text here.\n");
    open("Some");
    await new Promise((r) => setTimeout(r, 0));
    await nextFrames();
    expect(marks()).toEqual([]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const calls = s.host.spelling.peek.mock.calls.length;
    s.bec.applyTextEdit({ text: "Some wrongg here.", selStart: 0, selEnd: 0 });
    vi.advanceTimersByTime(CONFIG.spell.squigglePauseMs);
    expect(s.host.spelling.peek.mock.calls.length).toBe(calls + 1);
    vi.useRealTimers();
    await nextFrames();
    expect(marks()).toEqual(["wrongg"]);
  });
});
