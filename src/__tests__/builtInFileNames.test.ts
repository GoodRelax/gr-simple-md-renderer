import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../js/utils.ts", async (load) => ({ ...(await load<typeof import("../js/utils.ts")>()), applyTheme: vi.fn(), showToast: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) }));
vi.mock("../js/earlyInput.ts", async (load) => ({ ...(await load<typeof import("../js/earlyInput.ts")>()), FILE_SYSTEM_HANDLE_SUPPORTED: true }));
vi.mock("../js/classes/ModalController.ts", () => ({ default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() } }));

import { showToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { languageOfFileName } from "../js/fileNames.ts";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";
import { dropEvent, settle, setupApp } from "./helpers/appStack.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import { keydown } from "./helpers/editDom.ts";
import type { TestApp } from "./helpers/appStack.ts";

// Spec: INV-85, INV-90, INV-137, 5.3.
// Why: A file can have a name that every JavaScript object has as a property (constructor, toString), and a lookup in a plain object finds that property for a language.

const BUILT_IN_NAMES = Object.getOwnPropertyNames(Object.prototype);

describe("the language of a file whose name every object has (5.3)", () => {
  it.each(BUILT_IN_NAMES)("AT-CEC-97 should give no language to a file with the name %s, whole or as the extension", (name) => {
    expect([name, name.toUpperCase(), `a.${name}`, `.${name}`].map(languageOfFileName)).toEqual([null, null, null, null]);
  });
});

describe("the code view after a Save as under a name that every object has (INV-85, INV-90)", () => {
  let app: TestApp;

  beforeEach(() => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(window, "alert").mockImplementation(() => {});
  });

  afterEach(() => {
    app.teardown();
    vi.restoreAllMocks();
    vi.mocked(showToast).mockClear();
  });

  /** Why: The page of the helper has a fake for the code view, so its calls go to the real one with the real highlight.js. */
  async function saveAsAndLeave(name: string) {
    const access = fakeFileAccess({ picker: Promise.resolve(fakeFileHandle({ name })) });
    app = await setupApp({ fileAccess: access, codeEditor: true });
    const real = new SourceFileRenderer(CONFIG, app.preview, new HljsColorizer(), true, () => {});
    for (const method of ["render", "showText", "takeSavedFile", "currentMeta", "destroy"] as const) {
      app.sourceFileRenderer[method].mockImplementation((...given: unknown[]) => (real[method] as (...all: unknown[]) => unknown)(...given));
    }
    document.dispatchEvent(dropEvent(new File(["let a = 1;\n"], "a.js", { lastModified: 1000 }), fakeFileHandle({ name: "a.js" })));
    await settle();
    app.elements.editBtn.click();
    await settle();
    const area = app.preview.querySelector("#codeEditBody textarea.code-edit-input") as HTMLTextAreaElement;
    area.value = "let b = 2;\n";
    area.dispatchEvent(new Event("input", { bubbles: true }));
    keydown(area, "s", { ctrlKey: true, shiftKey: true });
    await settle();
    app.elements.editBtn.click();
    await settle();
    return {
      written: access.writes.map(({ text }) => new TextDecoder().decode(text as Uint8Array)),
      isEditorGone: app.preview.querySelector("#codeEditBody") === null,
      lines: [...app.preview.querySelectorAll("#codeViewBody .code-line")].map((line) => line.textContent),
    };
  }

  it.each(["plainname", ...BUILT_IN_NAMES])("AT-CEC-96 should write the file, leave edit mode and show the text, for the name %s", async (name) => {
    expect(await saveAsAndLeave(name)).toEqual({ written: ["let b = 2;\n"], isEditorGone: true, lines: ["let b = 2;", ""] });
  });
});
