import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => ({
  ...(await vi.importActual("../js/utils.ts")),
  applyTheme: vi.fn(),
  waitForDOMStability: vi.fn().mockResolvedValue(true),
}));

import ApplicationState from "../js/classes/ApplicationState.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import { listenToDrawingSide } from "../js/drawingSide.ts";
import { connectedDrawing } from "./helpers/connectedDrawing.ts";
import { deferred } from "./helpers/fakeFs.ts";
import { fakePlantUmlPage } from "./helpers/fakePlantUmlPage.ts";
import { makeLexer } from "./helpers/samples.ts";
import { viewPortOf } from "./helpers/viewPort.ts";
import { reloadsBy, rendersBy, shownBy } from "./helpers/codeViewShown.ts";
import type { Mock } from "vitest";
import type { CodeViewMeta } from "../js/renderingPorts.ts";

// Spec: 5.14.3, 11-c, 11-g, INV-46, INV-47, INV-48.
// Why: The other tests of this class passed with each of these promises broken by hand, so its split into parts (RVF-113) could break them unseen.

const BODY = "A\n\nB\n\nC\n";
const lexer = makeLexer();

/** Summary: The function shall make a fake of one part, whose methods log their names and return what results gives. */
function fakePart<Name extends string>(part: string, log: string[], results: Record<Name, unknown>): Record<Name, Mock> {
  const fakes = Object.entries(results).map(([name, result]) => [
    name,
    vi.fn((...args: unknown[]) => {
      log.push(`${part}.${name}`);
      return typeof result === "function" ? result(...args) : result;
    }),
  ]);
  return Object.fromEntries(fakes) as Record<Name, Mock>;
}

/** Summary: The function shall compose the real class and the real model of the blocks with fake renderers, a fake scroll manager and a fake library loader. */
function setup() {
  const log: string[] = [];
  const elements = new Map<number, { id: number }>();
  const elementOf = (id: number) => elements.get(id) ?? null;
  const show = (model: MarkdownBlockModel) => {
    elements.clear();
    for (const { id } of model.getBlocks()) elements.set(id, { id });
  };
  const drawn = Promise.resolve();
  const markdown = {
    ...fakePart("markdown", log, {
      renderBlocks: show,
      replaceBlocks: (before: MarkdownBlockModel, model: MarkdownBlockModel) => {
        show(model);
        return model.getBlocks().filter(({ id }) => before === model || before.findIndexById(id) < 0).map(({ id }) => elementOf(id));
      },
      keepShownBlocks: [],
      isStale: false,
      lexInline: [],
      useLibrary: undefined,
      highlightPending: undefined,
    }),
    lex: vi.fn((text: string) => lexer(text)),
    getBlockElement: vi.fn(elementOf),
    stillShown: vi.fn((blocks: object[]) => blocks),
    missingLibraries: vi.fn((): string[] => []),
    forgetMissingLibraries: vi.fn(),
    drawNear: vi.fn(() => log.push("markdown.drawNear")),
  };
  const mermaid = {
    ...fakePart("mermaid", log, { render: drawn, renderLoading: drawn, showLoadFailed: undefined, useLibrary: undefined, drawNear: undefined }),
    diagramHeights: vi.fn(() => []),
    missingLibraries: vi.fn((): string[] => []),
    forgetMissingLibraries: vi.fn(),
  };
  const plantuml = {
    ...fakePart("plantuml", log, { useLibrary: undefined }),
    ...fakePlantUmlPage(["@startuml"], log).drawing,
  };
  const code: Record<string, Mock> = {
    ...fakePart("code", log, { stopColoring: undefined, useLibrary: undefined, destroy: undefined, recolor: undefined }),
    render: vi.fn(rendersBy(async () => SHOWN)),
    reload: vi.fn(reloadsBy(async () => SHOWN)),
    missingLibraries: vi.fn((): string[] => []),
    forgetMissingLibraries: vi.fn(),
  };
  const scroll: Record<string, Mock> = {
    ...fakePart("scroll", log, { letGoOfPlace: undefined }),
    readScrollTop: vi.fn(() => 0),
    restore: vi.fn(),
    watchUserMoves: vi.fn(() => ({ place: () => null, stop: vi.fn() })),
    captureBlockPlace: vi.fn(() => null),
    captureShownBlocks: vi.fn(() => []),
    captureReadingAnchor: vi.fn(() => null),
    restoreReadingAnchor: vi.fn(),
    isPulledBackFrom: vi.fn(() => false),
    holdPlace: vi.fn(() => ({ follow: vi.fn(() => log.push("hold.follow")), stop: vi.fn() })),
    captureAnchor: vi.fn(({ id }: { id: number }) => ({ offsetTop: id })),
    restoreAnchor: vi.fn(),
  };
  const libraries = {
    dispatch: vi.fn(async (name: string, event: string) => {
      log.push(`${event} ${name}`);
      return false;
    }),
    dispatchPage: vi.fn((event: string) => {
      log.push(event);
      return Promise.resolve();
    }),
  };
  const state = new ApplicationState();
  const view = viewPortOf(document.createElement("div"));
  const parts = [state, markdown, mermaid, plantuml, scroll, view, code, new EventTurn(), libraries];
  const drawing = connectedDrawing(...(parts as unknown as Parameters<typeof connectedDrawing>));
  const listener = { onModelChanged: vi.fn(), onBlockSplitFailed: vi.fn(), onDrawFailed: vi.fn() };
  listenToDrawingSide(drawing, listener);
  const idOf = (text: string) => (drawing.body.getModel() as MarkdownBlockModel).getBlocks().find(({ raw }) => raw.trim() === text)?.id as number;
  return { drawing, log, markdown, mermaid, plantuml, code, scroll, libraries, listener, view, idOf, elementOf };
}

