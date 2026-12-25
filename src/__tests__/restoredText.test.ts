import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { JSDOM } from "jsdom";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), showToast: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { installBoot } from "../js/boot.ts";
import { letBrowserKeepText } from "../js/restoredText.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import type { TestApp } from "./helpers/appStack.ts";

// Spec: INV-21 (18).

const PAGE = readFileSync("src/index.html", "utf8");

describe("the text that the browser puts back into #editor", () => {
  /** Summary: The function shall give the markup of the page as the browser reads it, with these texts put back into the two fields. */
  function pageWith(text: string, owner: string) {
    const win = new JSDOM(PAGE).window;
    const editor = win.document.getElementById("editor") as HTMLTextAreaElement;
    const field = win.document.getElementById("editorTextOwner") as HTMLInputElement;
    editor.value = text;
    field.value = owner;
    return { win, editor, field };
  }

  it("AT-RTX-01 (INV-21 (18-d)) should have a page that lets the browser put the text back, with the field that tells whose text it is", () => {
    const { document: page } = new JSDOM(PAGE).window;
    const [editor, field] = ["editor", "editorTextOwner"].map((id) => page.getElementById(id) as HTMLInputElement);
    expect(editor.hasAttribute("autocomplete")).toBe(false); // Why: Firefox looks at it only when it reads the page.
    expect([editor, field].map(({ name }) => page.getElementsByName(name).length)).toEqual([1, 1]); // Why: Chromium puts the text of a field into another one of the same name, also of none.
    expect([editor.name, field.name]).toEqual(["editor", "editorTextOwner"]);
    expect([field.type, field.hasAttribute("autocomplete"), field.hasAttribute("value")]).toEqual(["hidden", false, false]);
  });

  it("AT-RTX-02 (INV-21 (18-e)) should empty #editor before the page is used when the text is of a document, and only then", () => {
    const ofDocument = pageWith("# Saved", "document");
    installBoot(ofDocument.win as unknown as Window);
    expect([ofDocument.editor.value, ofDocument.field.value]).toEqual(["", ""]);

    const typed = pageWith("typed", "");
    installBoot(typed.win as unknown as Window);
    expect(typed.editor.value).toBe("typed");
  });

  it("AT-RTX-03 (INV-21 (18-d)) should tell a text of the user from one of a document in both ways that browsers look at", () => {
    const { editor, field } = pageWith("a", "");
    letBrowserKeepText(editor, field, false);
    expect([editor.getAttribute("autocomplete"), field.value]).toEqual(["off", "document"]);
    letBrowserKeepText(editor, field, true);
    expect([editor.getAttribute("autocomplete"), field.value]).toEqual([null, ""]);
  });
});

describe("whose text #editor holds while the page is used", () => {
  let app: TestApp;
  let field: HTMLInputElement;

  beforeEach(async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    app = await setupApp();
    field = app.elements.editorTextOwner;
  });
  afterEach(() => {
    app.teardown();
    vi.restoreAllMocks();
  });

  const isKept = () => {
    const isAttributeOff = app.elements.editor.getAttribute("autocomplete") === "off";
    expect(isAttributeOff).toBe(field.value === "document");
    return !isAttributeOff;
  };
  const type = (text: string) => {
    app.elements.editor.value = text;
    app.elements.editor.dispatchEvent(new InputEvent("input", { inputType: "insertText", bubbles: true }));
  };

  it("AT-RTX-04 (INV-21 (18-d)) should let the browser keep a typed text until it is displayed, and again from the next typed letter", async () => {
    expect(isKept()).toBe(true);
    type("# Typed");
    expect(isKept()).toBe(true);
    app.elements.renderLightBtn.click();
    await settle();
    expect(app.orchestrator.getBody()).toBe("# Typed");
    expect(isKept()).toBe(false);
    type("# Typed more");
    expect(isKept()).toBe(true);
    app.elements.renderLightBtn.click();
    await settle();
    expect(isKept()).toBe(false);
  });

  it("AT-RTX-05 (INV-21 (18-e)) should not let the browser keep the text of an opened document, also after a letter typed before was let go", async () => {
    type("typed");
    document.dispatchEvent(dropEvent(new File(["# Opened\n"], "a.md")));
    await settle();
    expect(app.elements.editor.value).toBe("# Opened\n");
    expect(isKept()).toBe(false);
  });
});
