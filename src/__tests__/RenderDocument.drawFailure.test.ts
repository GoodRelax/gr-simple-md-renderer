import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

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
import { tap } from "./helpers/editDom.ts";
import type { EditStack } from "./helpers/editStack.ts";
import type { Mock } from "vitest";

const TABLE = "| Col1 | Col2 |\n|---|---|\n| a | b |";
const BODY = "First one.\n\n```mermaid\nflowchart TD\n```\n\nLast one.\n";

let s: EditStack;
let drawFailed: Mock<() => void>;
let consoleError: Mock;

beforeEach(async () => {
  s = await setupEdit(BODY);
  drawFailed = vi.fn();
  listenToDrawingSide(s.drawing, { onModelChanged: vi.fn(), onBlockSplitFailed: vi.fn(), onDrawFailed: drawFailed });
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {}) as unknown as Mock;
});

afterEach(() => {
  s?.teardown();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Summary: The function shall make the next count insertions of the blocks into the preview throw. */
function failInsertions(count: number) {
  const real = s.markdownRenderer._placeInOrder.bind(s.markdownRenderer);
  let left = count;
  return vi.spyOn(s.markdownRenderer, "_placeInOrder").mockImplementation((elements) => {
    if (left-- > 0) throw new Error("insertion refused");
    real(elements);
  });
}

const texts = () => [...s.preview.children].map((el) => (el.querySelector("table") ? "table" : el.querySelector(".mermaid") ? "diagram" : el.textContent?.trim()));
const firstId = () => s.block((b) => b.raw.startsWith("First")).block.id;

describe("a change whose drawing fails (INV-121)", () => {
  it("AT-ELN-16a CON-03 should name in the line the block of the change that failed, when a later change is asked for while a change is drawn", async () => {
    const first = firstId();
    const last = s.block((b) => b.raw.startsWith("Last")).block.id;
    vi.spyOn(s.drawing.redrawing.mermaidRenderer, "render").mockImplementationOnce(async () => {
      void s.drawing.editing.commitBlock(last, "Last changed.");
      throw new RangeError("drawing refused");
    });
    await s.drawing.editing.commitBlock(first, "First changed.");
    expect(consoleError.mock.calls[0]).toEqual([`Drawing a change of render generation ${s.drawing.body.getGeneration()} at block ${firstId()} failed:`, "RangeError"]);
  });

  it("AT-ORC-33 should draw every block again once on an insert, so that the new block shows, and say nothing", async () => {
    failInsertions(1);
    await s.drawing.editing.insertBlock(TABLE, { afterBlockId: firstId() }).rendering;
    expect(texts()).toEqual(["First one.", "table", "diagram", "Last one."]);
    expect(drawFailed).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledTimes(1);
  });

  it.each(["before", "while"])("AT-ELN-16b CON-03 should name in the line the block of the change that failed, when another block is opened %s a change is drawn and the anchor moves to it", async (when) => {
    const last = s.block((b) => b.raw.startsWith("Last")).block.id;
    vi.spyOn(s.drawing.redrawing.mermaidRenderer, "render").mockImplementationOnce(async () => {
      if (when === "while") s.drawing.place.retargetPendingAnchor(last);
      throw new RangeError("drawing refused");
    });
    const rendering = s.drawing.editing.commitBlock(firstId(), "First changed.");
    if (when === "before") s.drawing.place.retargetPendingAnchor(last);
    await rendering;
    expect(consoleError.mock.calls[0]).toEqual([`Drawing a change of render generation ${s.drawing.body.getGeneration()} at block ${firstId()} failed:`, "RangeError"]);
  });

  it.each([
    ["a commit", () => s.drawing.editing.commitBlock(firstId(), "First two."), ["First two.", "diagram", "Last one."]],
    ["a deletion", () => s.drawing.editing.deleteBlocks(firstId(), firstId()), ["diagram", "Last one."]],
    [
      "an Undo",
      async () => {
        await s.drawing.editing.commitBlock(firstId(), "First two.");
        failInsertions(1);
        await s.drawing.editing.undoLastCommit();
      },
      ["First one.", "diagram", "Last one."],
    ],
  ])("AT-ORC-34 should do the same for %s", async (_n, act, expected) => {
    if (_n !== "an Undo") failInsertions(1);
    await act();
    expect(texts()).toEqual(expected);
    expect(drawFailed).not.toHaveBeenCalled();
  });

  it("AT-ORC-34b should bring the view back on the second try to the place of the change", async () => {
    const place = { offsetTop: 40 };
    const restoreAnchor = vi.spyOn(s.scrollMemento, "restoreAnchor");
    failInsertions(1);
    await s.drawing.editing.commitBlock(firstId(), "First two.", place);
    expect(restoreAnchor.mock.lastCall?.[0]).toBe(place);
  });

  it("AT-ORC-34c should bring the view back on the second try to where it was scrolled when the change holds no place", async () => {
    vi.spyOn(s.scrollMemento, "readScrollTop").mockReturnValue(120);
    const restore = vi.spyOn(s.scrollMemento, "restore").mockImplementation(() => {});
    failInsertions(1);
    await s.drawing.editing.commitBlock(firstId(), "First three.", null);
    expect(restore.mock.calls).toEqual([[120]]);
  });

  it("AT-ORC-35 should tell the listener once when the second try fails too, keep the change in the document, and show both on the next change", async () => {
    failInsertions(2);
    await s.drawing.editing.insertBlock(TABLE, { afterBlockId: firstId() }).rendering;
    expect(drawFailed).toHaveBeenCalledTimes(1);
    expect(s.drawing.body.getBody()).toContain(TABLE);
    expect(texts()).toEqual(["First one.", "diagram", "Last one."]);
    await s.drawing.editing.commitBlock(firstId(), "First two.");
    expect(texts()).toEqual(["First two.", "table", "diagram", "Last one."]);
    expect(drawFailed).toHaveBeenCalledTimes(1);

    // Why: A commit takes its old block off the screen before the new one is in place, so the first try alone leaves a hole.
    failInsertions(2);
    await s.drawing.editing.commitBlock(firstId(), "First three.");
    expect(texts()).toEqual(["First two.", "table", "diagram", "Last one."]);
  });

  it("AT-ORC-36 should keep the block of an open editor over the second try, and let the queue go on when the document is replaced meanwhile", async () => {
    const last = s.block((b) => b.raw.startsWith("Last"));
    s.drawing.rendering.holdBlock(last.block.id);
    failInsertions(1);
    await s.drawing.editing.insertBlock(TABLE, { afterBlockId: firstId() }).rendering;
    expect(s.markdownRenderer.getBlockElement(last.block.id)).toBe(last.el);
    expect(last.el.isConnected).toBe(true);
    s.drawing.rendering.releaseBlock();
    await flush();

    vi.mocked(s.markdownRenderer._placeInOrder).mockImplementation(() => {
      void s.drawing.viewKind.loadMarkdown("# New\n", "light");
      throw new Error("insertion refused");
    });
    const redraw = vi.spyOn(s.markdownRenderer, "redrawBlocks");
    await s.drawing.editing.commitBlock(firstId(), "First two.");
    await flush();
    expect(redraw).not.toHaveBeenCalled();
    expect(drawFailed).not.toHaveBeenCalled();
    expect(texts()).toEqual(["New"]);
  });

  it("AT-ORC-37 should draw PlantUML again as a [Render] box, with no dialog and nothing sent (INV-02, INV-23)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await s.drawing.viewKind.loadMarkdown("First one.\n\n```plantuml\nA -> B\n```\n", "light");
    confirm.mockClear();
    failInsertions(1);
    await s.drawing.editing.commitBlock(firstId(), "First two.");
    expect(confirm).not.toHaveBeenCalled();
    expect(s.preview.querySelector("img")).toBeNull();
    expect(s.preview.textContent).toContain("Render");
  });
});

describe("AT-ORC-45 a document whose full render fails (INV-121)", () => {
  /** Summary: The function shall make the next count full draws of the blocks throw. */
  function failFullDraws(count: number) {
    const real = s.markdownRenderer.renderBlocks.bind(s.markdownRenderer);
    let left = count;
    return vi.spyOn(s.markdownRenderer, "renderBlocks").mockImplementation((model) => {
      if (left-- > 0) throw new Error("drawing refused");
      real(model);
    });
  }

  it("AT-ORC-45a should draw the document once more and say nothing when that works", async () => {
    failFullDraws(1);
    await s.drawing.viewKind.loadMarkdown("# New\n", "light");
    expect([texts(), drawFailed.mock.calls.length]).toEqual([["New"], 0]);
  });

  it("AT-ORC-45b should tell the listener once when the second try fails too, and draw the whole document at the next change", async () => {
    const draws = failFullDraws(2);
    await s.drawing.viewKind.loadMarkdown("New one.\n\nNew two.\n", "light");
    expect([draws.mock.calls.length, drawFailed.mock.calls.length]).toEqual([2, 1]);
    await s.drawing.editing.commitBlock(s.block((b) => b.raw.startsWith("New two")).block.id, "New three.");
    expect([texts(), draws.mock.calls.length, drawFailed.mock.calls.length]).toEqual([["New one.", "New three."], 3, 1]);
  });

  it("AT-ORC-45c should not draw the document again when only a diagram failed, so that PlantUML asks once (INV-02)", async () => {
    const draws = failFullDraws(0);
    vi.spyOn(s.drawing.redrawing.mermaidRenderer, "render").mockRejectedValueOnce(new Error("drawing refused"));
    await s.drawing.viewKind.loadMarkdown("# New\n", "light");
    expect([texts(), draws.mock.calls.length, drawFailed.mock.calls.length]).toEqual([["New"], 1, 0]);
  });

  it("AT-ORC-45d should leave the drawing to the newer document when one came meanwhile", async () => {
    const draws = vi.spyOn(s.markdownRenderer, "renderBlocks").mockImplementationOnce(() => {
      void s.drawing.viewKind.loadMarkdown("# Newer\n", "light");
      throw new Error("drawing refused");
    });
    await s.drawing.viewKind.loadMarkdown("# New\n", "light");
    await flush();
    expect([texts(), draws.mock.calls.length, drawFailed.mock.calls.length]).toEqual([["Newer"], 2, 0]);
  });
});

describe("AT-ORC-38 the old blocks put back after both draws failed can be opened (INV-121 (2))", () => {
  it.each([["insert"], ["commit"]])("should know each block again by its number, and open its editor on a press, after %s", async (kind) => {
    const ids = () => [...s.preview.children].map((el) => s.markdownRenderer.findBlockIdAt(el));
    const before = ids();
    const last = s.block((b) => b.raw.startsWith("Last"));
    failInsertions(2);
    if (kind === "insert") await s.drawing.editing.insertBlock(TABLE, { afterBlockId: firstId() }).rendering;
    else await s.drawing.editing.commitBlock(firstId(), "First two.");
    expect(drawFailed).toHaveBeenCalledTimes(1);
    expect(ids()).toEqual(before);
    expect(s.markdownRenderer.getBlockElement(last.block.id)).toBe(last.el);
    tap(last.el.firstElementChild as HTMLElement);
    expect(s.editor()?.value).toBe("Last one.");
  });
});
