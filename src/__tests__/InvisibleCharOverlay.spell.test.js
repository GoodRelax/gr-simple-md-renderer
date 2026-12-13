import { describe, it, expect, afterEach, vi } from "vitest";

vi.mock("../js/utils.js", async () => {
  const actual = await vi.importActual("../js/utils.js");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import InvisibleCharOverlay from "../js/classes/InvisibleCharOverlay.js";
import { SpellDictionary } from "../js/spellCheck.js";
import { CONFIG } from "../js/config.js";
import { setupEdit } from "./helpers/editStack.js";
import { tap } from "./helpers/editDom.js";

// Summary: the wavy lines under suspect words in a block editor (INV-114), on the layer and in the editor.

describe("the wavy lines on the layer (INV-114 (2))", () => {
  let wrapper;
  let frames;
  afterEach(() => wrapper?.remove());
  /** Summary: an editor with its layer; frames run by flush(). */
  function setup(value) {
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
  const layer = () => wrapper.querySelector(".md-invisible-overlay");

  it("AT-SPO-01 draws the marks as .spell-miss, the text unchanged and transparent, with invisible marks beside them", () => {
    const { overlay } = setup("I recieve\u00a0the langauge");
    overlay.attach();
    overlay.setSpellMarks("I recieve\u00a0the langauge", [{ start: 14, length: 8 }, { start: 2, length: 7 }]);
    flush();
    expect([...layer().querySelectorAll(".spell-miss")].map((s) => s.textContent)).toEqual(["recieve", "langauge"]);
    expect([...layer().querySelectorAll(".grsmd-invisible")].map((s) => s.textContent)).toEqual(["\u00a0"]);
    expect(layer().textContent).toBe("I recieve\u00a0the langauge");
    expect(InvisibleCharOverlay.withSpellMarks([{ text: "abcdef", mark: false }], [{ start: 1, length: 2 }])).toEqual([
      { text: "a", kind: null },
      { text: "bc", kind: "spell" },
      { text: "def", kind: null },
    ]);
  });

  it("AT-SPO-02 a layer with wavy lines lets them show below the last line; none: no layer", () => {
    const { overlay } = setup("wrongg");
    overlay.attach();
    flush();
    expect(layer()).toBeNull();
    overlay.setSpellMarks("wrongg", [{ start: 0, length: 6 }]);
    flush();
    expect(layer().classList.contains("md-invisible-overlay-spell")).toBe(true);
    overlay.setSpellMarks("wrongg", []);
    flush();
    expect(layer()).toBeNull();
  });

  it("AT-SPO-03 typing moves the marks with the text and drops the one it touched", () => {
    const before = "aaaa wrongg bbbb badd";
    const marks = [{ start: 5, length: 6 }, { start: 17, length: 4 }];
    expect(InvisibleCharOverlay.shiftMarks(before, "XX" + before, marks)).toEqual([{ start: 7, length: 6 }, { start: 19, length: 4 }]);
    expect(InvisibleCharOverlay.shiftMarks(before, before.replace("wrongg", "wrong"), marks)).toEqual([{ start: 16, length: 4 }]);
    expect(InvisibleCharOverlay.shiftMarks(before, before + "!", marks)).toEqual(marks);
    const { textarea, overlay } = setup(before);
    overlay.attach();
    overlay.setSpellMarks(before, marks);
    flush();
    textarea.value = "XX" + before;
    textarea.dispatchEvent(new Event("input"));
    flush();
    expect([...layer().querySelectorAll(".spell-miss")].map((s) => s.textContent)).toEqual(["wrongg", "badd"]);
  });
});

describe("the wavy lines in a block editor (INV-114 (1)(3)(4))", () => {
  const marked = new Marked();
  marked.use(markedKatex({ throwOnError: false }));
  let s;
  afterEach(() => {
    s?.teardown();
    s = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** Summary: the edit stack with a spelling service on its host. */
  async function setupSpelling(md, { loaded = true } = {}) {
    s = await setupEdit(md);
    const dictionary = new SpellDictionary(["receive", "here", "text", "some", "code"].map((w) => [w, 0]));
    let ready = loaded ? dictionary : null;
    s.host.spelling = {
      ignored: new Set(),
      lex: (text) => marked.lexer(text),
      peek: vi.fn(() => ready),
      load: vi.fn(() => {
        ready = dictionary;
        return Promise.resolve(dictionary);
      }),
    };
    return s;
  }
  const open = (start) => {
    const el = s.block((b) => b.raw.startsWith(start)).el;
    tap(el.firstElementChild ?? el);
    return s.editor();
  };
  const marks = () => [...s.preview.querySelectorAll(".md-invisible-overlay .spell-miss")].map((m) => m.textContent);
  const nextFrames = async () => {
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
  };

  it("AT-SPO-04 opening checks at the next turn, not in the opening task; a key only sets the timer", async () => {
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

  it("AT-SPO-05 not while an IME composes; its end checks again", async () => {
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

  it("AT-SPO-06 no wavy lines in a code block's editor; the dictionary runs at the first check if it has not", async () => {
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

  it("AT-SPO-07 after Ignore, the open editor is checked again", async () => {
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
});
