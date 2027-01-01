// Spec: INV-127, AT-SFR-15, AT-SFR-16, AT-SFR-17, AT-SFR-18, AT-SFR-19, AT-SFR-20, AT-SFR-21, AT-SFR-22, AT-SFR-23, AT-SFR-24, AT-SFR-25, AT-SFR-26, AT-SFR-27, AT-SFR-28, AT-SFR-29, AT-SFR-31, AT-SFR-32, AT-SFR-33, AT-SFR-35, AT-SFR-36.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import hljs from "highlight.js/lib/common";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import SourceFileRenderer, { releaseCodeView } from "../js/classes/SourceFileRenderer.ts";
import { CONFIG } from "../js/config.ts";
import { setToastContainer, showToast } from "../js/utils.ts";
import { fakeBackground, refusedBackground } from "./helpers/fakeWorker.ts";
import { shownBy } from "./helpers/codeViewShown.ts";
import type { CodeColorizerPort } from "../js/libraryPorts.ts";
import type { ColorTask } from "../js/backgroundWorkPorts.ts";
import type { CodeViewMeta } from "../js/renderingPorts.ts";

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
  const toasts = document.createElement("div");
  document.body.replaceChildren(preview, toasts);
  setToastContainer(toasts);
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

function setup(mode: "answers" | "waits" = "waits", background = fakeBackground(mode, new HljsColorizer())) {
  const renderer = new SourceFileRenderer(CONFIG, preview, new HljsColorizer(), true, showToast, null, background.task);
  renderer.setColoringListener({ viewRecolored: (m) => recolored.push(m), editorColorsChanged: (t) => editorTexts.push(t) });
  renderer.setEditorColorsOffTeller((message) => editorTold.push(message));
  return { renderer, workers: background.workers };
}

const fileOf = (name = "a.js") => new File(["x"], name, { lastModified: 1 });
const isColored = () => preview.querySelector(".hljs-keyword") !== null;
const toasts = () => [...document.querySelectorAll(".toast")].map((t) => t.textContent);
/** Summary: The function shall open a text, let the wait for its colors pass, and give what the view told. */
async function open(renderer: SourceFileRenderer, text: string, name = "a.js") {
  const rendering = shownBy((onShown) => renderer.render(fileOf(name), () => true, text, onShown));
  await vi.advanceTimersByTimeAsync(C.colorWaitMs);
  const [metadata] = await rendering;
  return metadata;
}
/** Summary: The function shall let the worker at work start and answer. */
async function finish(workers: ReturnType<typeof setup>["workers"]) {
  const worker = workers.at(-1) as (typeof workers)[number];
  worker.send({ kind: "started" });
  worker.answer();
  await vi.advanceTimersByTimeAsync(0);
}