/** Summary: The function shall return setup() with a document shown and an empty log. */
async function loaded(body = BODY) {
  const s = setup();
  await s.drawing.viewKind.loadMarkdown(body, "light");
  vi.clearAllMocks();
  s.log.length = 0;
  return s;
}

const SHOWN: CodeViewMeta = { fileName: "a.py", fileSize: 6, lineCount: 2, language: "python", updatedAtStr: "" };
const codeFile = (name = "a.py") => new File(["x = 1\n"], name);
/** Summary: The function shall return the logged lines that are in names, in their order. */
const only = (log: string[], ...names: string[]) => log.filter((line) => names.includes(line));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AT-ORC-46 the place that waits for a drawing (INV-46)", () => {
  it("AT-ORC-46a should drop the place of a commit with its document, so that a block opened in the next document starts none", async () => {
    const s = await loaded();
    void s.drawing.editing.commitBlock(s.idOf("A"), "A2");
    await s.drawing.viewKind.loadMarkdown("X\n\nY\n", "light");
    s.scroll.captureAnchor.mockClear();
    s.drawing.place.retargetPendingAnchor(s.idOf("X"));
    expect(s.scroll.captureAnchor).not.toHaveBeenCalled();
  });

  it("AT-ORC-46b should hold no place any more after the drawing, so that a block opened later starts none", async () => {
    const s = await loaded();
    await s.drawing.editing.commitBlock(s.idOf("A"), "A2");
    s.scroll.captureAnchor.mockClear();
    s.drawing.place.retargetPendingAnchor(s.idOf("B"));
    expect(s.scroll.captureAnchor).not.toHaveBeenCalled();
  });

  it("AT-ORC-46c should hold a block opened during a drawing for that drawing only", async () => {
    const s = await loaded();
    const last = s.idOf("C");
    s.mermaid.render.mockImplementationOnce(async () => s.drawing.place.retargetPendingAnchor(last));
    await s.drawing.editing.commitBlock(s.idOf("A"), "A2");
    expect(s.scroll.restoreAnchor.mock.lastCall?.[0]).toEqual({ offsetTop: last });
    s.scroll.restoreAnchor.mockClear();
    s.markdown.isStale.mockReturnValue(true);
    s.drawing.rendering.holdBlock(last);
    s.drawing.rendering.releaseBlock();
    await s.drawing.queue.rendered();
    expect([s.markdown.replaceBlocks.mock.calls.length, s.scroll.restoreAnchor.mock.calls]).toEqual([2, []]);
  });

  it("AT-ORC-46d should keep no place for an Undo that failed", async () => {
    const s = await loaded();
    await s.drawing.editing.commitBlock(s.idOf("A"), "A2");
    vi.spyOn(MarkdownBlockModel.prototype, "toBody").mockImplementationOnce(() => {
      throw new Error("mistake in the program");
    });
    expect(() => s.drawing.editing.undoLastCommit()).toThrow();
    s.scroll.captureAnchor.mockClear();
    s.drawing.place.retargetPendingAnchor(s.idOf("B"));
    expect(s.scroll.captureAnchor).not.toHaveBeenCalled();
  });

  it("AT-ORC-46e should keep the block before an inserted one where it is", async () => {
    const s = await loaded();
    const before = s.idOf("B");
    await s.drawing.editing.insertBlock("New", { afterBlockId: before }).rendering;
    expect(s.scroll.restoreAnchor.mock.lastCall?.slice(0, 2)).toEqual([{ offsetTop: before }, s.elementOf(before)]);
  });
});

