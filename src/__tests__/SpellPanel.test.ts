import { describe, it, expect, vi, beforeEach } from "vitest";
import { Marked } from "marked";
import { mathExtension } from "./helpers/math.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import SpellPanel, { suspectEntries } from "../js/classes/SpellPanel.ts";
import { SpellDictionary } from "../js/spellCheck.ts";
import { spellWordsOf } from "../js/spellWords.ts";
import { CONFIG } from "../js/config.ts";
import type ScrollMemento from "../js/classes/ScrollMemento.ts";

// Why: This is the lexer as the core has it, and a small dictionary.
const marked = new Marked();
marked.use(mathExtension());
const lex = (text: string) => marked.lexer(text);
const WORDS = ["receive", "relieve", "language", "languages", "file", "this", "with", "text", "word", "words", "here", "some"];
const dictionary = new SpellDictionary(WORDS.map((w) => [w, 0]));

/** Why: setup makes a window over a fake document whose blocks are its paragraphs (split at blank lines). */
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function setup(body: string, { loaded = true, fails = false }: { loaded?: boolean; fails?: boolean } = {}) {
  document.body.innerHTML = `
    <button id="spellBtn" disabled></button>
    <div id="sidePanels"><div id="spellPanel" hidden><button id="spellClose"></button><p id="spellStatus" hidden></p><ul id="spellList"></ul></div></div>
    <div id="preview"></div>`;
  const doc = { body };
  const blocksOf = () => {
    const blocks = [];
    let start = 0;
    for (const part of doc.body.split("\n\n")) {
      blocks.push({ id: blocks.length, start, text: part });
      start += part.length + 2;
    }
    return blocks;
  };
  const preview = document.getElementById("preview") as HTMLElement;
  const draw = () => preview.replaceChildren(...blocksOf().map((b) => Object.assign(document.createElement("p"), { textContent: b.text })));
  draw();
  const model = {
    blockIdAt: (offset: number) => [...blocksOf()].reverse().find((b) => b.start <= offset)?.id ?? null,
    startOffsetOf: (id: number) => blocksOf()[id].start,
  };
  const documents = {
    getModel: () => model,
    getBody: () => doc.body,
    blockElement: (id: number) => preview.children[id] ?? null,
    replaceBody: vi.fn((text) => {
      doc.body = text;
      draw();
      return Promise.resolve();
    }),
  };
  let ready = loaded ? dictionary : null;
  let resolveLoad: () => void;
  const ignored = new Set<string>();
  const spelling = {
    ignored,
    ignore: (key: string) => void ignored.add(key),
    lex,
    peek: () => ready,
    load: vi.fn(() =>
      fails
        ? Promise.reject(new Error("no"))
        : new Promise((resolve) => {
            resolveLoad = () => {
              ready = dictionary;
              resolve(dictionary);
            };
          }),
    ),
  };
  const host = { turn: new EventTurn(), beforeReplace: vi.fn((then: () => void) => (then(), true)), spelling, onIgnoredChanged: vi.fn() };
  const idleTasks: (() => void)[] = [];
  const scrollMemento = { shownTopEdge: () => 0, shownRightEdge: () => 800, scrollTargetTo: vi.fn() };
  const panel = new SpellPanel(
    {
      button: byId<HTMLButtonElement>("spellBtn"),
      column: byId("sidePanels"),
      panel: byId("spellPanel"),
      close: byId<HTMLButtonElement>("spellClose"),
      status: byId("spellStatus"),
      list: byId("spellList"),
    },
    scrollMemento as unknown as ScrollMemento,
    documents as unknown as ConstructorParameters<typeof SpellPanel>[2],
    host as unknown as ConstructorParameters<typeof SpellPanel>[3],
    CONFIG.messages.spell,
    CONFIG.spell,
    { idle: (task) => idleTasks.push(task) },
  );
  panel.setMode("markdown");
  const rows = () => [...document.querySelectorAll(".spell-row")].map((r) => (r.querySelector(".spell-word") as Element).textContent);
  const row = (key: string) => document.querySelector(`.spell-row[data-spell-key="${key}"]`);
  const runIdle = () => {
    while (idleTasks.length > 0) (idleTasks.shift() as () => void)();
  };
  return { panel, doc, documents, host, spelling, rows, row, runIdle, resolveLoad: () => resolveLoad(), scrollMemento, preview };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("SpellPanel (INV-113)", () => {
  it("AT-SPP-01 should open and close, with [Spelling] on in the Markdown view only", () => {
    const { panel } = setup("Some text here.");
    const button = document.getElementById("spellBtn") as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    button.click();
    expect(panel.isShown()).toBe(true);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    button.click();
    expect(panel.isShown()).toBe(false);
    panel.open();
    panel.setMode("code");
    expect(panel.isShown()).toBe(false);
    expect(button.disabled).toBe(true);
    panel.setMode("unrendered");
    expect(button.disabled).toBe(true);
  });

  it("AT-SPP-02 should list one row per word whatever its case, as it is written where it first appears and in that order, with the count, and at most maxListed", () => {
    const { panel, rows } = setup("Some langauge text.\n\nRecieve this langauge and recieve Langauge here.");
    panel.open();
    expect(rows()).toEqual(["langauge (3)", "Recieve (2)"]);
    const many = Array.from({ length: CONFIG.spell.maxListed + 3 }, (_, i) => `zzq${"abcdefghij"[i % 10]}${"abcdefghij"[Math.floor(i / 10) % 10]}${"abcdefghij"[Math.floor(i / 100) % 10]}`).join(" ");
    const big = setup(many);
    big.panel.open();
    expect(big.rows()).toHaveLength(CONFIG.spell.maxListed);
    expect((document.getElementById("spellStatus") as HTMLElement).textContent).toBe(CONFIG.messages.spell.more(CONFIG.spell.maxListed));
    const clean = setup("Some text here.");
    clean.panel.open();
    expect((document.getElementById("spellStatus") as HTMLElement).textContent).toBe(CONFIG.messages.spell.none);
  });

  it("AT-SPP-15 should give each word a decorative arrow and report whether its suggestions are shown", () => {
    const { panel, rows } = setup("Some langauge here.\n\nRecieve this langauge.");
    panel.open();
    const buttons = () => [...document.querySelectorAll<HTMLButtonElement>(".spell-word")];
    const expanded = () => buttons().map((button) => button.getAttribute("aria-expanded"));

    expect(rows()).toEqual(["langauge (2)", "Recieve"]);
    expect(expanded()).toEqual(["false", "false"]);
    for (const button of buttons()) {
      expect(button.lastElementChild?.matches('.spell-word-arrow[aria-hidden="true"]')).toBe(true);
    }

    buttons()[0].click();
    expect(expanded()).toEqual(["true", "false"]);
    expect(buttons()[0].closest(".spell-row")?.querySelector(".spell-suggestions")).not.toBeNull();
    buttons()[1].click();
    expect(expanded()).toEqual(["false", "true"]);
    expect(buttons()[0].closest(".spell-row")?.querySelector(".spell-suggestions")).toBeNull();
    expect(rows()).toEqual(["langauge (2)", "Recieve"]);
  });

  it("AT-SPP-03 should go to the next place on each press of a row, round to the first, as Find goes", () => {
    const { panel, row, preview, scrollMemento } = setup("Some langauge text.\n\nThis langauge here.");
    panel.open();
    ((row("langauge") as Element).querySelector(".spell-word") as HTMLElement).click();
    expect((preview as HTMLElement).children[0].classList.contains("spell-hit")).toBe(true);
    ((row("langauge") as Element).querySelector(".spell-word") as HTMLElement).click();
    expect((preview as HTMLElement).children[0].classList.contains("spell-hit")).toBe(false);
    expect((preview as HTMLElement).children[1].classList.contains("spell-hit")).toBe(true);
    ((row("langauge") as Element).querySelector(".spell-word") as HTMLElement).click();
    expect((preview as HTMLElement).children[0].classList.contains("spell-hit")).toBe(true);
    expect(scrollMemento.scrollTargetTo).toHaveBeenCalledTimes(3);
    expect(((row("langauge") as Element).querySelector(".spell-word") as Element).getAttribute("aria-pressed")).toBe("true");
  });

  it("AT-SPP-04 should show suggestions under the selected row and turn them on in the edit mode only", () => {
    const { panel, row } = setup("Some langauge text.");
    panel.open();
    ((row("langauge") as Element).querySelector(".spell-word") as HTMLElement).click();
    const first = (row("langauge") as Element).querySelector(".spell-suggestion") as HTMLButtonElement;
    expect(first.textContent).toBe("language");
    expect(first.disabled).toBe(true);
    expect(first.title).toBe(CONFIG.messages.spell.editOnly);
    panel.setReplaceEnabled(true);
    expect(((row("langauge") as Element).querySelector(".spell-suggestion") as HTMLButtonElement).disabled).toBe(false);
    const none = setup("Some qqqqqqqqqq text.");
    none.panel.open();
    ((none.row("qqqqqqqqqq") as Element).querySelector(".spell-word") as HTMLElement).click();
    expect(((none.row("qqqqqqqqqq") as Element).querySelector(".spell-no-suggestions") as Element).textContent).toBe(CONFIG.messages.spell.noSuggestions);
  });

  it("AT-SPP-05 should replace with a suggestion the place gone to, commit first, call replaceBody once and keep the capital, and not replace a changed place", async () => {
    const { panel, row, doc, documents, host } = setup("Recieve this.\n\nSome recieve here.");
    panel.open();
    panel.setReplaceEnabled(true);
    ((row("recieve") as Element).querySelector(".spell-word") as HTMLElement).click();
    ((row("recieve") as Element).querySelector(".spell-suggestion") as HTMLElement).click();
    await flush();
    expect(host.beforeReplace).toHaveBeenCalledTimes(1);
    expect(documents.replaceBody).toHaveBeenCalledTimes(1);
    expect(documents.replaceBody).toHaveBeenCalledWith("Receive this.\n\nSome recieve here.", 0);
    expect(doc.body).toBe("Receive this.\n\nSome recieve here.");
    // Why: the same word is still there, so the window went on to it.
    expect(((row("recieve") as Element).querySelector(".spell-word") as Element).getAttribute("aria-pressed")).toBe("true");

    const changed = setup("Some recieve here.");
    changed.panel.open();
    changed.panel.setReplaceEnabled(true);
    ((changed.row("recieve") as Element).querySelector(".spell-word") as HTMLElement).click();
    changed.host.beforeReplace.mockImplementation((then) => {
      changed.doc.body = "Some changed here.";
      then();
      return true;
    });
    ((changed.row("recieve") as Element).querySelector(".spell-suggestion") as HTMLElement).click();
    expect(changed.documents.replaceBody).not.toHaveBeenCalled();
    expect(changed.rows()).toEqual(["changed"]);
  });

  it("AT-SPP-06 should keep on Ignore the word in memory only, staying for the next documents", () => {
    const storage = vi.spyOn(Storage.prototype, "setItem");
    const { panel, row, rows, spelling, host } = setup("Firefox text and Firefox here.");
    panel.open();
    ((row("firefox") as Element).querySelector(".spell-ignore") as HTMLElement).click();
    expect(rows()).toEqual([]);
    expect(spelling.ignored.has("firefox")).toBe(true);
    expect(host.onIgnoredChanged).toHaveBeenCalledTimes(1);
    expect(storage).not.toHaveBeenCalled();
    expect(document.cookie).toBe("");
    expect(suspectEntries(spellWordsOf("Firefox here", lex), dictionary, spelling.ignored as unknown as Set<string>)).toEqual([]);
  });

  it("AT-SPP-07 should check a change again once, when idle, and only while shown", () => {
    const { panel, doc, rows, runIdle, spelling } = setup("Some text here.");
    const read = vi.spyOn(spelling, "lex");
    panel.refresh();
    runIdle();
    panel.open();
    expect(rows()).toEqual([]);
    doc.body = "Some wierd text.";
    read.mockClear();
    panel.refresh();
    panel.refresh();
    expect(rows()).toEqual([]);
    runIdle();
    expect(rows()).toEqual(["wierd"]);
    expect(read).toHaveBeenCalledTimes(1);
    panel.hide();
    doc.body = "Some wierd and qqqqq text.";
    panel.refresh();
    runIdle();
    expect(rows()).toEqual(["wierd"]);
  });

  it("AT-SPP-08 should close the window at once on Esc inside it and not let Esc reach the page", () => {
    const { panel } = setup("Some langauge text.");
    panel.open();
    const pageKeys = vi.fn();
    document.addEventListener("keydown", pageKeys);
    (document.querySelector(".spell-word") as Element).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(panel.isShown()).toBe(false);
    expect(pageKeys).not.toHaveBeenCalled();
    document.removeEventListener("keydown", pageKeys);
  });

  it.each([
    ["is composed", { isComposing: true }],
    ["has the key code of the IME", { keyCode: 229 }],
  ])("AT-SPP-08b (INV-113 (10-a)) should keep the window open when an Esc %s", (_how, init) => {
    const { panel } = setup("Some langauge text.");
    panel.open();
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init });
    (document.querySelector(".spell-word") as Element).dispatchEvent(esc);
    expect(panel.isShown()).toBe(true);
    expect(esc.defaultPrevented).toBe(false);
  });

  it("AT-SPP-09 should wait for the dictionary and then list, and say so for a dictionary that fails", async () => {
    const waiting = setup("Some langauge text.", { loaded: false });
    waiting.panel.open();
    expect((document.getElementById("spellStatus") as HTMLElement).textContent).toBe(CONFIG.messages.spell.loading);
    expect(waiting.spelling.load).toHaveBeenCalledTimes(1);
    waiting.resolveLoad();
    await flush();
    expect(waiting.rows()).toEqual(["langauge"]);

    const failing = setup("Some langauge text.", { loaded: false, fails: true });
    failing.panel.open();
    await flush();
    expect((document.getElementById("spellStatus") as HTMLElement).textContent).toBe(CONFIG.messages.spell.failed);
  });

  it("AT-SPP-10 should keep the row of a press that commits an editor, with the check waiting until the press ends, and act on the click", () => {
    const { panel, doc, rows, row, runIdle, scrollMemento } = setup("Some langauge text.\n\nSome words here.");
    panel.open();
    const word = (row("langauge") as Element).querySelector(".spell-word") as HTMLElement;
    // Why: The press commits an editor (the document changes), and the commit asks for a check.
    word.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    doc.body = "Some langauge text.\n\nSome wordds here.";
    panel.refresh();
    runIdle();
    expect(word.isConnected).toBe(true);
    expect(rows()).toEqual(["langauge"]);
    word.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
    word.click();
    expect(scrollMemento.scrollTargetTo).toHaveBeenCalledTimes(1);
    // Why: The click checked the changed document first and then went to the word.
    expect(rows()).toEqual(["langauge", "wordds"]);
    expect((row("langauge") as Element).querySelector(".spell-suggestion")).not.toBeNull();
    runIdle();
    expect(rows()).toEqual(["langauge", "wordds"]);
  });

  it("AT-SPP-11 should move the focus after Ignore to the row that took its place, else the one before, else [x]", () => {
    const { panel, row } = setup("Some langauge and wordds and qqqqq text.");
    panel.open();
    const ignore = (key: string) => {
      const button = (row(key) as Element).querySelector(".spell-ignore") as HTMLElement;
      button.focus();
      button.click();
    };
    ignore("langauge");
    expect(document.activeElement).toBe((row("wordds") as Element).querySelector(".spell-word"));
    ignore("qqqqq");
    expect(document.activeElement).toBe((row("wordds") as Element).querySelector(".spell-word"));
    ignore("wordds");
    expect(document.activeElement).toBe(document.getElementById("spellClose"));
  });

  it("AT-SPP-12 should make the check wait on a tap past pointerup until the click, end a press with no click by a timer and not hold it for other buttons", () => {
    vi.useFakeTimers();
    try {
      const { panel, doc, rows, row, runIdle } = setup("Some langauge text.\n\nSome words here.");
      panel.open();
      const word = (row("langauge") as Element).querySelector(".spell-word") as HTMLElement;
      // Why: Touch commits the editor on pointerup, after the window has seen the finger lift.
      word.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      word.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
      doc.body = "Some langauge text.\n\nSome wordds here.";
      panel.refresh();
      runIdle();
      vi.advanceTimersByTime(300);
      expect(word.isConnected).toBe(true);
      expect(rows()).toEqual(["langauge"]);
      word.click();
      expect(rows()).toEqual(["langauge", "wordds"]);

      // Why: A finger that leaves the row lifts with no click, so only the timer can end the press.
      doc.body = "Some langauge text.\n\nSome qqqqq here.";
      ((row("langauge") as Element).querySelector(".spell-word") as Element).dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      window.dispatchEvent(new MouseEvent("pointerup", { button: 0 }));
      panel.refresh();
      runIdle();
      expect(rows()).toEqual(["langauge", "wordds"]);
      vi.advanceTimersByTime(1000);
      runIdle();
      expect(rows()).toEqual(["langauge", "qqqqq"]);

      // Why: A press lifted with no click and then a second press held past the first one's timer is still held.
      doc.body = "Some langauge text.\n\nSome zzzzz here.";
      const pressAgain = () => ((row("langauge") as Element).querySelector(".spell-word") as Element).dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      pressAgain();
      window.dispatchEvent(new MouseEvent("pointerup", { button: 0 }));
      vi.advanceTimersByTime(500);
      pressAgain();
      vi.advanceTimersByTime(1100);
      panel.refresh();
      runIdle();
      expect(rows()).toEqual(["langauge", "qqqqq"]);
      window.dispatchEvent(new MouseEvent("pointercancel"));
      runIdle();
      expect(rows()).toEqual(["langauge", "zzzzz"]);

      doc.body = "Some langauge text.";
      ((row("langauge") as Element).querySelector(".spell-word") as Element).dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 2 }));
      panel.refresh();
      runIdle();
      expect(rows()).toEqual(["langauge"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("AT-SPP-13 should also take away on Ignore the rows it makes known (the possessive of the word)", () => {
    const { panel, row, rows } = setup("Firefox and Firefox's text and wordds.");
    panel.open();
    expect(rows()).toEqual(["Firefox", "Firefox's", "wordds"]);
    ((row("firefox") as Element).querySelector(".spell-ignore") as HTMLElement).click();
    expect(rows()).toEqual(["wordds"]);

    // Why: The possessive's row was selected and gone to, so its selection and frame go with it.
    const selected = setup("Firefox and Firefox's text.");
    selected.panel.open();
    ((selected.row("firefox's") as Element).querySelector(".spell-word") as HTMLElement).click();
    expect((selected.preview as HTMLElement).querySelector(".spell-hit")).not.toBeNull();
    ((selected.row("firefox") as Element).querySelector(".spell-ignore") as HTMLElement).click();
    expect(selected.rows()).toEqual([]);
    expect((selected.preview as HTMLElement).querySelector(".spell-hit")).toBeNull();
  });

  it("AT-SPP-14 should still replace the place, moved with the text, after a commit changed the text before it", async () => {
    const { panel, row, doc, documents, host } = setup("First text.\n\nSome langauge here.");
    panel.open();
    panel.setReplaceEnabled(true);
    ((row("langauge") as Element).querySelector(".spell-word") as HTMLElement).click();
    host.beforeReplace.mockImplementation((then) => {
      doc.body = "First text and more.\n\nSome langauge here.";
      then();
      return true;
    });
    ((row("langauge") as Element).querySelector(".spell-suggestion") as HTMLElement).click();
    await flush();
    expect(documents.replaceBody).toHaveBeenCalledWith("First text and more.\n\nSome language here.", 27);

    // Why: A commit that added letters to the word itself makes another word, so nothing is replaced.
    const touched = setup("Some langauge here.");
    touched.panel.open();
    touched.panel.setReplaceEnabled(true);
    ((touched.row("langauge") as Element).querySelector(".spell-word") as HTMLElement).click();
    touched.host.beforeReplace.mockImplementation((then) => {
      touched.doc.body = "Some langauges here.";
      then();
      return true;
    });
    ((touched.row("langauge") as Element).querySelector(".spell-suggestion") as HTMLElement).click();
    expect(touched.documents.replaceBody).not.toHaveBeenCalled();
    expect(touched.rows()).toEqual(["langauges"]);
  });
});