describe("SourceFileRenderer: long code in the background (INV-127)", () => {
  it("AT-SFR-15 (1) should send a long text to the worker and not to highlight.js in the page, and draw a short one, or one without a language, as before", async () => {
    const highlight = vi.spyOn(hljs, "highlight");
    const { renderer, workers } = setup();
    expect((await open(renderer, SHORT)).language).toBe("javascript");
    expect([highlight.mock.calls.length, workers.length]).toEqual([1, 0]);
    await open(renderer, LONG, "a.txt");
    expect(renderer.highlightText(LONG, "plaintext")).toBe(LONG);
    expect([renderer.isColoringOff(LONG, "plaintext"), workers.length]).toEqual([false, 0]); // Why: A .txt file has the language plaintext, which has no colors to wait for.
    highlight.mockClear();
    const rendering = shownBy((onShown) => renderer.render(fileOf(), () => true, LONG, onShown));
    await vi.advanceTimersByTimeAsync(1);
    expect(highlight).not.toHaveBeenCalled();
    expect(workers).toHaveLength(1);
    await finish(workers);
    expect((workers[0].tasks[0] as ColorTask).text).toBe(LONG);
    expect(await rendering).toMatchObject([{ language: "javascript" }]);
    expect([isColored(), recolored.length]).toEqual([true, 0]); // Why: In time, the view is drawn once, in color.
    expect(preview.querySelectorAll(".code-line")).toHaveLength(LONG.split("\n").length);
  });

  it("AT-SFR-16 (1) should show the text plain after colorWaitMs when the colors are late, and give it the same colors as highlight.js gives when they come", async () => {
    const { renderer, workers } = setup();
    const meta = await open(renderer, HUGE);
    expect([meta.language, isColored(), preview.textContent]).toEqual(["plaintext", false, HUGE.replaceAll("\n", "")]);
    await finish(workers);
    expect(recolored.map((m) => m.language)).toEqual(["javascript"]);
    const direct = document.createElement("div");
    const here = new SourceFileRenderer(CONFIG, direct, new HljsColorizer(), true, showToast);
    await here.render(fileOf(), () => true, HUGE, () => {});
    expect(preview.innerHTML).toBe(direct.innerHTML);
    expect(workers[0].isEnded).toBe(true);
    expect(toasts()).toEqual([]);
  });

  it("AT-SFR-46 (INV-152) should preserve a backward selection across blocks when colors arrive", async () => {
    const { renderer, workers } = setup();
    const text = `${"const old = 0;\n".repeat(255)}const before = 1;\nconst after = 2;${"\nconst next = 3;".repeat(1_744)}`;
    const meta = await open(renderer, text);
    expect(meta.language).toBe("plaintext");

    const lines = renderer.readCodeLineElements();
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(lines[256].firstChild!, 2, lines[255].firstChild!, 8);
    expect(selection.toString()).toBe("fore = 1;co");

    await finish(workers);

    expect(recolored.map((metadata) => metadata.language)).toEqual(["javascript"]);
    const coloredLines = renderer.readCodeLineElements();
    expect(coloredLines[256].contains(selection.anchorNode)).toBe(true);
    expect(coloredLines[255].contains(selection.focusNode)).toBe(true);
    expect(selection.toString()).toBe("fore = 1;co");
  });

  it("AT-SFR-26 (1) should end the two waits together at highlightWaitMs when highlight.js is late, and never make a short text wait for a worker", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    /** Summary: The function shall open a text with highlight.js coming after ms, and return when the view showed it. */
    const shownAfter = async (text: string, ms: number) => {
      preview.innerHTML = "";
      const background = fakeBackground("waits", new HljsColorizer());
      const load = () => new Promise<CodeColorizerPort>((resolve) => setTimeout(() => resolve(new HljsColorizer()), ms));
      const renderer = new SourceFileRenderer(CONFIG, preview, null, true, showToast, load, background.task);
      const startedAt = performance.now();
      let shownAt = -1;
      void renderer.render(fileOf(), () => true, text, () => {}).then(() => (shownAt = performance.now()));
      await vi.advanceTimersByTimeAsync(C.highlightWaitMs * 2);
      renderer.destroy();
      return [Math.round(shownAt - startedAt), background.workers.length];
    };
    expect(await shownAfter(LONG, 100)).toEqual([100 + C.colorWaitMs, 1]);
    expect(await shownAfter(LONG, C.highlightWaitMs - 200)).toEqual([C.highlightWaitMs, 1]);
    expect(await shownAfter(LONG, C.highlightWaitMs + 500)).toEqual([C.highlightWaitMs, 0]);
    expect(await shownAfter(SHORT, 100)).toEqual([100, 0]);
  });

  it("AT-SFR-17 (2) should end the worker over the time limit, keep the code plain, say so with one toast and not try the same document again", async () => {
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
    renderer.recolor(); // Why: highlight.js can come late, and nothing waits for the colors any more.
    expect(workers).toHaveLength(1);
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

  it("AT-SFR-18 (2) should show plain with a toast when the browser refuses the worker, never run highlight.js on the long text in the page and keep the colors of short code", async () => {
    const highlight = vi.spyOn(hljs, "highlight");
    const { renderer } = setup("waits", { task: refusedBackground(), workers: [] });
    const meta = await open(renderer, LONG);
    expect([meta?.language, isColored(), toasts()]).toEqual(["plaintext", false, [C.colorUnavailableMsg]]);
    expect(highlight).not.toHaveBeenCalled();
    await open(renderer, SHORT);
    expect(isColored()).toBe(true);
  });

  it("AT-SFR-27 (2) should show plain and say in the toast that it takes too long when highlight.js fails at work (Firefox ends a slow expression with an error)", async () => {
    const { renderer, workers } = setup();
    await open(renderer, LONG);
    workers[0].send({ kind: "started" });
    workers[0].send({ kind: "failed" });
    await vi.advanceTimersByTimeAsync(0);
    expect([isColored(), toasts(), workers[0].isEnded]).toEqual([false, [C.colorTooSlowMsg], true]);
  });

  it("AT-SFR-32 (INV-140 (2)) should draw the code over a document that has an element with the id of the editor", async () => {
    const { renderer } = setup();
    preview.innerHTML = '<div class="md-block"><div id="codeEditBody">of the document</div></div>';
    await open(renderer, SHORT);
    expect(preview.textContent).not.toContain("of the document");
  });

  it("AT-SFR-35 (INV-140 (2)) should color and empty its own view only, not an element of a document that has the same id", async () => {
    const ofDocument = '<div class="md-block"><div id="codeViewBody"><b>of</b> the document</div></div>';
    const late = () => new Promise<CodeColorizerPort>(() => {});
    const renderer = new SourceFileRenderer(CONFIG, preview, null, true, showToast, late, fakeBackground("waits").task);
    const rendering = renderer.render(fileOf(), () => true, SHORT, () => {});
    await vi.advanceTimersByTimeAsync(C.highlightWaitMs);
    await rendering;
    preview.insertAdjacentHTML("afterbegin", ofDocument);
    const own = preview.querySelector(":scope > #codeViewBody") as HTMLElement;
    expect(own.childNodes.length).toBeGreaterThan(1);
    releaseCodeView(preview);
    expect([own.childNodes.length, preview.querySelector("b")?.textContent]).toEqual([0, "of"]);

    preview.innerHTML = ofDocument;
    renderer.useLibrary("hljs", new HljsColorizer() as unknown as Parameters<typeof renderer.useLibrary>[1]);
    renderer.recolor();
    expect(preview.innerHTML).toBe(ofDocument);
  });

  it("AT-SFR-29 (3) should draw nothing over the editor on opening and Reload when edit mode started while highlight.js is awaited, for a short text too", async () => {
    let arrive!: (library: CodeColorizerPort) => void;
    const load = () => new Promise<CodeColorizerPort>((resolve) => (arrive = resolve));
    const handle = { getFile: async () => fileOf() } as unknown as FileSystemFileHandle;
    const editor = '<div id="codeEditBody">typed</div>';
    const opened = new SourceFileRenderer(CONFIG, preview, null, true, showToast, load, fakeBackground("waits").task);
    const rendering = shownBy((onShown) => opened.render(fileOf(), () => true, SHORT, onShown));
    await vi.advanceTimersByTimeAsync(1);
    preview.innerHTML = editor;
    arrive(new HljsColorizer());
    expect(await rendering).toMatchObject([{ lineCount: SHORT.split("\n").length }]);
    expect(preview.innerHTML).toBe(editor);

    const reloaded = new SourceFileRenderer(CONFIG, preview, null, true, showToast, load, fakeBackground("waits").task);
    const reloading = shownBy((onShown) => reloaded.reload(handle, () => true, async () => SHORT, onShown));
    await vi.advanceTimersByTimeAsync(1);
    arrive(new HljsColorizer());
    await expect(reloading).resolves.toEqual([]);
    expect(preview.innerHTML).toBe(editor);
  });

  describe("AT-SFR-33 (INV-90 (7-g)) a file saved under another name during a wait keeps the new name and its language", () => {
    const saved = (name: string) => new File(["12345"], name, { lastModified: 9 });

    it.each([["b.js", "javascript"], ["b.py", "python"], ["b.txt", "plaintext"]])("AT-SFR-33a should open it as %s when highlight.js comes", async (name, language) => {
      let arrive!: (library: CodeColorizerPort) => void;
      const load = () => new Promise<CodeColorizerPort>((resolve) => (arrive = resolve));
      const renderer = new SourceFileRenderer(CONFIG, preview, null, true, showToast, load);
      const rendering = shownBy((onShown) => renderer.render(fileOf("a.js"), () => true, SHORT, onShown));
      await vi.advanceTimersByTimeAsync(1);
      const lineCount = SHORT.split("\n").length;
      renderer.takeSavedFile(saved(name));
      expect(renderer.currentMeta()).toMatchObject({ fileName: name, fileSize: 5, lineCount });
      arrive(new HljsColorizer());
      expect(await rendering).toMatchObject([{ fileName: name, fileSize: 5, lineCount, language }]);
    });

    it("AT-SFR-33b should open it under the new name when the colors of a long text come", async () => {
      const { renderer, workers } = setup();
      const rendering = shownBy((onShown) => renderer.render(fileOf("a.js"), () => true, LONG, onShown));
      await vi.advanceTimersByTimeAsync(1);
      renderer.takeSavedFile(saved("b.js"));
      workers[0].send({ kind: "started" });
      workers[0].answer();
      expect(await rendering).toMatchObject([{ fileName: "b.js", language: "javascript" }]);
    });

    it("AT-SFR-33c should tell the new name when the colors come after the view", async () => {
      const { renderer, workers } = setup();
      await open(renderer, LONG);
      renderer.takeSavedFile(saved("b.js"));
      workers[0].send({ kind: "started" });
      workers[0].answer();
      await vi.advanceTimersByTimeAsync(0);
      expect(recolored.map((meta) => [meta.fileName, meta.fileSize])).toEqual([["b.js", 5]]);
    });

    it("AT-SFR-33d should tell the new name when highlight.js comes after the view", async () => {
      const renderer = new SourceFileRenderer(CONFIG, preview, null, true, showToast, () => new Promise(() => {}));
      renderer.setColoringListener({ viewRecolored: (m) => recolored.push(m), editorColorsChanged() {} });
      const rendering = renderer.render(fileOf("a.js"), () => true, SHORT, () => {});
      await vi.advanceTimersByTimeAsync(C.highlightWaitMs);
      await rendering;
      renderer.takeSavedFile(saved("b.js"));
      renderer.useLibrary("hljs", new HljsColorizer());
      renderer.recolor();
      expect(recolored.map((meta) => meta.fileName)).toEqual(["b.js"]);
    });
  });

  it("AT-SFR-19 (3) should end the worker on another file, Clear or a Markdown document (stopColoring), and not show its late colors and toasts", async () => {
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

  it("AT-SFR-20 (3) should show nothing for a document that is not current any more after the wait", async () => {
    const { renderer } = setup();
    let current = true;
    const rendering = shownBy((onShown) => renderer.render(fileOf(), () => current, LONG, onShown));
    await vi.advanceTimersByTimeAsync(1);
    current = false;
    renderer.stopColoring();
    await vi.advanceTimersByTimeAsync(0);
    await expect(rendering).resolves.toEqual([]);
    expect(preview.innerHTML).toBe("");
  });

  describe("AT-SFR-36 (INV-81 (3), INV-127 (1)) who is told of the drawing (onShown) hears of it once, right when the view stands, and never when another document came during a wait", () => {
    const WAITS = ["highlight.js", "the colors"];
    const WAYS = ["render", "reload"] as const;

    /** Summary: The function shall draw a long text one way, let the other document come after the given number of waits, and return the lines that stood on screen at each call of onShown. */
    async function toldLines(way: (typeof WAYS)[number], waitsBefore: number) {
      let arrive!: (library: CodeColorizerPort) => void;
      const background = fakeBackground("waits", new HljsColorizer());
      const renderer = new SourceFileRenderer(CONFIG, preview, null, true, showToast, () => new Promise((resolve) => (arrive = resolve)), background.task);
      const told: number[] = [];
      let isCurrent = true;
      const onShown = () => void told.push(preview.querySelectorAll(".code-line").length);
      const handle = { getFile: async () => fileOf() } as unknown as FileSystemFileHandle;
      const drawing = way === "render" ? renderer.render(fileOf(), () => isCurrent, LONG, onShown) : renderer.reload(handle, () => isCurrent, async () => LONG, onShown);
      await vi.advanceTimersByTimeAsync(1);
      if (waitsBefore === 0) isCurrent = false;
      arrive(new HljsColorizer());
      await vi.advanceTimersByTimeAsync(1);
      if (waitsBefore === 1) isCurrent = false;
      await vi.advanceTimersByTimeAsync(C.colorWaitMs);
      expect(await drawing).toBeUndefined();
      return told;
    }

    it.each(WAYS.flatMap((way) => WAITS.map((name, waitsBefore) => ({ way, name, waitsBefore }))))("AT-SFR-36a should tell nothing and draw nothing when another document comes while $way waits for $name", async ({ way, waitsBefore }) => {
      expect([await toldLines(way, waitsBefore), preview.innerHTML]).toEqual([[], ""]);
    });

    it.each(WAYS)("AT-SFR-36b should tell once, with the lines on screen, when %s ends in the same document", async (way) => {
      expect(await toldLines(way, WAITS.length)).toEqual([LONG.split("\n").length]);
    });
  });

  it("AT-SFR-21 (3) should keep a theme pressed while the colors are awaited", async () => {
    const { renderer } = setup();
    const rendering = renderer.render(fileOf(), () => true, LONG, () => {});
    await vi.advanceTimersByTimeAsync(1);
    document.body.classList.remove("dark");
    await vi.advanceTimersByTimeAsync(C.colorWaitMs);
    await rendering;
    expect(document.body.classList.contains("dark")).toBe(false);
  });

  it("AT-SFR-22 (3) should end the worker on Reload while the first coloring runs and color the new text, and stop the reload and keep the editor when editing started during the wait", async () => {
    const { renderer, workers } = setup();
    const next = code(C.backgroundColorChars + 1, "later");
    const handle = { getFile: async () => fileOf() } as unknown as FileSystemFileHandle;
    const first = renderer.render(fileOf(), () => true, LONG, () => {});
    await vi.advanceTimersByTimeAsync(C.colorWaitMs);
    await first;
    const reloading = shownBy((onShown) => renderer.reload(handle, () => true, async () => next, onShown));
    await vi.advanceTimersByTimeAsync(1);
    expect(workers.map((w) => w.isEnded)).toEqual([true, false]);
    await finish(workers);
    expect(await reloading).toMatchObject([{ language: "javascript" }]);
    expect(preview.textContent).toContain("later");

    const dropped = shownBy((onShown) => renderer.reload(handle, () => true, async () => LONG, onShown));
    await vi.advanceTimersByTimeAsync(1);
    preview.innerHTML = '<div id="codeEditBody"></div>';
    await vi.advanceTimersByTimeAsync(C.colorWaitMs);
    await expect(dropped).resolves.toEqual([]);
    expect(preview.innerHTML).toBe('<div id="codeEditBody"></div>');
  });

  it("AT-SFR-23 (4) should give the editor the view's colors at once, color a key later here and now, and color a large paste in the background first", async () => {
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

  it("AT-SFR-24 (4) should color a text whose coloring takes longer than a typing pause allows in the view, plain in the editor, tell the one who remembers when editing starts (INV-130 (5)) and show no toast here", async () => {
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

  it("AT-SFR-25 (3) should end the worker when edit mode starts while the view's colors are awaited unless the editor asked for the same text, and color the text back in the view", async () => {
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

  it("AT-SFR-28 (INV-130 (5)) should tell the one who remembers with no toast here when the coloring the editor asked for is given up, and show the toast here when given up for the view", async () => {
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

  describe("highlight.js made ready for the keys (7)", () => {
    const PAUSE = CONFIG.codeEdit.highlightPauseMs;
    const sampleOf = (text: string) => [text.slice(0, CONFIG.codeEdit.typedColorMaxChars), { language: "javascript" }];

    it.each([
      ["has the view's colors", true],
      ["waits for the worker", false],
    ])("AT-SFR-31a should color the start of a long text in the page a typing pause after its editor started, once a language, when the editor %s", async (_name, isColoredFirst) => {
      const { renderer, workers } = setup();
      await open(renderer, LONG);
      if (isColoredFirst) await finish(workers);
      const highlight = vi.spyOn(hljs, "highlight");
      await vi.advanceTimersByTimeAsync(PAUSE);
      expect(highlight).not.toHaveBeenCalled(); // Why: The text is only read so far.
      expect(renderer.highlightText(LONG, "javascript") !== null).toBe(isColoredFirst);
      await vi.advanceTimersByTimeAsync(PAUSE - 1);
      expect(highlight).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(highlight.mock.calls).toEqual([sampleOf(LONG)]);
      renderer.highlightText(LONG, "javascript");
      await vi.advanceTimersByTimeAsync(PAUSE);
      expect(highlight).toHaveBeenCalledTimes(1);
    });

    it("AT-SFR-31b should color nothing more for a short text, a language without colors, and a text whose coloring was given up", async () => {
      const { renderer, workers } = setup();
      await open(renderer, LONG);
      workers[0].send({ kind: "started" });
      await vi.advanceTimersByTimeAsync(C.colorLimitMs + 1);
      expect(renderer.isColoringOff(LONG, "javascript")).toBe(true);
      const highlight = vi.spyOn(hljs, "highlight");
      expect(renderer.highlightText(LONG, "javascript")).toBeNull();
      expect(renderer.highlightText(LONG, "no-such-language")).toBeNull();
      renderer.highlightText(LONG, "plaintext");
      renderer.highlightText(SHORT, "javascript");
      highlight.mockClear();
      await vi.advanceTimersByTimeAsync(PAUSE);
      expect(highlight).not.toHaveBeenCalled();
    });
  });
});
