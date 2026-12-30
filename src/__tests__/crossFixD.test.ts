// Spec: AT-XFD, INV-14, INV-55, INV-80, INV-88, INV-120, INV-128, INV-144, INV-148.
// Summary: The tests shall cover Find and the reading position across redraws, delayed work and code edits.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CodeEditHistory from "../js/classes/CodeEditHistory.ts";
import ScrollMemento from "../js/classes/ScrollMemento.ts";
import SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import { CONFIG } from "../js/config.ts";
import { dropEvent, setupApp, settle } from "./helpers/appStack.ts";
import type { TestApp } from "./helpers/appStack.ts";
import { keydown } from "./helpers/editDom.ts";
import { deferred } from "./helpers/fakeFs.ts";
import { fakeBackground } from "./helpers/fakeWorker.ts";

vi.mock("../js/utils.ts", async () => ({
  ...(await vi.importActual("../js/utils.ts")),
  applyTheme: vi.fn(),
  showToast: vi.fn(),
  waitForDOMStability: vi.fn().mockResolvedValue(true),
}));

vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

let app: TestApp;

/** Spec: INV-55. @purity non-pure */
async function drop(name: string, text: string) {
  document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 })));
  await settle();
}

/** Spec: INV-80. @purity non-pure */
function find(query: string) {
  app.search.open();
  app.searchEl.input.value = query;
  app.ui.turn.run(() => app.search._search());
}

/** Spec: INV-80 (4). @purity semi-pure-mutable */
function markedText() {
  const marks = CSS.highlights as unknown as Map<string, Set<Range>>;
  return [...(marks.get("grsmd-find-current") ?? [])].map((range) => [range.toString(), range.startContainer.isConnected]);
}

/** Spec: INV-80 (5), INV-88. @purity non-pure */
async function editCode(text: string) {
  await drop("sample.json", text);
  app.elements.editBtn.click();
  const editor = app.codeEdit.openCodeEditor();
  if (!editor) throw new Error("The code editor did not open");
  find("cat");
  app.searchEl.replaceInput.value = "dog";
  return editor;
}

beforeEach(async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.stubGlobal("Highlight", class extends Set<Range> {
    constructor(...ranges: Range[]) {
      super(ranges);
    }
  });
  vi.stubGlobal("CSS", { highlights: new Map() });
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  app = await setupApp({ withSearch: true, codeEditor: true });
  vi.spyOn(app.search.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
});

