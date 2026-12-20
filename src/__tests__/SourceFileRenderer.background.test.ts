// Spec: INV-127, AT-SFR-15, AT-SFR-16, AT-SFR-17, AT-SFR-18, AT-SFR-19, AT-SFR-20, AT-SFR-21, AT-SFR-22, AT-SFR-23, AT-SFR-24, AT-SFR-25, AT-SFR-26, AT-SFR-27, AT-SFR-28, AT-SFR-29.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import hljs from "highlight.js/lib/common";
import SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";
import { CONFIG } from "../js/config.ts";
import { fakeBackground, refusedBackground } from "./helpers/fakeWorker.ts";
import type { HLJSApi } from "highlight.js";
import type { ColorTask } from "../js/backgroundTasks.ts";
import type { CodeViewMeta } from "../js/classes/SourceFileRenderer.ts";

const C = CONFIG.codeView;
const EDIT_MAX = CONFIG.codeEdit.highlightMaxChars;

/** Summary: The function shall return JavaScript of at least this many characters. */
const code = (chars: number, name = "a") => `const ${name} = 1;\n`.repeat(Math.ceil(chars / `const ${name} = 1;\n`.length));
const SHORT = code(100);
const LONG = code(C.backgroundColorChars + 1);
// Why: jsdom takes its time for each line, so this text is over the limit with few lines.
const HUGE = `const a = "${"x".repeat(100)}";\n`.repeat(Math.ceil(EDIT_MAX / 100));

