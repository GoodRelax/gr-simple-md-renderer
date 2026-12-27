import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import BlockCaretMap from "../js/classes/BlockCaretMap.ts";
import InvisibleCharOverlay from "../js/classes/InvisibleCharOverlay.ts";
import { setupEdit } from "./helpers/editStack.ts";
import { pointer, tap, keydown } from "./helpers/editDom.ts";
import type { EditStack } from "./helpers/editStack.ts";

// Spec: 11-c, INV-134.
// Summary: The tests shall hold the order of the steps of an edit, which the user sees only when a step fails or when a second edit follows the first.
// Why: Each test finds one mistake that moving a method from one part to another makes easily, and that no other unit test finds.

const DOC = "# Title\n\nHello world.\n\nSecond para.\n\nSee [a](#x) here.\n\n| A |\n|---|\n| x |\n";

let s: EditStack;
afterEach(() => {
  s?.teardown();
  s = null as unknown as EditStack;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Summary: The function shall open the block that starts so, by its id, and return its text box. */
function open(start: string): HTMLTextAreaElement {
  s.bec.dispatch(s.bec.isEditing() ? "otherBlockTapped" : "blockTapped", { kind: "block", id: s.block((b) => b.raw.startsWith(start)).block.id });
  return s.editor();
}

/** Summary: The function shall put the text into the box as a typed one. */
function type(ta: HTMLTextAreaElement, text: string) {
  ta.value = text;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
}

const bodyNow = () => s.drawing.body.getBody();
const paragraphOf = (start: string) => s.block((b) => b.raw.startsWith(start)).el.firstElementChild as HTMLElement;

describe("what one edit leaves for the next (11-c)", () => {
  it("AT-BEC-43 should take Esc in the next editor after a commit in the middle of a conversion", async () => {
    s = await setupEdit(DOC);
    open("Hello").dispatchEvent(new Event("compositionstart"));
    s.bec.dispatch("commitRequested");
    keydown(open("Second"), "Escape");
    expect(s.editor()).toBeNull();
  });

  it("AT-BEC-44 should put the next inserted block after a block typed in a gap (INV-52)", async () => {
    s = await setupEdit(DOC);
    const [title, hello] = (s.drawing.body.getModel() as NonNullable<ReturnType<typeof s.drawing.body.getModel>>).getBlocks();
    s.bec.dispatch("gapInsertRequested", { kind: "gap", afterBlockId: title.id, beforeBlockId: hello.id });
    type(s.editor(), "Typed.");
    keydown(s.editor(), "Escape");
    s.bec.dispatch("blockInsertRequested", { kind: "insert", raw: "Inserted.", opens: "none" });
    expect(bodyNow()).toBe(DOC.replace("# Title\n\n", "# Title\n\nTyped.\n\nInserted.\n\n"));
  });

  it("AT-BEC-45 should open nothing at the release of a press that began before the edit mode ended", async () => {
    s = await setupEdit(DOC);
    pointer(paragraphOf("Hello"), "pointerdown");
    s.bec.dispatch("editModeToggled");
    s.bec.dispatch("editModeToggled");
    pointer(paragraphOf("Hello"), "pointerup");
    expect(s.editor()).toBeNull();
  });
});

describe("the typed text is in the document before its editor goes (RVF-98)", () => {
  it("AT-BEC-46 should keep the editor with its text when the document cannot take the text", async () => {
    s = await setupEdit(DOC);
    type(open("Hello"), "Changed.");
    vi.spyOn(s.drawing.body, "takeChange").mockImplementationOnce(() => {
      throw new Error("not taken");
    });
    expect(() => s.bec.dispatch("commitRequested")).toThrow("not taken");
    expect([s.editor()?.value, bodyNow(), s.host.onCommitFailed.mock.calls.length]).toEqual(["Changed.", DOC, 1]);
  });

  it("AT-BEC-47 should show the page a closed editor when it tells of the close", async () => {
    s = await setupEdit(DOC);
    type(open("Hello"), "Changed.");
    const seen: unknown[] = [];
    s.host.onEditStateChanged.mockImplementation(() => void seen.push([s.bec.isEditing(), s.bec.openText(), bodyNow().includes("Changed.")]));
    s.bec.dispatch("commitRequested");
    expect(seen[0]).toEqual([false, null, true]);
  });

  it("AT-BEC-48 should let go of the block before it tells of the close", async () => {
    s = await setupEdit(DOC);
    open("Hello");
    const steps: string[] = [];
    vi.spyOn(s.drawing.rendering, "releaseBlock").mockImplementation(() => void steps.push("let go"));
    s.host.onEditStateChanged.mockImplementation(() => void steps.push("told"));
    s.bec.dispatch("commitRequested");
    expect(steps.slice(0, 2)).toEqual(["let go", "told"]);
  });
});

describe("an editor that opens, stays or closes keeps what is around it", () => {
  it("AT-BEC-49 should keep the block from the next drawing also when its editor opens half way (INV-47)", async () => {
    s = await setupEdit(DOC);
    const { id } = s.block((b) => b.raw.startsWith("Hello")).block;
    const hold = vi.spyOn(s.drawing.rendering, "holdBlock");
    vi.spyOn(InvisibleCharOverlay.prototype, "attach").mockImplementationOnce(() => {
      throw new Error("no marks");
    });
    expect(() => open("Hello")).toThrow("no marks");
    expect(hold.mock.calls).toEqual([[id]]);
    expect([s.editor() !== null, s.bec.isEditing()]).toEqual([true, true]);
  });

  it("AT-BEC-50 should leave an open cell open at a press on a link, until its click (INV-30)", async () => {
    s = await setupEdit(DOC);
    tap(s.preview.querySelector("td") as HTMLElement);
    expect(s.bec.cellState()).not.toBeNull();
    const link = s.preview.querySelector("a") as HTMLAnchorElement;
    tap(link);
    expect(s.bec.cellState()).not.toBeNull();
    link.dispatchEvent(new PointerEvent("click", { bubbles: true, cancelable: true, detail: 1, pointerType: "mouse" }));
    expect(s.bec.cellState()).toBeNull();
  });

  it("AT-BEC-51 should keep the line of the caret where it is when an editor closes without a change (INV-84)", async () => {
    s = await setupEdit(DOC);
    vi.spyOn(s.scrollMemento, "captureAnchor").mockReturnValue({ offsetTop: 100 });
    vi.spyOn(BlockCaretMap, "caretTextLineTopIn").mockReturnValue(30);
    vi.spyOn(BlockCaretMap, "placeOfLine").mockReturnValue({ count: 3, isAfterSpace: false });
    vi.spyOn(BlockCaretMap, "anchorMovedToCaretLine").mockReturnValue({ offsetTop: 77 });
    open("Hello");
    const restore = vi.spyOn(s.scrollMemento, "restoreAnchor");
    s.bec.dispatch("commitRequested");
    expect(restore.mock.calls).toEqual([[{ offsetTop: 77 }, s.block((b) => b.raw.startsWith("Hello")).el]]);
  });

  it("AT-BEC-52 should take a held Esc once, and keep the browser from acting on it (INV-28)", async () => {
    s = await setupEdit(DOC);
    const ta = open("Hello");
    expect(keydown(ta, "Escape", { repeat: true }).defaultPrevented).toBe(true);
    expect(s.editor()).toBe(ta);
    keydown(ta, "Escape");
    expect(s.editor()).toBeNull();
  });
});

describe("a text put in without the browser (INV-52)", () => {
  it("AT-BEC-53 should draw the marks on the new text", async () => {
    s = await setupEdit("Hello\u00a0world.\n");
    open("Hello");
    const layerText = () => s.preview.querySelector(".md-invisible-overlay")?.textContent;
    await vi.waitFor(() => expect(layerText()).toBe("Hello\u00a0world."));
    s.bec.applyTextEdit({ text: "Well, Hello\u00a0world.", selStart: 0, selEnd: 0 });
    await vi.waitFor(() => expect(layerText()).toBe("Well, Hello\u00a0world."));
  });

  it("AT-BEC-54 should make the place of a waiting [Paste link] an old one, also with the same selection (INV-69)", async () => {
    s = await setupEdit(DOC);
    open("Hello").setSelectionRange(0, 5);
    const before = s.bec.linkPasteTarget();
    s.bec.applyTextEdit({ text: "Howdy world.", selStart: 0, selEnd: 5 });
    const after = s.bec.linkPasteTarget();
    expect(after).toMatchObject({ start: 0, end: 5 });
    expect(after).not.toEqual(before);
  });
});

describe("what a key and a paste do not ask for (INV-51, INV-69)", () => {
  it("AT-BEC-55 should read no pasted text without a selection, and make no lexers for the browser's own Enter", async () => {
    s = await setupEdit("```\ncode here\n```\n\nHello world.\n");
    vi.spyOn(InvisibleCharOverlay.prototype, "attach").mockImplementation(() => {});
    const lexers = vi.spyOn(s.drawing.editing, "textLexers");
    keydown(open("```"), "Enter");
    expect(lexers).not.toHaveBeenCalled();
    open("Hello").setSelectionRange(5, 5);
    lexers.mockClear();
    const getData = vi.fn(() => "https://a.example/");
    const paste = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData } });
    s.editor().dispatchEvent(paste);
    expect(getData).not.toHaveBeenCalled();
    expect(lexers).not.toHaveBeenCalled();
    expect(paste.defaultPrevented).toBe(false);
  });
});