afterEach(() => {
  app?.teardown();
  vi.useRealTimers();
  delete (Range.prototype as Partial<Range>).getBoundingClientRect;
  delete (Range.prototype as Partial<Range>).getClientRects;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AT-XFD Find, drawing and code history", () => {
  it("AT-XFD-01 should release a superseded hold without restoring it and start the queued document at zero", async () => {
    await drop("first.md", "First\n\nSecond\n");
    const scroll = app.search.scrollMemento;
    const block = app.preview.firstElementChild!;
    vi.spyOn(scroll, "captureBlockPlace").mockReturnValue({
      element: block, index: 0, count: app.preview.childElementCount, offsetTop: -300,
    });
    const restore = vi.spyOn(scroll, "restoreAnchor").mockImplementation(() => {
      app.preview.scrollTop = 300;
    });
    const entered = deferred();
    const release = deferred();
    vi.spyOn(app.drawing.sending, "takePlantUmlStep").mockImplementationOnce(() => {
      entered.resolve();
      return release.promise;
    });
    const first = app.drawing.rendering.reRender("dark");
    await entered.promise;
    restore.mockClear();
    app.preview.scrollTop = 0;
    const second = app.ui.turn.run(() => app.drawing.viewKind.loadMarkdown("Third\n\nFourth\n", "light"));
    // Why: The opening reset comes before the queued drawing gets control of the preview.
    app.preview.scrollTop = 75;
    release.resolve();
    await Promise.all([first, second]);
    expect(restore).not.toHaveBeenCalled();
    expect(app.preview.scrollTop).toBe(0);
  });

  it("AT-XFD-02 should mark the current Markdown match on the new elements after a theme switch and Reload without scrolling", async () => {
    const body = "needle\n\nanother needle\n";
    await drop("first.md", body);
    find("needle");
    app.search._step(1);
    const scroll = vi.mocked(app.search.scrollMemento.scrollTargetTo);
    scroll.mockClear();
    const count = app.searchEl.count.textContent;
    const original = app.search.matchHighlight.markedBlock();
    await app.ui.turn.run(() => app.ui.renderWithTheme("dark"));
    expect(original?.isConnected).toBe(false);
    expect(app.preview.querySelector(".find-hit")?.textContent).toContain("another needle");
    expect(markedText()).toEqual([["needle", true]]);
    await app.ui.turn.run(() => app.drawing.viewKind.loadMarkdown(body, "dark", { isReload: true }));
    expect(app.preview.querySelector(".find-hit")?.textContent).toContain("another needle");
    expect(markedText()).toEqual([["needle", true]]);
    expect(app.searchEl.count.textContent).toBe(count);
    expect(scroll).not.toHaveBeenCalled();
  });

  it("AT-XFD-03 should restore the mark after a late library replaces the drawn text", async () => {
    await drop("first.md", "needle\n");
    find("needle");
    const scroll = vi.mocked(app.search.scrollMemento.scrollTargetTo);
    scroll.mockClear();
    const paragraph = app.preview.querySelector("p")!;
    vi.spyOn(app.markdownRenderer, "highlightPending").mockImplementation(() => {
      paragraph.replaceChildren(document.createTextNode("needle"));
    });
    app.drawing.redrawing.redrawShownWithout("hljs", null);
    await app.drawing.queue.rendered();
    expect(markedText()).toEqual([["needle", true]]);
    expect(scroll).not.toHaveBeenCalled();
  });

  it("AT-XFD-04 should keep the horizontal position on every vertical attempt and the final correction", () => {
    const scroll = new ScrollMemento(app.preview);
    scroll.isDocumentScrollUsed = true;
    vi.stubGlobal("scrollX", 412);
    vi.stubGlobal("scrollY", 0);
    let y = 0;
    const move = vi.fn((_x: number, requested: number) => {
      y = Math.floor(requested / 2) * 2;
    });
    vi.stubGlobal("scrollTo", move);
    const line = document.createElement("div");
    vi.spyOn(line, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    vi.spyOn(line, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 100.7 - y, 20, 10));
    scroll.restoreAnchor({ offsetTop: 0 }, line);
    expect(move.mock.calls.length).toBeGreaterThan(2);
    expect(move.mock.calls.at(-1)).toEqual([412, 100.7]);
    expect(move.mock.calls.every(([x]) => x === 412)).toBe(true);
    move.mockClear();
    scroll.restore(20);
    expect(move.mock.calls.every(([x]) => x === 412)).toBe(true);
    expect(move).toHaveBeenCalledWith(412, 20);
  });

  it("AT-XFD-05 should finish a delayed reveal once at the actual next range without selecting it again", async () => {
    const editor = await editCode(`"cat${"x".repeat(60000)}cat"`);
    const select = vi.spyOn(editor, "select");
    const range = document.createRange();
    const layer = document.createElement("span");
    layer.textContent = "cat";
    app.preview.append(layer);
    range.selectNodeContents(layer.firstChild!);
    range.getBoundingClientRect = () => new DOMRect(60000, 0, 24, 10);
    let ready = false;
    vi.spyOn(editor, "rangeOf").mockImplementation(() => ready ? range : null);
    const sideways = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    app.searchEl.replaceOne.click();
    await settle();
    expect(select).toHaveBeenCalledExactlyOnceWith(60004, 60007);
    expect(sideways).not.toHaveBeenCalled();
    const vertical = vi.mocked(app.search.scrollMemento.scrollTargetTo);
    vertical.mockClear();
    ready = true;
    editor.recolor();
    expect(sideways).toHaveBeenCalledTimes(1);
    expect(sideways.mock.calls[0][0]).toBeGreaterThan(0);
    expect(vertical).toHaveBeenCalledTimes(1);
    expect(markedText()).toEqual([["cat", true]]);
    app.search.refresh();
    expect(sideways).toHaveBeenCalledTimes(1);
    expect(vertical).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledTimes(1);
  });

  it("AT-XFD-06 should cancel a regex replacement when another Markdown session has identical text", async () => {
    const body = "cat cat\n";
    await drop("first.md", body);
    app.elements.editBtn.click();
    app.searchEl.regex.setAttribute("aria-pressed", "true");
    find("cat");
    await settle();
    const count = app.searchEl.count.textContent;
    const work = fakeBackground("waits");
    app.search._regexTask = app.search._replacement._regexTask = work.task;
    app.searchEl.replaceInput.value = "dog";
    app.searchEl.replaceAll.click();
    await settle();
    const worker = work.workers[0];
    worker.send({ kind: "started" });
    expect(worker.tasks[0].kind).toBe("replace");
    const firstId = app.drawing.body.getDocumentId();
    await drop("second.md", body);
    expect(app.drawing.body.getDocumentId()).not.toBe(firstId);
    expect(worker.isEnded).toBe(true);
    worker.answer();
    await settle();
    expect(app.drawing.body.getBody()).toBe(body);
    expect(app.drawing.body.canUndo()).toBe(false);
    expect(app.searchEl.count.textContent).toBe(count);
  });

  it("AT-XFD-07 should keep all thirty real changes when a closed typing step cancels itself", () => {
    const history = new CodeEditHistory({ now: () => 0 });
    history.reset("{}", 0, 0);
    for (const size of Array.from({ length: 30 }, (_, index) => index + 1)) {
      history.recordOperation(" ".repeat(size) + "{}", size, size);
    }
    const before = " ".repeat(30) + "{}";
    history.recordTyping("x" + before, 1, 1);
    history.recordTyping(before, 0, 0);
    history.noteCaretMove();
    history.shrinkClosedSteps();
    const undone = Array.from({ length: 30 }, () => history.undo());
    expect(undone.at(-1)?.text).toBe("{}");
    expect(history.canUndo()).toBe(false);
  });

  it("AT-XFD-08 should redo Replace with its automatic next selection despite a later selection", async () => {
    const editor = await editCode('["cat","cat"]');
    const input = editor.input!;
    app.searchEl.replaceOne.click();
    await settle();
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['["dog","cat"]', 8, 11]);
    editor.select(1, 1);
    expect(editor.undo()).toBe(true);
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['["cat","cat"]', 2, 5]);
    expect(editor.redo()).toBe(true);
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['["dog","cat"]', 8, 11]);
  });

  it("AT-XFD-09 should ignore a held Escape in either Find field and close on a fresh press", async () => {
    await drop("first.md", "needle\n");
    app.elements.editBtn.click();
    find("needle");
    for (const field of [app.searchEl.input, app.searchEl.replaceInput]) {
      field.focus();
      const repeat = keydown(field, "Escape", { repeat: true });
      expect(repeat.defaultPrevented).toBe(true);
      expect(app.search.isShown()).toBe(true);
    }
    keydown(app.searchEl.replaceInput, "Escape");
    expect(app.search.isShown()).toBe(false);
  });

  /** Spec: INV-80, INV-144. @purity non-pure */
  it("AT-XFD-10 should count a typed query in the opened document without moving there", async () => {
    await drop("first.md", "cat\n");
    const timer = window.setTimeout.bind(window);
    const clear = window.clearTimeout.bind(window);
    const pending = vi.fn();
    /** @purity non-pure */
    vi.stubGlobal("setTimeout", (call: TimerHandler, delay?: number) => {
      if (delay !== 150 || typeof call !== "function") return timer(call, delay);
      pending.mockImplementation(call as () => void);
      return 0;
    });
    vi.stubGlobal("clearTimeout", clear);
    app.search.open();
    app.searchEl.input.value = "cat";
    app.searchEl.input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(pending.getMockImplementation()).toBeDefined();
    await drop("second.md", "Start\n\nA distant cat\n\nAnother cat\n");
    const scroll = vi.mocked(app.search.scrollMemento.scrollTargetTo);
    scroll.mockClear();
    pending();
    expect(scroll).not.toHaveBeenCalled();
    expect(app.searchEl.count.textContent).toContain("2");
  });

  /** Spec: INV-80, INV-128. @purity non-pure */
  it("AT-XFD-11 should accept the new regex search when Down cancels an obsolete replacement", async () => {
    const editor = await editCode('["cat","cat"]');
    app.searchEl.regex.setAttribute("aria-pressed", "true");
    find("cat");
    await settle();
    const work = fakeBackground("waits");
    app.search._regexTask = app.search._replacement._regexTask = work.task;
    app.searchEl.replaceAll.click();
    const old = work.workers[0];
    old.send({ kind: "started" });
    expect(old.tasks[0].kind).toBe("replace");
    const input = editor.input!;
    input.focus();
    input.setRangeText("new ", 2, 2, "end");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    app.searchEl.input.focus();
    app.search._step(1);
    const next = work.workers[1];
    next.send({ kind: "started" });
    expect(next.tasks[0].kind).toBe("find");
    await Promise.resolve();
    await Promise.resolve();
    next.answer();
    await settle();
    expect(old.isEnded).toBe(true);
    expect(input.value).toBe('["new cat","cat"]');
    expect(input.selectionStart).toBe(6);
    expect(input.selectionEnd).toBe(9);
  });

  /** Spec: INV-80. @purity non-pure */
  it("AT-XFD-12 should cancel replacement movement when Find is closed and reopened", async () => {
    await drop("first.md", "cat\n\ncat\n");
    app.elements.editBtn.click();
    find("cat");
    app.searchEl.replaceInput.value = "dog";
    const release = deferred();
    const replace = app.search.documents.replaceBody.bind(app.search.documents);
    /** @purity non-pure */
    vi.spyOn(app.search.documents, "replaceBody").mockImplementationOnce(async (...args) => {
      await replace(...args);
      await release.promise;
    });
    app.searchEl.replaceOne.click();
    await settle();
    expect(app.drawing.body.getBody()).toBe("dog\n\ncat\n");
    app.search.hide();
    app.search.open();
    const scroll = vi.mocked(app.search.scrollMemento.scrollTargetTo);
    scroll.mockClear();
    release.resolve();
    await settle();
    expect(scroll).not.toHaveBeenCalled();
  });

  /** Spec: INV-144. @purity non-pure */
  it("AT-XFD-13 should reset both scroll axes when opening another Markdown document", async () => {
    await drop("first.md", "First\n");
    app.search.scrollMemento.isDocumentScrollUsed = true;
    app.preview.scrollLeft = 250;
    vi.stubGlobal("scrollX", 412);
    vi.stubGlobal("scrollY", 180);
    const move = vi.fn();
    vi.stubGlobal("scrollTo", move);
    await drop("second.md", "Second\n");
    expect(app.preview.scrollLeft).toBe(0);
    expect(move).toHaveBeenCalledWith(0, 0);
  });

  /** Spec: INV-144. @purity non-pure */
  it("AT-XFD-14 should reset the open position when code replaces a view scrolled during the wait", async () => {
    const renderer = new SourceFileRenderer(CONFIG, app.preview, null, false, vi.fn());
    const release = deferred();
    vi.spyOn(renderer, "_waitForHljs").mockReturnValueOnce(release.promise);
    const shown = renderer.render(new File(["line\n"], "new.txt"), /** @purity pure */ () => true, "line\n", vi.fn());
    app.preview.scrollTop = 150;
    app.preview.scrollLeft = 80;
    vi.stubGlobal("scrollY", 150);
    const move = vi.fn();
    vi.stubGlobal("scrollTo", move);
    release.resolve();
    await shown;
    expect([app.preview.scrollLeft, app.preview.scrollTop]).toEqual([0, 0]);
    expect(move).toHaveBeenCalledWith(0, 0);
  });

  /** Spec: INV-78, INV-144. @purity non-pure */
  it("AT-XFD-15 should release the old reading anchor when a delayed diagram finishes after opening code", async () => {
    await drop("first.md", "> Old block\n");
    const release = deferred<boolean>();
    const restore = vi.spyOn(app.search.scrollMemento, "restoreReadingAnchor");
    /** @purity non-pure */
    const drawing = app.drawing.place.keepPlaceWhile(() => release.promise);
    await drop("second.json", "{}\n");
    restore.mockClear();
    release.resolve(true);
    await drawing;
    expect(restore).not.toHaveBeenCalled();
  });

  /** Spec: INV-80, INV-144. @purity non-pure */
  it("AT-XFD-16 should keep both scroll coordinates when late colors redraw the code", async () => {
    const renderer = new SourceFileRenderer(CONFIG, app.preview, null, false, vi.fn());
    const text = "const a = 1;\n";
    await renderer.render(new File([text], "new.js"), /** @purity pure */ () => true, text, vi.fn());
    renderer._shown = { text };
    renderer._colorizer = new HljsColorizer();
    vi.stubGlobal("scrollX", 412);
    vi.stubGlobal("scrollY", 73);
    const move = vi.fn();
    vi.stubGlobal("scrollTo", move);
    renderer.recolor();
    expect(app.preview.querySelector(".hljs-keyword")).not.toBeNull();
    expect(move).toHaveBeenCalledExactlyOnceWith(412, 73);
  });

  /** Spec: INV-88. @purity non-pure */
  it("AT-XFD-17 should cap closed typing history before a typing pause", () => {
    const history = new CodeEditHistory({ now: /** @purity pure */ () => 0 });
    history.reset("", 0, 0);
    for (const size of Array.from({ length: 40 }, /** @purity pure */ (_, index) => index + 1)) {
      history.recordTyping("x".repeat(size), size, size);
      history.noteCaretMove();
    }
    expect(history._undo).toHaveLength(30);
    const undone = Array.from({ length: 30 }, /** @purity non-pure */ () => history.undo());
    expect(undone.at(-1)?.text).toBe("x".repeat(10));
    expect(history.canUndo()).toBe(false);
  });
});