let preview: HTMLDivElement;
let recolored: CodeViewMeta[];
let editorTexts: string[];
let editorTold: string[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("scrollTo", vi.fn());
  preview = document.createElement("div");
  document.body.replaceChildren(preview, Object.assign(document.createElement("div"), { id: "toastContainer" }));
  recolored = [];
  editorTexts = [];
  editorTold = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function setup(mode: "answers" | "waits" = "waits", background = fakeBackground(mode, hljs as HLJSApi)) {
  const renderer = new SourceFileRenderer(CONFIG, preview, hljs as HLJSApi, true, null, background.task);
  renderer.setColoringListener({ viewRecolored: (m) => recolored.push(m), editorColorsChanged: (t) => editorTexts.push(t) });
  renderer.setEditorColorsOffTeller((message) => editorTold.push(message));
  return { renderer, workers: background.workers };
}

const fileOf = (name = "a.js") => new File(["x"], name, { lastModified: 1 });
const isColored = () => preview.querySelector(".hljs-keyword") !== null;
const toasts = () => [...document.querySelectorAll(".toast")].map((t) => t.textContent);
/** Summary: The function shall open a text and let the wait for its colors pass. */
async function open(renderer: SourceFileRenderer, text: string, name = "a.js") {
  const rendering = renderer.render(fileOf(name), null, "dark", () => true, text);
  await vi.advanceTimersByTimeAsync(C.colorWaitMs);
  return rendering;
}
/** Summary: The function shall let the worker at work start and answer. */
async function finish(workers: ReturnType<typeof setup>["workers"]) {
  const worker = workers.at(-1) as (typeof workers)[number];
  worker.send({ kind: "started" });
  worker.answer();
  await vi.advanceTimersByTimeAsync(0);
}

describe("SourceFileRenderer: long code in the background (INV-127)", () => {
  it("AT-SFR-15 (1) a long text goes to the worker and not to highlight.js in the page; a short one, or one without a language, is drawn as before", async () => {
    const highlight = vi.spyOn(hljs, "highlight");
    const { renderer, workers } = setup();
    expect((await open(renderer, SHORT))?.language).toBe("javascript");
    expect([highlight.mock.calls.length, workers.length]).toEqual([1, 0]);
    await open(renderer, LONG, "a.txt");
    expect(renderer.highlightText(LONG, "plaintext")).toBe(LONG);
    expect([renderer.isColoringOff(LONG, "plaintext"), workers.length]).toEqual([false, 0]); // Why: A .txt file has the language plaintext, which has no colors to wait for.
    highlight.mockClear();
    const rendering = renderer.render(fileOf(), null, "dark", () => true, LONG);
    await vi.advanceTimersByTimeAsync(1);
    expect(highlight).not.toHaveBeenCalled();
    expect(workers).toHaveLength(1);
    await finish(workers);
    expect((workers[0].tasks[0] as ColorTask).text).toBe(LONG);
    const meta = await rendering;
    expect(meta?.language).toBe("javascript");
    expect([isColored(), recolored.length]).toEqual([true, 0]); // Why: In time, the view is drawn once, in color.
    expect(preview.querySelectorAll(".code-line")).toHaveLength(LONG.split("\n").length);
  });

  it("AT-SFR-16 (1) the colors late: the text shows plain after colorWaitMs, and gets the same colors as highlight.js gives when they come", async () => {
    const { renderer, workers } = setup();
    const meta = await open(renderer, HUGE);
    expect([meta?.language, isColored(), preview.textContent]).toEqual(["plaintext", false, HUGE.replaceAll("\n", "")]);
    await finish(workers);
    expect(recolored.map((m) => m.language)).toEqual(["javascript"]);
    const direct = document.createElement("div");
    const here = new SourceFileRenderer(CONFIG, direct, hljs as HLJSApi, true);
    await here.render(fileOf(), null, "dark", () => true, HUGE);
    expect(preview.innerHTML).toBe(direct.innerHTML);
    expect(workers[0].isEnded).toBe(true);
    expect(toasts()).toEqual([]);
  });

  it("AT-SFR-26 (1) highlight.js late: the two waits together end at highlightWaitMs, and a short text never waits for a worker", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    /** Summary: The function shall open a text with highlight.js coming after ms, and return when the view showed it. */
    const shownAfter = async (text: string, ms: number) => {
      preview.innerHTML = "";
      const background = fakeBackground("waits", hljs as HLJSApi);
      const load = () => new Promise<HLJSApi>((resolve) => setTimeout(() => resolve(hljs as HLJSApi), ms));
      const renderer = new SourceFileRenderer(CONFIG, preview, null, true, load, background.task);
      const startedAt = performance.now();
      let shownAt = -1;
      void renderer.render(fileOf(), null, "dark", () => true, text).then(() => (shownAt = performance.now()));
      await vi.advanceTimersByTimeAsync(C.highlightWaitMs * 2);
      renderer.destroy();
      return [Math.round(shownAt - startedAt), background.workers.length];
    };
    expect(await shownAfter(LONG, 100)).toEqual([100 + C.colorWaitMs, 1]);
    expect(await shownAfter(LONG, C.highlightWaitMs - 200)).toEqual([C.highlightWaitMs, 1]);
    expect(await shownAfter(LONG, C.highlightWaitMs + 500)).toEqual([C.highlightWaitMs, 0]);
    expect(await shownAfter(SHORT, 100)).toEqual([100, 0]);
  });

  it("AT-SFR-17 (2) over the time limit: the worker ends, the code stays plain, one toast says so, and the same document is not tried again", async () => {
    const { renderer, workers } = setup();
    await open(renderer, LONG);
    workers[0].send({ kind: "started" });
    await vi.advanceTimersByTimeAsync(C.colorLimitMs - 1);
    expect(workers[0].isEnded).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(workers[0].isEnded).toBe(true);
    expect(isColored()).toBe(false);
    expect(preview.textContent).toContain("const a = 1;");
    expect(toasts()).toEqual([C.colorTooSlowMsg]);
    renderer.showText(LONG + "b");
    expect(workers).toHaveLength(1);
    expect(renderer.isColoringOff(LONG, "javascript")).toBe(true);
    expect(renderer.isColoringOff(SHORT, "javascript")).toBe(false);
    expect(renderer.highlightText(LONG, "javascript")).toBeNull();
    expect(renderer.highlightText("const x = 1;", "javascript")).toContain("hljs-keyword"); // Why: A part of a given up text can still be colored (the JSON lines near the screen).
    void open(renderer, LONG); // Why: Another file, or the same one opened again, is another try.
    await vi.advanceTimersByTimeAsync(1);
    expect(workers).toHaveLength(2);
  });

  it("AT-SFR-18 (2) the browser refuses the worker: plain with a toast, highlight.js never runs on the long text in the page, short code keeps its colors", async () => {
    const highlight = vi.spyOn(hljs, "highlight");
    const { renderer } = setup("waits", { task: refusedBackground(), workers: [] });
    const meta = await open(renderer, LONG);
    expect([meta?.language, isColored(), toasts()]).toEqual(["plaintext", false, [C.colorUnavailableMsg]]);
    expect(highlight).not.toHaveBeenCalled();
    await open(renderer, SHORT);
    expect(isColored()).toBe(true);
  });

  it("AT-SFR-27 (2) highlight.js fails at work (Firefox ends a slow expression with an error): plain, and the toast says that it takes too long", async () => {
    const { renderer, workers } = setup();
    await open(renderer, LONG);
    workers[0].send({ kind: "started" });
    workers[0].send({ kind: "failed" });
    await vi.advanceTimersByTimeAsync(0);
    expect([isColored(), toasts(), workers[0].isEnded]).toEqual([false, [C.colorTooSlowMsg], true]);
  });

  it("AT-SFR-29 (3) edit mode started while highlight.js is awaited, for a short text too: opening and Reload draw nothing over the editor", async () => {
    let arrive!: (library: HLJSApi) => void;
    const load = () => new Promise<HLJSApi>((resolve) => (arrive = resolve));
    const handle = { getFile: async () => fileOf() } as unknown as FileSystemFileHandle;
    const editor = '<div id="codeEditBody">typed</div>';
    const opened = new SourceFileRenderer(CONFIG, preview, null, true, load, fakeBackground("waits").task);
    const rendering = opened.render(fileOf(), handle, "dark", () => true, SHORT);
    await vi.advanceTimersByTimeAsync(1);
    preview.innerHTML = editor;
    arrive(hljs as HLJSApi);
    expect((await rendering)?.lineCount).toBe(SHORT.split("\n").length);
    expect(preview.innerHTML).toBe(editor);

    const reloaded = new SourceFileRenderer(CONFIG, preview, null, true, load, fakeBackground("waits").task);
    reloaded._fileHandle = handle;
    const reloading = reloaded.reload("dark", () => true, async () => SHORT);
    await vi.advanceTimersByTimeAsync(1);
    arrive(hljs as HLJSApi);
    await expect(reloading).resolves.toBeNull();
    expect(preview.innerHTML).toBe(editor);
  });

  it("AT-SFR-19 (3) another file, Clear or a Markdown document (stopColoring) ends the worker, and its late colors and toasts do not show", async () => {
    const { renderer, workers } = setup();
    await open(renderer, LONG);
    await open(renderer, SHORT);
    expect(workers[0].isEnded).toBe(true);
    const shown = preview.innerHTML;
    workers[0].send({ kind: "started" });
    workers[0].answer();
    await vi.advanceTimersByTimeAsync(C.colorLimitMs * 2);
    expect([preview.innerHTML, recolored.length, toasts()]).toEqual([shown, 0, []]);
    await open(renderer, LONG);
    renderer.stopColoring();
    expect(workers[1].isEnded).toBe(true);
    await open(renderer, LONG);
    renderer.destroy();
    expect([workers[2].isEnded, preview.innerHTML]).toEqual([true, ""]);
  });

  it("AT-SFR-20 (3) a document that is not current any more after the wait shows nothing", async () => {
    const { renderer } = setup();
    let current = true;
    const rendering = renderer.render(fileOf(), null, "dark", () => current, LONG);
    await vi.advanceTimersByTimeAsync(1);
    current = false;
    renderer.stopColoring();
    await vi.advanceTimersByTimeAsync(0);
    await expect(rendering).resolves.toBeNull();
    expect(preview.innerHTML).toBe("");
  });

  it("AT-SFR-21 (3) a theme pressed while the colors are awaited stays", async () => {
    const { renderer } = setup();
    const rendering = renderer.render(fileOf(), null, "dark", () => true, LONG);
    await vi.advanceTimersByTimeAsync(1);
    expect(document.body.classList.contains("dark")).toBe(true);
    document.body.classList.remove("dark");
    await vi.advanceTimersByTimeAsync(C.colorWaitMs);
    await rendering;
    expect(document.body.classList.contains("dark")).toBe(false);
  });

  it("AT-SFR-22 (3) Reload while the first coloring runs: its worker ends and the new text is colored; started to edit during the wait: the reload stops and the editor stays", async () => {
    const { renderer, workers } = setup();
    const next = code(C.backgroundColorChars + 1, "later");
    const handle = { getFile: async () => fileOf() } as unknown as FileSystemFileHandle;
    const first = renderer.render(fileOf(), handle, "dark", () => true, LONG);
    await vi.advanceTimersByTimeAsync(C.colorWaitMs);
    await first;
    const reloading = renderer.reload("dark", () => true, async () => next);
    await vi.advanceTimersByTimeAsync(1);
    expect(workers.map((w) => w.isEnded)).toEqual([true, false]);
    await finish(workers);
    expect((await reloading)?.language).toBe("javascript");
    expect(preview.textContent).toContain("later");

    const dropped = renderer.reload("dark", () => true, async () => LONG);
    await vi.advanceTimersByTimeAsync(1);
    preview.innerHTML = '<div id="codeEditBody"></div>';
    await vi.advanceTimersByTimeAsync(C.colorWaitMs);
    await expect(dropped).resolves.toBeNull();
    expect(preview.innerHTML).toBe('<div id="codeEditBody"></div>');
  });

  it("AT-SFR-23 (4) the editor: the view's colors at once; a key later colored here and now; a large paste in the background first", async () => {
    const highlight = vi.spyOn(hljs, "highlight");
    const { renderer, workers } = setup("answers");
    await open(renderer, LONG);
    const colors = renderer.highlightText(LONG, "javascript");
    expect(colors).toContain("hljs-keyword");
    expect(highlight).toHaveBeenCalledTimes(1); // Why: The one call is the fake worker's.
    const typed = `${LONG}let b;`;
    expect(renderer.highlightText(typed, "javascript")).toContain("let");
    expect([highlight.mock.calls.length, workers.length]).toEqual([2, 1]);
    const pasted = code(C.backgroundColorChars * 2, "pasted");
    expect(renderer.highlightText(pasted, "javascript")).toBeNull();
    expect([highlight.mock.calls.length, workers.length]).toEqual([2, 2]);
    await vi.advanceTimersByTimeAsync(0);
    expect(editorTexts).toEqual([pasted]);
    expect(renderer.highlightText(pasted, "javascript")).toContain("hljs-keyword");
  });

  it("AT-SFR-24 (4) a text whose coloring takes longer than a typing pause allows: colored in the view, plain in the editor; the one who remembers is told when editing starts (INV-130 (5)), and no toast is shown here", async () => {
    const { renderer, workers } = setup();
    await open(renderer, LONG);
    workers[0].send({ kind: "started" });
    workers[0].send({ kind: "answered", value: { html: LONG, ms: C.editingColorMaxMs + 1 } });
    await vi.advanceTimersByTimeAsync(0);
    expect([recolored.length, toasts()]).toEqual([1, []]);
    expect(renderer.isColoringOff(LONG, "javascript")).toBe(true);
    renderer.editingStarted();
    expect([editorTold, toasts()]).toEqual([[C.editingColorsOffMsg], []]);
    expect(renderer.isColoringOff(LONG, "json")).toBe(false); // Why: Save as to another type is another coloring.
  });

  it("AT-SFR-25 (3) edit mode starts while the view's colors are awaited: the worker ends unless the editor asked for the same text; back in the view the text is colored", async () => {
    const { renderer, workers } = setup();
    await open(renderer, HUGE);
    renderer.editingStarted();
    expect(workers[0].isEnded).toBe(true);
    await open(renderer, LONG);
    expect(renderer.highlightText(LONG, "javascript")).toBeNull();
    renderer.editingStarted();
    expect(workers[1].isEnded).toBe(false);
    await finish(workers);
    expect([editorTexts, recolored.length]).toEqual([[LONG], 0]);
    renderer.showText(LONG);
    expect([isColored(), workers.length]).toEqual([true, 2]);
    renderer.showText(HUGE);
    expect(isColored()).toBe(false);
    await finish(workers);
    expect([isColored(), workers.length]).toEqual([true, 3]);
  });

  it("AT-SFR-28 (INV-130 (5)) the coloring that the editor asked for is given up: the one who remembers is told, with no toast here; given up for the view, the toast is shown here", async () => {
    const { renderer, workers } = setup();
    await open(renderer, SHORT);
    expect(renderer.highlightText(LONG, "javascript")).toBeNull();
    workers[0].send({ kind: "started" });
    await vi.advanceTimersByTimeAsync(C.colorLimitMs + 1);
    expect([editorTold, toasts(), editorTexts]).toEqual([[C.colorTooSlowMsg], [], [LONG]]);
    expect(renderer.isColoringOff(LONG, "javascript")).toBe(true);
    renderer.editingStarted();
    expect([renderer.isColoringGivenUp(), editorTold]).toEqual([true, [C.colorTooSlowMsg]]);
    await open(renderer, LONG);
    expect(renderer.isColoringGivenUp()).toBe(false);
    workers[1].send({ kind: "started" });
    await vi.advanceTimersByTimeAsync(C.colorLimitMs + 1);
    renderer.editingStarted();
    expect([renderer.isColoringGivenUp(), editorTold.length, toasts()]).toEqual([true, 1, [C.colorTooSlowMsg]]); // Why: The view showed the toast, so the one who remembers asks and hears nothing here.
  });
});