describe("AT-ORC-47 the order in one change (5.14.3, INV-48)", () => {
  it("AT-ORC-47a should have the records of an Undo ready before the listener is told", async () => {
    const s = await loaded();
    await s.drawing.editing.commitBlock(s.idOf("A"), "A2");
    const seen: boolean[][] = [];
    s.listener.onModelChanged.mockImplementation(() => seen.push([s.drawing.body.canUndo(), s.drawing.body.canRedo()]));
    await s.drawing.editing.undoLastCommit();
    expect(seen).toEqual([[false, true]]);
  });

  it("AT-ORC-47b should let go of the old place before the listener is told, which may jump to a new one", async () => {
    const s = await loaded();
    s.listener.onModelChanged.mockImplementation(() => s.log.push("told"));
    await s.drawing.editing.commitBlock(s.idOf("A"), "A2");
    expect(only(s.log, "scroll.letGoOfPlace", "told").slice(0, 2)).toEqual(["scroll.letGoOfPlace", "told"]);
  });
});

describe("AT-ORC-48 a text taken into the body before the rest of its change (11-c, INV-47)", () => {
  /** Summary: The function shall take a new text of A into the body, and leave the rest of the change. */
  async function taken() {
    const s = await loaded();
    const id = s.idOf("A");
    s.drawing.editing.prepareBlock(id, "A2");
    s.drawing.editing.takePreparedBody();
    expect([s.drawing.body.getBody(), s.drawing.body.canUndo()]).toEqual(["A2\n\nB\n\nC\n", false]);
    return { s, id };
  }

  it("AT-ORC-48a should record the document before the text on the commit, so that Undo brings it back", async () => {
    const { s, id } = await taken();
    await s.drawing.editing.commitBlock(id, "A2");
    await s.drawing.editing.undoLastCommit();
    expect(s.drawing.body.getBody()).toBe(BODY);
  });

  it("AT-ORC-48b should do the rest on finishTakenBody() when no commit came: the record, the notice and the drawing", async () => {
    const { s } = await taken();
    s.drawing.editing.finishTakenBody();
    await s.drawing.queue.rendered();
    expect([s.listener.onModelChanged.mock.calls.length, s.markdown.replaceBlocks.mock.calls.length]).toEqual([1, 1]);
    await s.drawing.editing.undoLastCommit();
    expect(s.drawing.body.getBody()).toBe(BODY);
  });

  it("AT-ORC-48c should not take a text that was made for an older model", async () => {
    const s = await loaded();
    s.drawing.editing.prepareInsert("New", { afterBlockId: null });
    await s.drawing.editing.deleteBlocks(s.idOf("A"), s.idOf("A"));
    s.drawing.editing.takePreparedBody();
    expect(s.drawing.body.getBody()).toBe("B\n\nC\n");
  });
});

