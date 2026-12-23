import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => ({
  ...(await vi.importActual("../js/utils.ts")),
  applyTheme: vi.fn(),
  showToast: vi.fn(),
  waitForDOMStability: vi.fn().mockResolvedValue(true),
}));

import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { tap, pointer } from "./helpers/editDom.ts";
import type { TestApp } from "./helpers/appStack.ts";

// Spec: INV-116, FS-28, AT-PDF-07.

const DOC = "# Title\n\nHello world.\n";

let app: TestApp;
let bodies: string[];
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
  bodies = [];
  sizes = [];
  app = await setupApp({
    printPdf: (size) => {
      sizes.push(size);
      bodies.push(app.orchestrator.getBody());
    },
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

describe("the PDF of the palette (INV-116)", () => {
  it("AT-PDF-07 should take the typed text of an open block into the document before the print on the chosen paper", () => {
    tap(app.block((b) => b.type === "paragraph").el);
    const editor = app.preview.querySelector("textarea") as HTMLTextAreaElement;
    editor.value = "Changed text.";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    choosePaper("A3 portrait");
    expect(sizes).toEqual(["A3 portrait"]);
    expect(bodies[0]).toContain("Changed text.");
    expect(app.ui.blockEdit.isEditing()).toBe(false);
  });

  it("AT-PDF-08 should not print when the user refuses to take the text of #editor in (INV-56)", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    app.elements.editor.value = "";
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    choosePaper("A4 portrait");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sizes).toEqual([]);
  });
});
