import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => ({
  ...(await vi.importActual("../js/utils.ts")),
  applyTheme: vi.fn(),
  showToast: vi.fn(),
  waitForDOMStability: vi.fn().mockResolvedValue(true),
}));

import DocumentSaving from "../js/classes/DocumentSaving.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { tap, pointer } from "./helpers/editDom.ts";
import type { TestApp } from "./helpers/appStack.ts";

// Spec: INV-116, FS-28, AT-PDF-07.

const DOC = "# Title\n\nHello world.\n";

let app: TestApp;
let sizes: string[];

const inMenu = (label: string) => document.querySelector(`.edit-palette-popover button[title="${label}"]`) as HTMLElement;

/** Summary: The function shall press and release the buttons one after the other (jsdom layout: every rect is at 0,0). */
function press(...buttons: HTMLElement[]) {
  for (const el of buttons) {
    pointer(el, "pointerdown", { x: 0, y: 0 });
    pointer(el, "pointerup", { x: 0, y: 0 });
  }
}

const choosePaper = (label: string) => press(app.paletteRoot().querySelector("#paletteSaveAs") as HTMLElement, inMenu(".pdf"), inMenu(label));

beforeEach(async () => {
  sizes = [];
  app = await setupApp({
    printPdf: (size) => sizes.push(size),
  });
  document.dispatchEvent(dropEvent(new File([DOC], "doc.md"), null));
  await settle();
  app.elements.editBtn.click();
});

afterEach(() => {
  app.teardown();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Summary: The function shall open the paragraph and type a new text for it. */
function changeParagraph() {
  tap(app.block((b) => b.type === "paragraph").el);
  const editor = app.preview.querySelector("textarea") as HTMLTextAreaElement;
  editor.value = "Changed text.";
  editor.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("the PDF of the palette (INV-116)", () => {
  it("AT-PDF-16 should hand the chosen paper to the print", () => {
    choosePaper("A3 portrait");
    expect(sizes).toEqual(["A3 portrait"]);
  });

  it("AT-PDF-07 should take the typed text of an open block into the document at once, for the print", async () => {
    changeParagraph();
    const taken = app.ui.saving.takeEditsIn();
    expect(app.drawing.body.getBody()).toContain("Changed text.");
    expect(app.ui.blockEdit.isEditing()).toBe(false);
    expect(await taken).toBe(true);
  });

  it("AT-PDF-08 should take nothing in when the user refuses the text of #editor (INV-56)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    app.elements.editor.value = "";
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    expect(await app.ui.saving.takeEditsIn()).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(app.drawing.body.getBody()).toContain("Hello world.");
  });

  it("AT-PDF-18 should take the typed text in after a wait too, where no turn of the queue runs", async () => {
    changeParagraph();
    const saving = new DocumentSaving(app.ui.saving.parts); // Why: app.ui runs each call in a turn (inTurn.ts), and the print does not.
    expect(await saving.takeEditsIn()).toBe(true);
    expect(app.drawing.body.getBody()).toContain("Changed text.");
    expect(app.ui.blockEdit.isEditing()).toBe(false);
  });

  it("AT-PDF-21 should put the text of the document back into #editor when the user refuses the empty one, where no turn of the queue runs (INV-56)", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    app.elements.editor.value = "";
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    const saving = new DocumentSaving(app.ui.saving.parts); // Why: app.ui runs each call in a turn (inTurn.ts), and the print does not.
    expect(await saving.takeEditsIn()).toBe(false);
    expect(app.elements.editor.value).toBe(DOC);
  });

  it("AT-PDF-14 should refuse, with the typed text still open, when the block cannot be committed", async () => {
    changeParagraph();
    vi.spyOn(app.drawing.editing, "prepareBlock").mockImplementation(() => {
      throw new Error("no model");
    });
    await expect(app.ui.saving.takeEditsIn()).rejects.toThrow("no model");
    expect(app.ui.blockEdit.isEditing()).toBe(true);
    expect((app.preview.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Changed text.");
  });
});