describe("AT-ORC-49 a document as a whole (INV-41, INV-47, INV-127)", () => {
  it("AT-ORC-49a should keep the number of the body for the same text, and raise it for another one", async () => {
    const s = await loaded();
    const first = s.drawing.body.getBodyRevision();
    await s.drawing.viewKind.loadMarkdown(BODY, "light");
    expect(s.drawing.body.getBodyRevision()).toBe(first);
    await s.drawing.viewKind.loadMarkdown("X\n", "light");
    expect(s.drawing.body.getBodyRevision()).toBeGreaterThan(first);
  });

  it("AT-ORC-49b should tell once that a document cannot be split, not at each drawing of it", async () => {
    const s = await loaded();
    s.markdown.lex.mockImplementation(() => {
      throw new Error("lexer refused");
    });
    await s.drawing.viewKind.loadMarkdown("X\n", "light");
    await s.drawing.rendering.renderAll("X2\n");
    expect(s.listener.onBlockSplitFailed).toHaveBeenCalledTimes(1);
  });

  it("AT-ORC-49c should draw a change that came while the first drawing waited, and no older text on the way", async () => {
    const s = await loaded();
    const gate = deferred();
    s.mermaid.render.mockImplementationOnce(() => gate.promise);
    const drawing = s.drawing.viewKind.loadMarkdown("X\n", "light");
    const next = s.drawing.viewKind.loadMarkdown("Y\n\nZ\n", "light");
    const change = s.drawing.editing.commitBlock(s.idOf("Z"), "Z2");
    gate.resolve();
    await Promise.all([drawing, next, change]);
    expect(s.markdown.renderBlocks.mock.calls.map(([model]) => model.toBody())).toEqual(["Y\n\nZ2\n"]);
  });

  it("AT-ORC-49d should stop the coloring of the code view for a Markdown document and for Clear", async () => {
    const s = await loaded();
    await s.drawing.viewKind.loadMarkdown("X\n", "light");
    expect(s.code.stopColoring).toHaveBeenCalledTimes(1);
    s.drawing.viewKind.clear();
    expect(s.code.stopColoring).toHaveBeenCalledTimes(2);
  });

  it("AT-ORC-49e should draw the document also when its theme cannot be shown", async () => {
    const s = await loaded();
    vi.spyOn(s.view, "applyTheme").mockImplementation(() => {
      throw new Error("mistake in the program");
    });
    await s.drawing.rendering.reRender("dark");
    expect(s.markdown.renderBlocks).toHaveBeenCalledTimes(1);
  });
});

describe("AT-ORC-50 the code view (INV-81 (3), INV-21 (14-d), 5.17.3)", () => {
  it("AT-ORC-50a should be the current view as soon as its file is drawn, until another code file or Clear", async () => {
    const s = setup();
    const checks: (() => boolean)[] = [];
    const seen: boolean[] = [];
    s.code.render.mockImplementation(async (_file: File, isCurrent: () => boolean) => {
      checks.push(isCurrent);
      seen.push(isCurrent());
    });
    await s.drawing.viewKind.renderCodeView(codeFile(), "x = 1\n", () => {});
    await s.drawing.viewKind.renderCodeView(codeFile("b.py"), "y = 1\n", () => {});
    expect([seen, checks.map((check) => check())]).toEqual([[true, true], [false, true]]);
    s.drawing.viewKind.clear();
    expect(checks.map((check) => check())).toEqual([false, false]);
    expect(s.drawing.viewKind.createCodeViewCheck()()).toBe(false);
  });

  it("AT-ORC-50b should ask on Reload whether the text may be replaced when it was read, not before, and then request what the view lacks", async () => {
    const s = setup();
    await s.drawing.viewKind.renderCodeView(codeFile(), "x = 1\n", () => {});
    let mayReplace = true;
    s.code.reload.mockImplementation(reloadsBy(async (_handle, canReplace) => {
      mayReplace = false;
      return canReplace() ? SHOWN : null;
    }));
    s.code.missingLibraries.mockReturnValueOnce(["hljs"]);
    expect(await shownBy((onShown) => s.drawing.viewKind.reloadCodeView(null, async () => "", () => mayReplace, onShown))).toEqual([]);
    expect(s.libraries.dispatch.mock.calls).toEqual([["hljs", "libraryRequested"]]);
  });

  it("AT-ORC-50c should color the code view, not the Markdown blocks, when highlight.js comes later", async () => {
    const s = setup();
    await s.drawing.viewKind.renderCodeView(codeFile(), "x = 1\n", () => {});
    s.drawing.redrawing.redrawShownWithout("hljs", null);
    await s.drawing.queue.rendered();
    expect(only(s.log, "code.recolor", "markdown.highlightPending")).toEqual(["code.recolor"]);
  });
});

