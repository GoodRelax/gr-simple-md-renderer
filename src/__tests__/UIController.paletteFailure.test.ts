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
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { keydown, tap } from "./helpers/editDom.ts";
import { fakeFileAccess } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";

// Spec: 11-c, 11-f, 11-h, INV-32, INV-57.
// Why: The palette and the edit mode are two state machines, so a mistake in one of them must not leave the user with a palette that no key hides or an edit mode without a palette.

const DOC = "# Title\n\nHello world.\n";

let app: TestApp;
let errors: unknown[];

/** Why: jsdom gives an error of a handler to the window, and one that nobody takes fails the run. */
const takeError = (e: ErrorEvent) => {
  errors.push(e.error);
  e.preventDefault();
};

beforeEach(() => {
  errors = [];
  window.addEventListener("error", takeError);
});

afterEach(() => {
  vi.restoreAllMocks();
  app?.teardown();
  app = null as unknown as TestApp;
  window.removeEventListener("error", takeError);
  vi.unstubAllGlobals();
});

async function open(text = DOC, name = "doc.md") {
  app = await setupApp({ fileAccess: fakeFileAccess(), codeDialog: { ask: vi.fn() } as unknown as NonNullable<Parameters<typeof setupApp>[0]>["codeDialog"], codeEditor: true, withSearch: true });
  document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 }), null));
  await settle();
}

const failure = new Error("palette failed");
const failOnce = () => {
  throw failure;
};
const paragraph = () => app.preview.querySelector("p") as HTMLElement;
const pressEdit = () => app.elements.editBtn.click();
const doubleClick = () => paragraph().dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
const typeInTopEditor = () => {
  app.elements.editor.value = "Typed.\n";
  app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
};
/** Summary: The function shall return whether the palette shows and whether 11-c is in the edit mode. */
const modes = () => [app.ui.palette.isShown(), !app.ui.blockEdit._currentBlockEditState.startsWith("browsing")];

describe("AT-UI-122 the palette and the edit mode agree after a mistake in the program (11-c, 11-f, 11-h)", () => {
  it.each([
    ["[Edit]", pressEdit],
    ["a double click", doubleClick],
  ])("AT-UI-122a (INV-32, INV-57) should stay in the reading view when the palette cannot show at %s, and enter the edit mode at the next one", async (_way, go) => {
    await open();
    vi.spyOn(app.ui.palette, "_startEditLook").mockImplementationOnce(failOnce);
    await go();
    expect([errors, modes()]).toEqual([[failure], [false, false]]);
    await go();
    expect(modes()).toEqual([true, true]);
  });

  it.each([
    ["[Edit]", pressEdit],
    ["Esc", () => keydown(document.body, "Escape")],
  ])("AT-UI-122b (INV-32, INV-28) should stay in the edit mode when the palette cannot hide at %s, and leave it at the next one", async (_way, go) => {
    await open();
    await pressEdit();
    vi.spyOn(app.ui.palette, "_endEditLook").mockImplementationOnce(failOnce);
    await go();
    expect([errors, modes()]).toEqual([[failure], [true, true]]);
    await go();
    expect(modes()).toEqual([false, false]);
  });

  it.each([
    ["11-l cannot follow the commit", () => void vi.spyOn(app.ui.topEditor, "_step").mockImplementationOnce(failOnce)],
    ["the hidden palette cannot let go of the replace", () => void vi.spyOn(app.ui.documentFind as NonNullable<typeof app.ui.documentFind>, "setReplaceEnabled").mockImplementationOnce(failOnce)],
  ])("AT-UI-122f (INV-32) should leave the edit mode with the palette, with the committed text in the document, when %s at [Edit] on a changed block", async (_name, breakAfter) => {
    await open();
    await pressEdit();
    tap(paragraph());
    app.blockEditor().value = "Hello changed.";
    breakAfter();
    await pressEdit();
    expect([errors, modes(), app.drawing.body.getBody()]).toEqual([[failure], [false, false], DOC.replace("world", "changed")]);
    await pressEdit();
    tap(paragraph());
    expect([modes(), app.blockEditor().value]).toEqual([[true, true], "Hello changed."]);
  });

  it.each([
    ["the place of the text cannot be put back", () => void vi.spyOn(app.drawing.viewKind, "holdReadingPosition").mockImplementationOnce(() => failOnce)],
    ["Find cannot let the replace work", () => void vi.spyOn(app.ui.documentFind as NonNullable<typeof app.ui.documentFind>, "setReplaceEnabled").mockImplementationOnce(failOnce)],
  ])("AT-UI-122c (INV-32) should enter the edit mode with the palette when %s at [Edit]", async (_name, breakAfter) => {
    await open();
    breakAfter();
    await pressEdit();
    expect([errors, modes()]).toEqual([[failure], [true, true]]);
    tap(paragraph());
    expect(app.blockEditor().value).toBe("Hello world.");
  });

  it("AT-UI-122d (INV-45) should leave the text of #editor unrendered when the palette cannot show at a double click", async () => {
    await open();
    typeInTopEditor();
    vi.spyOn(app.ui.palette, "_startEditLook").mockImplementationOnce(failOnce);
    doubleClick();
    expect([errors, modes(), app.drawing.body.getBody(), app.elements.editor.value]).toEqual([[failure], [false, false], DOC, "Typed.\n"]);
  });

  it("AT-UI-122e (INV-85) should show the code again without the code editor when the palette cannot show at [Edit]", async () => {
    await open("a();\n", "a.js");
    vi.spyOn(app.ui.palette, "_startEditLook").mockImplementationOnce(failOnce);
    await pressEdit();
    expect([errors, app.codeEdit.editCodeText.isEditing(), app.ui.palette.isShown(), document.body.classList.contains("code-edit")]).toEqual([[failure], false, false, false]);
    expect(app.preview.textContent).toContain("a();");
    await pressEdit();
    expect([app.codeEdit.editCodeText.isEditing(), app.ui.palette.isShown()]).toEqual([true, true]);
  });
});
