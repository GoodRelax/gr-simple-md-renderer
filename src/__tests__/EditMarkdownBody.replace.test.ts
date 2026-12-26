import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});

import { listenToDrawingSide } from "../js/drawingSide.ts";
import { setupEdit, flush } from "./helpers/editStack.ts";
import type { EditStack } from "./helpers/editStack.ts";
import type MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";

// Spec: INV-80, INV-48, INV-42.
// Why: A replace of Search is one change for Undo.

let s: EditStack;

afterEach(() => {
  s?.teardown();
  s = null as unknown as EditStack;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("EditMarkdownBody.replaceBody (INV-80)", () => {
  it("AT-SRCH-11 should make the new body one undoable change, keep the ids of blocks whose text did not change, and change nothing for the same body", async () => {
    const body = "# Title\n\nFirst one.\n\nSecond one.\n\nThird.\n";
    s = await setupEdit(body);
    const o = s.drawing;
    const idsBefore = (o.body.getModel() as MarkdownBlockModel).getBlocks().map((b) => b.id);
    const changed = vi.fn();
    listenToDrawingSide(o, { onModelChanged: changed, onBlockSplitFailed: vi.fn(), onDrawFailed: vi.fn() });

    const replaced = body.replace(/one/g, "two");
    await o.editing.replaceBody(replaced, body.indexOf("First"));
    await flush();
    expect(o.body.getBody()).toBe(replaced);
    expect(changed).toHaveBeenCalledTimes(1);
    const idsAfter = (o.body.getModel() as MarkdownBlockModel).getBlocks().map((b) => b.id);
    expect(idsAfter[0]).toBe(idsBefore[0]); // Why: "# Title" is kept.
    expect(idsAfter[3]).toBe(idsBefore[3]); // Why: "Third." is kept.
    expect(idsAfter[1]).not.toBe(idsBefore[1]);
    expect(s.preview.textContent).toContain("First two.");
    expect(s.preview.textContent).toContain("Second two.");

    expect(o.body.canUndo()).toBe(true);
    await o.editing.undoLastCommit();
    await flush();
    expect(o.body.getBody()).toBe(body);
    expect(o.body.canUndo()).toBe(false);
    await o.editing.redoLastCommit();
    await flush();
    expect(o.body.getBody()).toBe(replaced);

    changed.mockClear();
    await o.editing.replaceBody(replaced, 0);
    expect(changed).not.toHaveBeenCalled();
    await o.editing.undoLastCommit();
    await flush();
    expect(o.body.getBody()).toBe(body); // Why: A record of the replace without a change would have been undone first and left the replaced body.
  });

  // Why: jsdom has no layout, so each block says the place it wants kept by the element asked for.
  it.each([
    ["longer text before it", "a cat\n\na cat\n\na cat\n", "a very long animal of the house", 2],
    ["an empty text", "a cat\n\na cat\n\na cat\n", "", 2],
    ["its block goes: the next one", "cat\n\ncat\n\ncat\n\nEnd.\n", "", 0],
    ["its block goes and none follows: the last one", "Start.\n\ncat\n\ncat\n\ncat\n", "", 0],
    ["more blocks before it", "a cat\n\na cat\n\na cat\n", "x\n\ny", 4],
  ])("AT-SRCH-44 (INV-46 (2)) should bring back to the place its block, and no other, when all are replaced with the third match as the current one, for %s", async (_name, body, template, index) => {
    s = await setupEdit(body);
    const o = s.drawing;
    const at = [...body.matchAll(/cat/g)][2].index;
    const replaced = body.replaceAll("cat", template);
    const restore = vi.spyOn(o.rendering.scrollManager, "restoreAnchor");
    await o.editing.replaceBody(replaced, at, at + 2 * (template.length - 3));
    await flush();
    const blocks = [...s.preview.querySelectorAll(".md-block")];
    expect(new Set(restore.mock.calls.map(([, element]) => blocks.indexOf(element as Element)))).toEqual(new Set([index]));
  });

  it.each([["before", true], ["after", false]])("AT-SRCH-47 (INV-46 (21)) should hold the edited block, and never the pair of the replace, on Undo and Redo of an edit %s a replace that took a block away", async (_name, editsFirst) => {
    s = await setupEdit("Intro\n\nneedle\n\nEnd.\n");
    const o = s.drawing;
    vi.spyOn(s.scrollMemento, "shownBottomEdge").mockReturnValue(600); // Why: Every top is 0 in jsdom, so every block starts in what is shown.
    const restore = vi.spyOn(o.rendering.scrollManager, "restoreAnchor");
    const held = async (step: () => Promise<void>) => {
      restore.mockClear();
      await step();
      await flush();
      return [...new Set(restore.mock.calls.map(([, element]) => (element as Element | null)?.textContent?.trim()))];
    };
    const edit = () => o.editing.commitBlock(s.block((b) => b.raw.startsWith("Intro")).block.id, "Intro more");
    const replace = () => o.editing.replaceBody(o.body.getBody().replace("needle", ""), o.body.getBody().indexOf("needle"));
    for (const step of editsFirst ? [edit, replace] : [replace, edit]) await held(step);
    const undo = () => o.editing.undoLastCommit();
    const redo = () => o.editing.redoLastCommit();
    const heldBlocks = [await held(undo), await held(undo), await held(redo), await held(redo)];
    expect(heldBlocks).toEqual(editsFirst ? [["needle"], ["Intro"], ["Intro more"], ["End."]] : [["Intro"], ["needle"], ["End."], ["Intro more"]]);
  });

  /** Summary: The function shall make the blocks of these texts, in this order, the ones that start in what is shown, and return what gives the texts of the blocks brought back to their place. */
  function showOnly(...texts: string[]) {
    const { scrollManager } = s.drawing.rendering;
    const shown = () =>
      texts.map((text, index) => ({ element: [...s.preview.querySelectorAll(".md-block")].find((block) => block.textContent?.trim() === text) as Element, index, count: texts.length, offsetTop: 0 }));
    vi.spyOn(scrollManager, "captureShownBlocks").mockImplementation(shown);
    vi.spyOn(scrollManager, "captureBlockPlace").mockImplementation(() => shown()[0]);
    const restore = vi.spyOn(scrollManager, "restoreAnchor");
    return () => [...new Set(restore.mock.calls.map(([, element]) => (element as Element | null)?.textContent?.trim()))];
  }

  it("AT-SRCH-48 (INV-46 (21-a)) should hold the first shown block that is in the model that comes back, though a changed one is above it, on Undo of a replace that took blocks away, scrolled away since", async () => {
    const body = "needle\n\nTop.\n\nneedle\n\nb needle\n\nKept.\n";
    s = await setupEdit(body);
    const o = s.drawing;
    await o.editing.replaceBody(body.replaceAll("needle", ""), 0);
    await flush();
    const held = showOnly("b", "Kept.");
    await o.editing.undoLastCommit();
    await flush();
    expect(held()).toEqual(["Kept."]);
  });

  it("AT-SRCH-48b (INV-46 (21)) should hold the block of the replace on Redo too, though a changed one is above the view", async () => {
    const body = "needle\n\nTop.\n\nKept.\n";
    s = await setupEdit(body);
    const o = s.drawing;
    await o.editing.replaceBody(body.replace("needle", "thread"), body.indexOf("Kept"));
    await o.editing.undoLastCommit();
    await flush();
    const held = showOnly("Kept.");
    await o.editing.redoLastCommit();
    await flush();
    expect(held()).toEqual(["Kept."]);
  });

  it("AT-SRCH-49 (INV-46 (20)) should hold the first shown block that the model has for an open block committed in the same task as the replace, as the screen still shows the block before the commit", async () => {
    s = await setupEdit("needle\n\nb needle\n\nKept.\n");
    const o = s.drawing;
    const held = showOnly("b needle", "Kept.");
    void o.editing.commitBlock(s.block((b) => b.raw.startsWith("b")).block.id, "b more needle");
    const body = o.body.getBody();
    const offset = o.place.offsetsToHold(body.lastIndexOf("needle"))[0];
    await o.editing.replaceBody(body.replaceAll("needle", ""), offset, offset - 12);
    await flush();
    expect(held()).toEqual(["Kept."]);
  });

  it("AT-SRCH-50 (INV-46 (2)) should hold its own block, not the first one that starts there, when one match is replaced in a paragraph that starts above what is shown", async () => {
    const body = "Long needle.\n\nKept.\n";
    s = await setupEdit(body);
    const held = showOnly("Kept.");
    await s.drawing.editing.replaceBody(body.replace("needle", "a much longer text"), body.indexOf("needle"));
    await flush();
    expect(held()).toEqual(["Long a much longer text."]);
  });
});