describe("AT-ORC-51 a library that comes later (11-g, INV-23, INV-81)", () => {
  it("AT-ORC-51a should hand a library to each of the four renderers", () => {
    const s = setup();
    s.drawing.redrawing.handToRenderers("hljs", null);
    expect(s.log.toSorted()).toEqual(["code.useLibrary", "markdown.useLibrary", "mermaid.useLibrary", "plantuml.useLibrary"]);
  });

  it("AT-ORC-51b should draw the math again around the block of an open editor, and leave the diagrams that wait for [Render] waiting", async () => {
    const s = await loaded();
    s.drawing.sending.holdPlantUml({ theme: "light", mode: "placeholder" });
    const kept = new Map([["light", new Set(["@startuml"])]]);
    const open = s.idOf("B");
    s.drawing.rendering.holdBlock(open);
    s.drawing.redrawing.redrawShownWithout("katex", null);
    await s.drawing.queue.rendered();
    expect(s.markdown.replaceBlocks.mock.lastCall?.[2]).toBe(open);
    const [, input] = s.libraries.dispatchPage.mock.lastCall as unknown as [string, { mode: string; keepRender: unknown }];
    expect([input.mode, input.keepRender]).toEqual(["consent", kept]);
  });

  it("AT-ORC-51c should draw the diagrams near the view when mermaid comes, as that they came near was told before", async () => {
    const s = await loaded();
    const drawNear = vi.spyOn(s.drawing.diagrams, "drawNearDiagrams").mockImplementation(() => s.log.push("near"));
    s.drawing.redrawing.redrawShownWithout("mermaid", null);
    await s.drawing.queue.rendered();
    expect(only(s.log, "mermaid.renderLoading", "near")).toEqual(["mermaid.renderLoading", "near"]);
    expect(drawNear).toHaveBeenCalledTimes(1);
  });

  it("AT-ORC-51d should draw nothing when a library comes after Clear", async () => {
    const s = await loaded();
    s.drawing.viewKind.clear();
    for (const name of ["katex", "mermaid", "hljs"]) s.drawing.redrawing.redrawShownWithout(name, null);
    await s.drawing.queue.rendered();
    expect(only(s.log, "markdown.replaceBlocks", "mermaid.renderLoading", "markdown.highlightPending")).toEqual([]);
  });

  it("AT-ORC-51e should say in the boxes of mermaid that it cannot run", () => {
    const s = setup();
    s.drawing.redrawing.showFailure("mermaid");
    expect(s.log).toEqual(["mermaid.showLoadFailed"]);
  });

  it("AT-ORC-51f should bring the place back at once when a library changed the blocks in a full drawing, before the diagrams", async () => {
    const s = await loaded();
    s.markdown.missingLibraries.mockReturnValueOnce(["katex"]);
    s.libraries.dispatch.mockResolvedValueOnce(true);
    await s.drawing.viewKind.loadMarkdown("X\n", "light");
    expect(only(s.log, "hold.follow", "mermaid.render")).toEqual(["hold.follow", "mermaid.render"]);
  });
});

describe("AT-ORC-52 the PlantUML boxes that wait (11-g, INV-23)", () => {
  it("AT-ORC-52a should answer them after the drawing before, and tell the page while they are answered", async () => {
    const s = await loaded();
    const drawing = deferred();
    const answer = deferred<boolean>();
    s.mermaid.render.mockImplementationOnce(() => drawing.promise);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    s.plantuml.send.mockImplementationOnce(() => ({ box: {}, hasImage: answer.promise }));
    s.drawing.sending.holdPlantUml({ theme: "light", mode: "consent" });
    s.drawing.sending.noteShown(s.drawing.body.getGeneration());
    void s.drawing.editing.commitBlock(s.idOf("A"), "A2");
    s.drawing.sending.runWaitingPlantUml();
    await vi.waitFor(() => expect(s.mermaid.render).toHaveBeenCalledTimes(1));
    expect(s.plantuml.send).not.toHaveBeenCalled();
    drawing.resolve();
    await vi.waitFor(() => expect(s.log.at(-1)).toBe("waitingPlantUmlAnswered"));
    expect(s.plantuml.send).toHaveBeenCalledTimes(1);
    answer.resolve(false);
    await s.drawing.queue.rendered();
  });

  it("AT-ORC-52b should tell the page of each closed editor, and turn the boxes it kept aside into [Render] boxes", async () => {
    const s = await loaded();
    s.drawing.rendering.holdBlock(s.idOf("A"));
    s.drawing.rendering.releaseBlock();
    s.drawing.sending.holdPlantUml({ theme: "light", mode: "consent" });
    s.drawing.sending.turnHeldPlantUmlToRender();
    expect(only(s.log, "blockReleased", "plantuml.showRenderBox")).toEqual(["blockReleased", "plantuml.showRenderBox"]);
  });

  it("AT-ORC-52c should draw a block that the drawings left out while its editor was open, also when the document is the one drawn last", async () => {
    const s = await loaded();
    s.markdown.isStale.mockReturnValue(true);
    s.drawing.rendering.holdBlock(s.idOf("A"));
    s.drawing.rendering.releaseBlock();
    await s.drawing.queue.rendered();
    expect(s.markdown.replaceBlocks).toHaveBeenCalledTimes(1);
  });
});

describe("AT-ORC-53 what the class lends to others (INV-67, AT-PERF-06)", () => {
  it("AT-ORC-53a should read inline text with the link definitions of the document", async () => {
    const s = await loaded("[a]\n\n[a]: https://example.com/\n");
    s.drawing.editing.textLexers().lexInline("[a]");
    const [, links] = s.markdown.lexInline.mock.lastCall as [string, object];
    expect(links).toBe((s.drawing.body.getModel() as MarkdownBlockModel).links);
    expect(Object.keys(links)).toEqual(["a"]);
  });

  it("AT-ORC-53b should measure each drawn commit, and leave no mark for a commit without a change", async () => {
    const s = await loaded();
    performance.clearMeasures();
    await s.drawing.editing.commitBlock(s.idOf("A"), "A2");
    expect(performance.getEntriesByName("grsmd-commit", "measure")).toHaveLength(1);
    const marks = performance.getEntriesByType("mark").length;
    await s.drawing.editing.commitBlock(s.idOf("B"), "B");
    expect(performance.getEntriesByType("mark")).toHaveLength(marks);
  });
});

describe("AT-ORC-55 what the drawings lacked is asked for, forgotten and requested in this order (INV-81, 11-g)", () => {
  /** Summary: The function shall let a stand-in lack one library until it is told to forget, and return how many it lacks now. */
  function lack(missingLibraries: Mock, forgetMissingLibraries: Mock, name: string): () => number {
    let names = [name];
    missingLibraries.mockImplementation(() => names);
    forgetMissingLibraries.mockImplementation(() => void (names = []));
    return () => names.length;
  }

  it("AT-ORC-55 should request each library once, after all renderers that were asked have forgotten", async () => {
    const s = setup();
    const left = [
      lack(s.markdown.missingLibraries, s.markdown.forgetMissingLibraries, "katex"),
      lack(s.mermaid.missingLibraries, s.mermaid.forgetMissingLibraries, "mermaid"),
      lack(s.code.missingLibraries, s.code.forgetMissingLibraries, "hljs"),
    ];
    const requests: [name: string, left: number[]][] = [];
    s.libraries.dispatch.mockImplementation(async (name) => {
      requests.push([name, left.map((count) => count())]);
      return false;
    });
    await s.drawing.diagrams.requestMissingLibraries("full");
    await s.drawing.viewKind.renderCodeView(codeFile(), "x = 1\n", () => {});
    expect(requests).toEqual([["katex", [0, 0, 1]], ["mermaid", [0, 0, 1]], ["hljs", [0, 0, 0]]]);
  });
});
