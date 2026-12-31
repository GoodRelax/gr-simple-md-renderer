import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});
vi.mock("../js/earlyInput.ts", async () => ({
  ...(await vi.importActual("../js/earlyInput.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { applyTheme, showToast, waitForDOMStability } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle, BASE_TITLE } from "./helpers/appStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle, deferred, domError } from "./helpers/fakeFs.ts";
import { drawingOf } from "./helpers/fakeDrawer.ts";
import { loadFixtureLf, toCrlf } from "./helpers/samples.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { MockInstance } from "vitest";
import type DocumentLocation from "../js/classes/DocumentLocation.ts";
import type DocumentSession from "../js/classes/DocumentSession.ts";
import type MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";
import type { FakeFileHandle } from "./helpers/fakeFs.ts";

const M = CONFIG.messages.edit;
const BOM = String.fromCharCode(0xfeff);
const DOC = "# Title\n\nHello world.\n\nSecond para.\n";

let app: TestApp;
let confirmSpy: MockInstance<typeof window.confirm>;

beforeEach(() => {
  confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
  vi.mocked(showToast).mockClear();
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const mdFile = (text: string, name = "doc.md", lastModified = 1000) => new File([text], name, { lastModified });

/** Summary: The function shall drop a .md file (with a fake handle) and let it render. */
async function dropMd(text: string, { name = "doc.md", handle }: { name?: string; handle?: FakeFileHandle } = {}) {
  const h = handle ?? fakeFileHandle({ name, content: [text] });
  document.dispatchEvent(dropEvent(mdFile(text, name), h));
  await settle();
  return h;
}

function typeInEditor(text: string) {
  app.elements.editor.value = text;
  app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
}

function showPalette() {
  keydown(document.body, "e");
}

const isPara = (start: string) => (b: MarkdownBlock) => b.type === "paragraph" && b.raw.startsWith(start);

/** Summary: The function shall open a block in edit mode and change its text (the palette is shown first). */
function editBlock(start: string, newText: string) {
  if (!app.ui.palette.isShown()) showPalette();
  const { el } = app.block(isPara(start));
  tap(el.firstElementChild as HTMLElement);
  const ta = app.blockEditor();
  ta.value = newText;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  return ta;
}

function commitByPressingOutside() {
  pointer(document.body, "pointerdown");
  pointer(document.body, "pointerup");
}

const isDirtyTitle = () => document.title === CONFIG.edit.titleUnsavedPrefix + BASE_TITLE;

function beforeUnloadPrevented() {
  const e = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

describe("AT-UI unsaved state (INV-21, INV-22, INV-50)", () => {
  it("AT-KEY-13 (INV-14 (2)) should look at the document for its unsaved mark once for a held Ctrl+Z, and not at each repeat", async () => {
    app = await setupApp();
    await dropMd(DOC);
    editBlock("Hello", "Changed.");
    commitByPressingOutside();
    await settle();
    const ask = vi.spyOn(app.ui.unsavedMark, "askMark");
    expect(keydown(document.body, "z", { ctrlKey: true }).defaultPrevented).toBe(true);
    const asked = ask.mock.calls.length;
    expect(asked).toBeGreaterThan(0);
    expect(keydown(document.body, "z", { ctrlKey: true, repeat: true }).defaultPrevented).toBe(true);
    expect(ask).toHaveBeenCalledTimes(asked);
  });

  it("AT-UI-01 should derive the state: clean with no session, dirty after a commit, clean after undoing back, dirty with an open change or #editor input, and clean after a render to the same body", async () => {
    app = await setupApp();
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(false);
    await dropMd(DOC);
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(false);
    editBlock("Hello", "Hello there.");
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(true); // Why: The editor is open with a change.
    commitByPressingOutside();
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(true); // Why: The committed body differs.
    app.drawing.editing.undoLastCommit();
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(false);
    typeInEditor(app.elements.editor.value + "x");
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(true);
    typeInEditor(DOC);
    await app.ui.renderWithTheme("light");
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(false);
  });

  it("AT-UI-02 should put '* ' on the title while dirty and never the file name", async () => {
    app = await setupApp();
    await dropMd(DOC, { name: "secret-name.md" });
    expect(document.title).toBe(BASE_TITLE);
    editBlock("Hello", "Changed.");
    expect(isDirtyTitle()).toBe(true);
    expect(document.title).not.toContain("secret-name");
    keydown(app.blockEditor(), "Escape"); // Why: Escape applied the change (D1).
    expect(isDirtyTitle()).toBe(true);
    app.drawing.editing.undoLastCommit(); // Why: The undo goes back to the body as loaded, which is not unsaved (R6).
    expect(document.title).toBe(BASE_TITLE);
    app.drawing.editing.redoLastCommit();
    expect(isDirtyTitle()).toBe(true);
  });

  it("AT-UI-03 should show '<name> * unsaved' / '<name> - saved' in the palette status", async () => {
    app = await setupApp();
    await dropMd(DOC, { name: "notes.md" });
    showPalette();
    const status = app.paletteRoot().querySelector("#paletteStatus") as Element;
    expect(status.textContent).toBe(M.statusSaved("notes.md"));
    editBlock("Hello", "Changed.");
    expect(status.textContent).toBe(M.statusUnsaved("notes.md"));
  });

  it.each([
    ["commit", () => { editBlock("Hello", "C."); commitByPressingOutside(); }, true],
    ["undo", () => { editBlock("Hello", "C."); commitByPressingOutside(); app.drawing.editing.undoLastCommit(); }, false],
    ["editor input", () => editBlock("Hello", "C."), true],
    ["#editor input", () => typeInEditor("# Other\n"), true],
    ["full render (taken in)", async () => { typeInEditor(DOC); await app.ui.renderWithTheme("dark"); }, false],
  ])("AT-UI-04 should set the title right right after: %s", async (_name, act, dirty) => {
    app = await setupApp();
    await dropMd(DOC);
    await act();
    expect(isDirtyTitle()).toBe(dirty);
  });

  it("AT-UI-05 should prevent beforeunload for a committed change, an open change and #editor changes, and not otherwise", async () => {
    app = await setupApp();
    expect(beforeUnloadPrevented()).toBe(false);
    await dropMd(DOC);
    expect(beforeUnloadPrevented()).toBe(false);
    const ta = editBlock("Hello", "Changed.");
    expect(beforeUnloadPrevented()).toBe(true);
    keydown(ta, "Escape"); // Why: Escape applied the change (D1).
    expect(beforeUnloadPrevented()).toBe(true);
    app.drawing.editing.undoLastCommit();
    expect(beforeUnloadPrevented()).toBe(false);
    editBlock("Hello", "Changed.");
    commitByPressingOutside();
    expect(beforeUnloadPrevented()).toBe(true);
    app.drawing.editing.undoLastCommit();
    typeInEditor(DOC + "x");
    expect(beforeUnloadPrevented()).toBe(true);
  });

  describe("AT-UI-155 text of the initial state that is not a document yet (INV-21 (18), INV-22 (2))", () => {
    const TYPED = "# Typed by hand\n";
    const [clear, dropMarkdown, dropCode] = [
      () => app.elements.clearBtn.click(),
      () => void document.dispatchEvent(dropEvent(mdFile("# New\n", "new.md"))),
      () => void document.dispatchEvent(dropEvent(mdFile("let a;\n", "new.js"))),
    ];
    const WAYS: [string, () => void, string][] = [["[Clear]", clear, ""], ["a drop of a Markdown file", dropMarkdown, "# New\n"], ["a drop of a code file", dropCode, ""]];

    it.each(WAYS)("(a) should ask once at %s, and keep the text on Cancel", async (_way, go) => {
      app = await setupApp();
      typeInEditor(TYPED);
      confirmSpy.mockReturnValue(false);
      go();
      await settle();
      expect(confirmSpy.mock.calls).toEqual([[M.unsavedConfirm]]);
      expect([app.elements.editor.value, app.drawing.viewKind.isInitialState()]).toEqual([TYPED, true]);
    });

    it.each(WAYS)("(b) should go on at %s when the user answers OK", async (_way, go, after) => {
      app = await setupApp();
      typeInEditor(TYPED);
      go();
      await settle();
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(app.elements.editor.value).toBe(after);
    });

    it.each(WAYS)("(c) should ask nothing at %s when the text is blank", async (_way, go) => {
      app = await setupApp();
      typeInEditor(" \n\t\u3000\n");
      expect(beforeUnloadPrevented()).toBe(false);
      go();
      await settle();
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it("(d) should hold the page back while the text waits, and not after it was cleared", async () => {
      app = await setupApp();
      typeInEditor(TYPED);
      expect([beforeUnloadPrevented(), isDirtyTitle()]).toEqual([true, false]);
      app.elements.clearBtn.click();
      await settle();
      expect([beforeUnloadPrevented(), confirmSpy.mock.calls.length]).toEqual([false, 1]);
    });
  });

  describe("AT-UI-157 a document that no file holds yet (INV-21 (19), INV-22 (3))", () => {
    const TEXT = "# Not in a file\n\nHello world.\n";
    const status = () => (app.paletteRoot().querySelector("#paletteStatus") as Element).textContent;
    const paste = (text: string) => {
      const e = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: object };
      e.clipboardData = { getData: () => text };
      document.dispatchEvent(e);
    };
    const typeAndPress = (button: "renderLightBtn" | "renderDarkBtn") => {
      typeInEditor(TEXT);
      app.elements[button].click();
    };
    const STARTS: [string, () => void][] = [
      ["a paste", () => paste(TEXT)],
      ["[Light]", () => typeAndPress("renderLightBtn")],
      ["[Dark]", () => typeAndPress("renderDarkBtn")],
      ["[Edit]", () => (typeInEditor(TEXT), showPalette())],
    ];
    const WAYS: [string, () => void, string][] = [
      ["[Clear]", () => app.elements.clearBtn.click(), ""],
      ["a drop of a Markdown file", () => void document.dispatchEvent(dropEvent(mdFile("# New\n", "new.md"))), "# New\n"],
      ["a drop of a code file", () => void document.dispatchEvent(dropEvent(mdFile("let a;\n", "new.js"))), ""],
    ];
    const start = async (begin: () => void, fileAccess = fakeFileAccess()) => {
      app = await setupApp({ fileAccess });
      begin();
      await settle();
      expect(app.drawing.body.getBody()).toBe(TEXT);
    };

    it.each(STARTS)("(a) should ask before the browser leaves, and say \"not saved\" with no mark, after %s", async (_name, begin) => {
      await start(begin);
      expect([beforeUnloadPrevented(), isDirtyTitle(), status()]).toEqual([true, false, M.statusNoFile(CONFIG.edit.defaultFileName)]);
    });

    it.each(WAYS)("(b) should ask once at %s, and change nothing on Cancel", async (_way, go) => {
      await start(STARTS[1][1]);
      confirmSpy.mockReturnValue(false);
      const model = app.drawing.body.getModel();
      go();
      await settle();
      expect(confirmSpy.mock.calls).toEqual([[M.unsavedConfirm]]);
      expect([app.drawing.body.getModel() === model, app.elements.editor.value]).toEqual([true, TEXT]);
    });

    it.each(WAYS)("(c) should go on at %s when the user answers OK", async (_way, go, after) => {
      await start(STARTS[0][1]);
      go();
      await settle();
      expect([confirmSpy.mock.calls.length, app.elements.editor.value]).toEqual([1, after]);
      expect(beforeUnloadPrevented()).toBe(false);
    });

    it("(d) should still ask after a change was taken back, when the mark is down again", async () => {
      await start(STARTS[1][1]);
      editBlock("Hello", "Changed.");
      commitByPressingOutside();
      expect([isDirtyTitle(), status()]).toEqual([true, M.statusUnsaved(CONFIG.edit.defaultFileName)]);
      app.drawing.editing.undoLastCommit();
      await settle();
      expect([isDirtyTitle(), status(), beforeUnloadPrevented()]).toEqual([false, M.statusNoFile(CONFIG.edit.defaultFileName), true]);
    });

    it("(e) should ask nothing once a save wrote it to a file", async () => {
      await start(STARTS[1][1]);
      await app.ui.requestSaveAs();
      await settle();
      expect([status(), beforeUnloadPrevented()]).toEqual([M.statusSaved("picked.md"), false]);
      app.elements.clearBtn.click();
      await settle();
      expect([confirmSpy.mock.calls.length, app.elements.editor.value]).toEqual([0, ""]);
    });

    it("(f) should still ask after a download, which tells nobody whether the file came (INV-26)", async () => {
      await start(STARTS[1][1], fakeFileAccess({ canWrite: false }));
      await app.ui.requestSave();
      await settle();
      expect(beforeUnloadPrevented()).toBe(true);
    });

    it("(g) should ask nothing about an empty document, or about a dropped file whose handle never came", async () => {
      app = await setupApp();
      expect(app.ui.documents.isInNoFile()).toBe(false); // Why: There is no document yet.
      showPalette();
      await settle();
      expect([app.ui.documents.isInNoFile(), beforeUnloadPrevented()]).toEqual([true, false]);
      document.dispatchEvent(dropEvent(mdFile(TEXT, "a.md"), null));
      await settle();
      expect([app.drawing.body.getBody(), beforeUnloadPrevented(), confirmSpy.mock.calls.length]).toEqual([TEXT, false, 0]);
    });
  });
});

describe("AT-UI-156 the consents of a document that is still on screen when another one came (INV-43 (5), INV-02 (6))", () => {
  const PLANTUML = (word: string) => `\`\`\`plantuml\n@startuml\n${word}\n@enduml\n\`\`\`\n`;
  const heading = () => app.preview.querySelector("h1")?.textContent;

  it("(a) should ask again for the images of the new document after a consent for the old one", async () => {
    app = await setupApp();
    await dropMd(`# A\n\n${PLANTUML("a")}\n![a](https://a.example/a.png)\n`, { name: "a.md" });
    const diagram = app.preview.querySelector("img.plantuml-diagram") as HTMLImageElement;
    await dropMd("# B\n\n![b](https://b.example/b.png)\n", { name: "b.md" });
    expect(heading()).toBe("A"); // Why: The drawing of A still waits for its diagram.
    (app.preview.querySelector(".external-image-placeholder") as HTMLElement).click();
    diagram.dispatchEvent(new Event("load"));
    await settle();
    expect(heading()).toBe("B");
    expect([app.preview.querySelectorAll("img").length, app.preview.querySelectorAll(".external-image-placeholder").length]).toEqual([0, 1]);
  });

  it.each([
    ["another Markdown file", () => dropMd("# B\n", { name: "b.md" })],
    ["a code file", () => dropMd("let b;\n", { name: "b.js" })],
    ["[Clear]", async () => (app.elements.clearBtn.click(), settle())],
  ])("(b) should not ask to send the diagram of the old document when %s came while Mermaid drew", async (_next, go) => {
    app = await setupApp();
    const drawing = deferred<ReturnType<typeof drawingOf>>();
    app.mermaidLib.draw.mockImplementationOnce(() => drawing.promise);
    await dropMd(`# A\n\n\`\`\`mermaid\ngraph LR\nA-->B\n\`\`\`\n\n${PLANTUML("a")}`, { name: "a.md" });
    await go();
    drawing.resolve(drawingOf());
    await settle();
    await settle();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("(c) should not ask for the diagrams that waited for the libraries when another document came first", async () => {
    app = await setupApp();
    await dropMd("# A\n\ntext\n", { name: "a.md" });
    app.preview.insertAdjacentHTML("beforeend", '<pre><code class="language-plantuml">@startuml</code></pre>');
    app.drawing.sending.holdPlantUml({ theme: "light", mode: "consent" });
    app.drawing.sending.noteShown(-1); // Why: Another document came first, and this one is still on screen.
    app.drawing.sending.runWaitingPlantUml();
    await settle();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(app.preview.querySelectorAll(".plantuml-pending").length).toBe(1);
  });
});

describe("AT-UI replacing the document (INV-21, INV-43, INV-55)", () => {
  it("AT-UI-07 should change nothing and keep consent on Cancel for a .md drop on an unsaved document", async () => {
    app = await setupApp();
    await dropMd(DOC);
    const ta = editBlock("Hello", "Unsaved text.");
    const reset = vi.spyOn(app.drawing.images, "endConsent");
    const model = app.drawing.body.getModel();
    const editorText = app.elements.editor.value;
    confirmSpy.mockReturnValue(false);
    document.dispatchEvent(dropEvent(mdFile("# New\n", "new.md"), null));
    await settle();
    expect(confirmSpy).toHaveBeenCalledWith(M.unsavedConfirm);
    expect(app.drawing.body.getModel()).toBe(model);
    expect(app.blockEditor()).toBe(ta);
    expect(ta.value).toBe("Unsaved text.");
    expect(app.elements.editor.value).toBe(editorText);
    expect(app.drawing.viewKind.isInitialState()).toBe(false);
    expect(reset).not.toHaveBeenCalled();
  });

  it("AT-UI-08 should discard the editor without a commit on OK for a .md drop, replacing right after confirm, before the next await", async () => {
    app = await setupApp();
    await dropMd(DOC);
    editBlock("Hello", "Unsaved text.");
    const order: string[] = [];
    const commit = vi.spyOn(app.drawing.editing, "commitBlock");
    vi.spyOn(app.drawing.images, "endConsent").mockImplementation(() => order.push("resetConsent"));
    const load = vi.spyOn(app.drawing.viewKind, "loadMarkdown");
    load.mockImplementation(function (...args) {
      order.push("loadMarkdown");
      return Object.getPrototypeOf(app.drawing.viewKind).loadMarkdown.apply(app.drawing.viewKind, args);
    });
    confirmSpy.mockImplementation(() => {
      order.push("confirm");
      queueMicrotask(() => order.push("next microtask"));
      return true;
    });
    const handle = fakeFileHandle({ name: "new.md", content: ["# New\n"] });
    document.dispatchEvent(dropEvent(mdFile("# New\n", "new.md", 5000), handle));
    await settle();
    expect(order.slice(0, 4)).toEqual(["confirm", "resetConsent", "loadMarkdown", "next microtask"]);
    expect(commit).not.toHaveBeenCalled();
    expect(app.blockEditor()).toBeNull();
    expect(app.drawing.body.getBody()).toBe("# New\n");
    expect((app.ui.documents.location as DocumentLocation).fileName).toBe("new.md");
    expect((app.ui.documents.location as DocumentLocation).fileHandle).toBe(handle);
    expect((app.ui.documents.session as DocumentSession).baselineLastModified).toBe(5000);
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(false);
  });

  it("AT-UI-09 should leave no document, the code view, consent kept and a clean title on OK for a non-.md drop on an unsaved document", async () => {
    app = await setupApp();
    await dropMd(DOC);
    typeInEditor("# changed\n");
    const reset = vi.spyOn(app.drawing.images, "endConsent");
    const load = vi.spyOn(app.drawing.viewKind, "loadMarkdown");
    document.dispatchEvent(dropEvent(new File(["print(1)\n"], "a.py"), null));
    await settle();
    expect(confirmSpy).toHaveBeenCalledWith(M.unsavedConfirm);
    expect(app.sourceFileRenderer.render).toHaveBeenCalled();
    expect(app.drawing.viewKind.isCodeViewActive()).toBe(true);
    expect(app.drawing.body.getModel()).toBeNull();
    expect(app.state.markdownText).toBe("");
    expect(app.ui.documents.session).toBeNull();
    expect(app.ui.documents.location).toBeNull();
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(false);
    expect(document.title).toBe(BASE_TITLE);
    expect(load).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
  });

  it("AT-UI-10 should take the drop in the order handle (sync) -> read (the bytes once, INV-111) -> confirm -> replace", async () => {
    app = await setupApp();
    await dropMd(DOC);
    typeInEditor("# changed\n");
    const order: string[] = [];
    const file = {
      name: "n.md",
      size: 10,
      lastModified: 1,
      arrayBuffer: async () => (order.push("readBytes"), new TextEncoder().encode("# N\n").buffer),
    };
    confirmSpy.mockImplementation(() => (order.push("confirm"), true));
    vi.spyOn(app.drawing.viewKind, "loadMarkdown").mockImplementation(async () => void order.push("replace"));
    const event = dropEvent(file as unknown as File, null);
    document.dispatchEvent(event);
    expect(event.calls).toEqual(["getAsFileSystemHandle"]); // Why: The handle is asked for before the first await.

    await settle();
    expect(order).toEqual(["readBytes", "confirm", "replace"]);
  });

  it.each([
    ["over 5 MB", () => ({ name: "big.md", size: CONFIG.fileDrop.maxBytes + 1 }), CONFIG.fileDrop.messages.tooLarge],
    ["a file of no listed type", () => ({ name: "x.png", size: 10 }), CONFIG.fileDrop.messages.notAllowed],
  ])("AT-UI-11a should refuse %s before any confirm", async (_name, make, message) => {
    app = await setupApp();
    await dropMd(DOC);
    typeInEditor("# changed\n");
    const f = make();
    const file = { ...f, lastModified: 1, slice: () => ({ arrayBuffer: async () => new ArrayBuffer(0) }), text: async () => "" };
    document.dispatchEvent(dropEvent(file as unknown as File, null));
    await settle();
    expect(window.alert).toHaveBeenCalledWith(message);
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("AT-UI-11b should refuse a listed type whose text holds U+0000 before any confirm (INV-18, AQ11)", async () => {
    app = await setupApp();
    await dropMd(DOC);
    typeInEditor("# changed\n");
    document.dispatchEvent(dropEvent(new File([new Uint8Array([65, 0, 66])], "data.txt"), null));
    await settle();
    expect(window.alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("AT-UI-12a (a) should read first on Reload, and change nothing and ask nothing on a read failure", async () => {
    app = await setupApp();
    const handle = fakeFileHandle({ name: "doc.md", content: [DOC], getFileError: domError("NotReadableError") });
    await dropMd(DOC, { handle: handle as unknown as FakeFileHandle });
    typeInEditor("# changed\n");
    const model = app.drawing.body.getModel();
    await app.ui.reloadDocument();
    expect(showToast).toHaveBeenCalledWith(M.reloadFailed, CONFIG.codeView.toastDurationMs);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(app.drawing.body.getModel()).toBe(model);
  });

  it("AT-UI-12b (a) should change nothing and show reloadCanceled when the document changed while reading", async () => {
    app = await setupApp();
    const gate = deferred();
    const handle = {
      kind: "file",
      name: "doc.md",
      getFile: async () => {
        await gate.promise;
        return new File(["# Disk\n"], "doc.md", { lastModified: 9 });
      },
    };
    await dropMd(DOC, { handle: handle as unknown as FakeFileHandle });
    const reloading = app.ui.reloadDocument();
    await dropMd("# Other\n", { name: "other.md" });
    const model = app.drawing.body.getModel();
    gate.resolve();
    await reloading;
    expect(showToast).toHaveBeenCalledWith(M.reloadCanceled, CONFIG.codeView.toastDurationMs);
    expect(app.drawing.body.getModel()).toBe(model);
    expect(app.drawing.body.getBody()).toBe("# Other\n");
  });

  it("AT-UI-12c (c)(d) should keep everything on Cancel when unsaved, and on OK replace with the file (BOM and line endings read again) with the same save target and consent kept", async () => {
    app = await setupApp();
    const handle = fakeFileHandle({ name: "doc.md", content: [DOC] });
    await dropMd(DOC, { handle: handle as unknown as FakeFileHandle });
    const location = app.ui.documents.location;
    const oldId = (app.ui.documents.session as DocumentSession).documentId;
    typeInEditor("# changed\n");
    handle.state.content = [BOM + toCrlf("# Disk\n\nNew.\n")];
    handle.state.lastModified = 7000;
    const reset = vi.spyOn(app.drawing.images, "endConsent");

    confirmSpy.mockReturnValueOnce(false);
    await app.ui.reloadDocument();
    expect(app.elements.editor.value).toBe("# changed\n");
    expect((app.ui.documents.session as DocumentSession).documentId).toBe(oldId);

    await app.ui.reloadDocument();
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(app.drawing.body.getBody()).toBe("# Disk\n\nNew.\n");
    expect(app.elements.editor.value).toBe("# Disk\n\nNew.\n");
    expect((app.ui.documents.session as DocumentSession).documentId).not.toBe(oldId);
    expect((app.ui.documents.session as DocumentSession).hasBom).toBe(true);
    expect((app.ui.documents.session as DocumentSession).lineEnding).toBe("\r\n");
    expect((app.ui.documents.session as DocumentSession).baselineLastModified).toBe(7000);
    expect(app.ui.documents.location).toBe(location);
    expect(reset).not.toHaveBeenCalled();
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(false);
  });

  it("AT-UI-13 should show the old toast and change nothing on Reload of a pasted document (no save target)", async () => {
    app = await setupApp();
    await app.ui.opening.openPastedDocument("# Pasted\n", "light");
    const model = app.drawing.body.getModel();
    await app.ui.reloadDocument();
    expect(showToast).toHaveBeenCalledWith(CONFIG.codeView.reloadNoFileMsg, CONFIG.codeView.toastDurationMs);
    expect(app.drawing.body.getModel()).toBe(model);
  });

  it("AT-UI-14 should keep all on Cancel of Clear, and on OK discard the editor, drop session and target, show the initial state, hide the palette, revoke consent and use the OS color scheme again (INV-13, INV-12)", async () => {
    app = await setupApp();
    await dropMd(DOC);
    const ta = editBlock("Hello", "Unsaved.");
    ta.blur(); // Why: The editor keeps the keys while it has the focus (INV-14).
    vi.mocked(applyTheme).mockClear();
    confirmSpy.mockReturnValueOnce(false);
    keydown(document.body, "c");
    expect(app.blockEditor()).toBe(ta);
    expect(app.drawing.viewKind.isInitialState()).toBe(false);
    expect(applyTheme).not.toHaveBeenCalled();

    const commit = vi.spyOn(app.drawing.editing, "commitBlock");
    const reset = vi.spyOn(app.drawing.images, "endConsent");
    app.elements.clearBtn.click();
    expect(commit).not.toHaveBeenCalled();
    expect(app.blockEditor()).toBeNull();
    expect(app.drawing.viewKind.isInitialState()).toBe(true);
    expect(app.drawing.body.getModel()).toBeNull();
    expect(app.ui.documents.session).toBeNull();
    expect(app.ui.documents.location).toBeNull();
    expect(app.ui.palette.isShown()).toBe(false);
    expect(reset).toHaveBeenCalled();
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(false);
    expect(document.title).toBe(BASE_TITLE);
    expect(vi.mocked(applyTheme).mock.calls).toEqual([["light"]]);
  });

  it("AT-UI-120 INV-08 (1), 11-m: should open the first file still dark when d is pressed while a .md file is read and a drop is then refused, and the next drop in the system theme", async () => {
    app = await setupApp();
    let release = () => {};
    const slow = mdFile("# Slow\n", "slow.md");
    slow.arrayBuffer = () => new Promise((resolve) => (release = () => resolve(new TextEncoder().encode("# Slow\n").buffer)));
    document.dispatchEvent(dropEvent(slow, fakeFileHandle({ name: "slow.md", content: ["# Slow\n"] })));
    keydown(document.body, "d");
    await dropMd("MZ", { name: "tool.exe" });
    expect(window.alert).toHaveBeenCalledTimes(1);
    release();
    await settle();
    expect(app.drawing.body.getBody()).toBe("# Slow\n");
    expect(app.state.currentThemeState).toBe("dark");
    await dropMd("# Next\n");
    expect(app.state.currentThemeState).toBe("light");
  });

  it.each(["clear", "drop", "reload"])("AT-UI-15 should ask no confirm when not unsaved for %s", async (what) => {
    app = await setupApp();
    await dropMd(DOC);
    if (what === "clear") app.ui.opening.clearDocument();
    if (what === "drop") await dropMd("# B\n", { name: "b.md" });
    if (what === "reload") await app.ui.reloadDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it("should normalize line endings before the wrapper split on a CRLF .md drop, with no \\r in the body", async () => {
    app = await setupApp();
    await dropMd(toCrlf("```markdown\n# A\nB\n```\n"));
    expect(app.drawing.body.getBody()).toBe("# A\nB");
    expect(app.elements.editor.value).not.toContain("\r");
    expect(app.drawing.body.getBody()).not.toContain("\r");
    expect((app.ui.documents.session as DocumentSession).lineEnding).toBe("\r\n");
  });

  it("should be clean right after loading duplicate reference definitions and keep both after an edit (INV-41)", async () => {
    app = await setupApp();
    const md = "[a]: https://example.com/x\n\n[a]: https://example.com/y\n\nSee [a].\n";
    await dropMd(md);
    expect(app.drawing.body.getBody()).toBe(md);
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(false);
    expect(document.title).toBe(BASE_TITLE);
    editBlock("See", "See [a]. More.");
    commitByPressingOutside();
    expect(app.elements.editor.value).toBe("[a]: https://example.com/x\n\n[a]: https://example.com/y\n\nSee [a]. More.\n");
  });

  it("should keep whole and clean a body the blocks cannot reproduce and say so in a toast (INV-41)", async () => {
    app = await setupApp();
    vi.spyOn(app.markdownRenderer, "lex").mockImplementation(() => Object.assign([{ type: "paragraph", raw: "zzz" }], { links: {} }));
    await dropMd("# A\n\nB\n");
    expect(app.drawing.body.getBody()).toBe("# A\n\nB\n");
    expect((app.drawing.body.getModel() as MarkdownBlockModel).getBlocks()).toHaveLength(1);
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(false);
    expect(showToast).toHaveBeenCalledWith(M.blockSplitFailed, CONFIG.codeView.toastDurationMs);
  });

  it("AT-UI-112 (INV-121 (2)) should show one toast and hold the change in the top box and the unsaved mark for a change that cannot be drawn, even with every block drawn again", async () => {
    app = await setupApp();
    await dropMd("First.\n\nSecond.\n");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(showToast).mockClear();
    vi.spyOn(app.markdownRenderer, "_placeInOrder").mockImplementation(() => {
      throw new Error("insertion refused");
    });
    editBlock("Second", "Second, edited.");
    commitByPressingOutside();
    await vi.waitFor(() => expect(showToast).toHaveBeenCalled());
    expect(vi.mocked(showToast).mock.calls).toEqual([[M.drawFailed, CONFIG.codeView.toastDurationMs]]);
    expect(app.elements.editor.value).toBe("First.\n\nSecond, edited.\n");
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(true);
    consoleError.mockRestore();
  });

  it("should show the read error again, keep the body and reject nothing on a parse exception", async () => {
    app = await setupApp();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(app.markdownRenderer, "lex").mockImplementation(() => {
      throw new Error("boom");
    });
    vi.spyOn(app.markdownRenderer.parser, "blockHtml").mockImplementation(() => {
      throw new Error("boom");
    });
    await dropMd("# A\n");
    expect(app.preview.textContent).toContain("Reading this Markdown failed: boom");
    expect(app.drawing.body.getBody()).toBe("# A\n");
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(false);
    expect(error).toHaveBeenCalled();
  });

  it("AT-UI-162 (INV-55, CON-03) should log the name of the refusal of the view when showing the document without the guard throws too", async () => {
    app = await setupApp();
    // Why: The second throw goes on to the caller of the drop, which catches nothing, so this test takes it itself.
    const strays: unknown[] = [];
    const listeners = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    process.on("unhandledRejection", (error) => void strays.push(error));
    onTestFinished(() => {
      process.removeAllListeners("unhandledRejection");
      for (const listener of listeners) process.on("unhandledRejection", listener);
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(app.drawing.viewKind, "loadMarkdown").mockImplementation(async () => {
      throw new TypeError("view refused");
    });
    vi.spyOn(app.drawing.viewKind, "showUndrawnMarkdown").mockImplementation(() => {
      throw new RangeError("redraw refused");
    });
    await dropMd("# A\n");
    await vi.waitFor(() => expect(strays).toHaveLength(1));
    const logged = consoleError.mock.calls.filter(([text]) => String(text).startsWith("the showing of a new document failed"));
    expect(logged.map(([, name]) => name)).toContain("TypeError");
    consoleError.mockRestore();
  });

  it("AT-UI-163 (INV-55 (4-b), INV-101 (3)) should go on as after any opening when the view refused the document and it was shown without the guard", async () => {
    app = await setupApp();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(app.drawing.viewKind, "loadMarkdown").mockRejectedValueOnce(new TypeError("view refused"));
    await dropMd("# A\n\nzero\u200Bwidth\n");
    await vi.waitFor(() => expect(showToast).toHaveBeenCalledWith(CONFIG.messages.hiddenChars.found(1), expect.anything()));
    expect(app.preview.querySelector("h1")?.textContent).toBe("A");
    consoleError.mockRestore();
  });

  it("AT-UI-33 should keep BOM and CRLF in the session and the LF body in #editor for a BOM + CRLF .md", async () => {
    app = await setupApp();
    await dropMd(BOM + toCrlf("# A\n\nB\n"));
    expect((app.ui.documents.session as DocumentSession).hasBom).toBe(true);
    expect((app.ui.documents.session as DocumentSession).lineEnding).toBe("\r\n");
    expect(app.elements.editor.value).toBe("# A\n\nB\n");
  });
});

describe("AT-UI rendering from #editor and pasting (INV-45, 5.14.1, T33)", () => {
  it("AT-UI-16 should commit the open editor first on [Dark] in the markdown view, with no confirm and the same session, dropping the mark in the handler", async () => {
    app = await setupApp();
    await dropMd(DOC);
    const session = app.ui.documents.session;
    editBlock("Hello", "Committed by render.");
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    const rendering = app.ui.renderWithTheme("dark");
    expect(app.ui.topEditor.isChangedSinceRender()).toBe(false);
    expect(app.drawing.body.getBody()).toContain("Committed by render.");
    await rendering;
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(app.ui.documents.session).toBe(session);
    expect(app.state.currentThemeState).toBe("dark");
  });

  it("AT-UI-17 should render from #editor and toast instead of opening on a block tap with unrendered #editor changes", async () => {
    app = await setupApp();
    await dropMd(DOC);
    showPalette();
    typeInEditor("# Title\n\nHello world.\n\nSecond para.\n\nTyped.\n");
    tap(app.block(isPara("Hello")).el.firstElementChild as HTMLElement);
    expect(app.blockEditor()).toBeNull();
    expect(showToast).toHaveBeenCalledWith(M.editorRenderedFirst, CONFIG.codeView.toastDurationMs);
    expect(app.drawing.body.getBody()).toContain("Typed.");
    expect(app.elements.editor.value).toContain("Typed.");
  });

  it("AT-UI-18 should have the new body in #editor when the commit handler returns, and keep text typed before the render", async () => {
    app = await setupApp();
    await dropMd(DOC);
    editBlock("Hello", "New hello.");
    pointer(document.body, "pointerdown");
    expect(app.elements.editor.value).toBe("# Title\n\nNew hello.\n\nSecond para.\n");
    app.elements.editor.value += "Typed";
    await settle();
    expect(app.elements.editor.value.endsWith("Typed")).toBe(true);
  });

  it("AT-UI-30 should normalize and then split an initial CRLF paste with a wrapper into a pasted session", async () => {
    app = await setupApp();
    const e = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: object };
    e.clipboardData = { getData: () => "```markdown  \r\n# A\r\n```" };
    document.dispatchEvent(e);
    await settle();
    expect(e.defaultPrevented).toBe(true);
    expect((app.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("A");
    expect(app.elements.editor.value).toBe("# A");
    expect((app.ui.documents.session as DocumentSession).hasBom).toBe(false);
    expect(app.ui.documents.location).toBeNull();
  });

  it("AT-UI-31 should not render on a paste in the markdown view", async () => {
    app = await setupApp();
    await dropMd(DOC);
    const load = vi.spyOn(app.drawing.viewKind, "loadMarkdown");
    const e = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: object };
    e.clipboardData = { getData: () => "# X" };
    document.dispatchEvent(e);
    await settle();
    expect(e.defaultPrevented).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it("AT-UI-32 should normalize -> split -> start a new pasted session with no save target (untitled.md) on the initial [Light]", async () => {
    app = await setupApp();
    app.elements.editor.value = "```markdown\r\n# R\r\n```";
    app.elements.renderLightBtn.click();
    await settle();
    expect(app.drawing.body.getBody()).toBe("# R");
    expect(app.ui.documents.location).toBeNull();
    keydown(document.body, "e");
    expect((app.paletteRoot().querySelector("#paletteStatus") as Element).textContent).toBe(M.statusNoFile(CONFIG.edit.defaultFileName));
  });

  it("AT-UI-138 (INV-50) should say that a new document is not saved until a file holds it", async () => {
    app = await setupApp({ fileAccess: fakeFileAccess() });
    keydown(document.body, "e");
    await settle();
    const status = () => (app.paletteRoot().querySelector("#paletteStatus") as Element).textContent;
    expect(status()).toBe(M.statusNoFile(CONFIG.edit.defaultFileName));
    app.elements.editor.value = "# Typed\n";
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(status()).toBe(M.statusUnsaved(CONFIG.edit.defaultFileName));
    await app.ui.requestSaveAs();
    await settle();
    expect(status()).toBe(M.statusSaved("picked.md"));
  });

  it("AT-UI-45 should raise the mark again for input during the render, and keep it", async () => {
    app = await setupApp();
    await dropMd(DOC);
    typeInEditor(DOC + "A\n");
    const gate = deferred<boolean>();
    vi.mocked(waitForDOMStability).mockReturnValueOnce(gate.promise);
    const rendering = app.ui.renderWithTheme("light");
    expect(app.ui.checkUnsavedText.isUnsaved()).toBe(true); // Why: The body now differs from the baseline.
    expect(app.ui.topEditor.isChangedSinceRender()).toBe(false);
    typeInEditor(app.elements.editor.value + "B\n");
    expect(app.ui.topEditor.isChangedSinceRender()).toBe(true);
    expect(isDirtyTitle()).toBe(true);
    gate.resolve(true);
    await rendering;
    expect(app.ui.topEditor.isChangedSinceRender()).toBe(true);
  });

  it("AT-UI-46a should keep its fences for a body that starts with a markdown example and ends with a code block in the markdown view, and split an initial paste of it", async () => {
    app = await setupApp();
    await dropMd(loadFixtureLf("example-then-code.md"));
    expect(app.drawing.body.getBody().startsWith("Text\n")).toBe(true);
    const edited = app.elements.editor.value.replace(/^Text\n\n/, "");
    typeInEditor(edited);
    app.elements.renderLightBtn.click();
    await settle();
    expect(app.drawing.body.getBody().startsWith("```markdown\n# ex\n```")).toBe(true);
    expect(app.drawing.body.getBody().trimEnd().endsWith("```js\nx\n```")).toBe(true);

    app.ui.opening.clearDocument();
    await app.ui.opening.openPastedDocument(edited, "light");
    expect(app.drawing.body.getBody().startsWith("```markdown")).toBe(false);
  });
});

describe("AT-UI-41 rebuilding the document (5.14.11, first 7 rows)", () => {
  // Why: The rows hold the session (new / same / none), the location, the consent reset and the undo record.
  async function withUndoRecord() {
    const handle = fakeFileHandle({ name: "doc.md", content: [DOC] });
    await dropMd(DOC, { handle: handle as unknown as FakeFileHandle });
    editBlock("Hello", "Changed.");
    commitByPressingOutside();
    expect(app.drawing.body.canUndo()).toBe(true);
    return handle;
  }

  const ROWS: [name: string, act: () => unknown, session: string, location: string, consentReset: boolean][] = [
    ["a .md drop", async () => dropMd("# B\n", { name: "b.md" }), "new", "b.md", true],
    ["Reload", async () => app.ui.reloadDocument(), "new", "same", false],
    ["markdown view render from #editor", async () => app.ui.renderWithTheme("light"), "same", "same", false],
    ["Clear", async () => app.ui.opening.clearDocument(), "none", "none", true],
    ["a non-.md drop", async () => { document.dispatchEvent(dropEvent(new File(["x"], "a.py"), null)); await settle(); }, "none", "none", false],
  ];

  it.each(ROWS)("should keep the rows of 5.14.11 for %s", async (_name, act, session, location, consentReset) => {
    app = await setupApp();
    await withUndoRecord();
    const before = { session: app.ui.documents.session, location: app.ui.documents.location };
    const reset = vi.spyOn(app.drawing.images, "endConsent");
    await act();
    await settle();
    if (session === "new") expect((app.ui.documents.session as DocumentSession).documentId).not.toBe((before.session as DocumentSession).documentId);
    if (session === "same") expect(app.ui.documents.session).toBe(before.session);
    if (session === "none") expect(app.ui.documents.session).toBeNull();
    if (location === "same") expect(app.ui.documents.location).toBe(before.location);
    else if (location === "none") expect(app.ui.documents.location).toBeNull();
    else expect((app.ui.documents.location as DocumentLocation).fileName).toBe(location);
    expect(reset.mock.calls.length > 0).toBe(consentReset);
    expect(app.drawing.body.canUndo()).toBe(false);
  });

  // Spec: INV-143 (1).
  it("should hand the folder of a launched document to its images, and none of it to the document dropped next", async () => {
    app = await setupApp();
    const reset = vi.spyOn(app.drawing.images, "endConsent");
    await app.ui.opening.openDroppedFile(new File(["# A\n"], "a.md"), null, "C:\\doc\\a.md");
    await app.ui.opening.openDroppedFile(new File(["# B\n"], "b.md"), null);
    await settle();
    expect(reset.mock.calls).toEqual([["C:\\doc\\a.md"], [null]]);
  });

  it.each([
    ["an initial paste / #editor render", async () => app.ui.opening.openPastedDocument("# P\n", "light")],
    ["an empty document", async () => app.ui.opening.openEmptyDocument()],
  ])("should start a new session with no target, keep consent and leave no undo record for %s", async (_name, act) => {
    app = await setupApp();
    const reset = vi.spyOn(app.drawing.images, "endConsent");
    await act();
    await settle();
    expect((app.ui.documents.session as DocumentSession).documentId).toBeGreaterThan(0);
    expect(app.ui.documents.location).toBeNull();
    expect(reset).not.toHaveBeenCalled();
    expect(app.drawing.body.canUndo()).toBe(false);
  });
});

describe("AT-UI-47 rebuilding the document lowers the #editor mark", () => {
  it.each([
    ["a .md drop", async () => dropMd("# B\n\nPara b.\n", { name: "b.md" }), true],
    ["Reload", async () => app.ui.reloadDocument(), true],
    ["Clear", async () => app.ui.opening.clearDocument(), false],
    ["a non-.md drop", async () => { document.dispatchEvent(dropEvent(new File(["x"], "a.py"), null)); await settle(); }, false],
  ])("should be clean afterwards for %s (OK)", async (_name, act, opensBlock) => {
    app = await setupApp();
    await dropMd(DOC, { handle: fakeFileHandle({ name: "doc.md", content: [DOC] }) });
    typeInEditor(DOC + "typed\n");
    await act();
    await settle();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(app.ui.topEditor.isChangedSinceRender()).toBe(false);
    expect(isDirtyTitle()).toBe(false);
    expect(beforeUnloadPrevented()).toBe(false);
    if (opensBlock) {
      showPalette();
      const first = (app.drawing.body.getModel() as MarkdownBlockModel).getBlocks().find((b) => b.type === "paragraph") as Readonly<MarkdownBlock>;
      tap((app.markdownRenderer.getBlockElement(first.id) as HTMLElement).firstElementChild as HTMLElement);
      expect(app.blockEditor()).not.toBeNull();
      expect(showToast).not.toHaveBeenCalledWith(M.editorRenderedFirst, CONFIG.codeView.toastDurationMs);
    }
  });

  it.each([
    ["an initial paste", async () => app.ui.opening.openPastedDocument("# P\n", "light")],
    ["an empty document", async () => app.ui.opening.openEmptyDocument()],
  ])("should put the mark down for %s (entry point)", async (_name, act) => {
    app = await setupApp();
    typeInEditor(" ");
    expect(app.ui.topEditor.isChangedSinceRender()).toBe(true);
    await act();
    expect(app.ui.topEditor.isChangedSinceRender()).toBe(false);
    expect(isDirtyTitle()).toBe(false);
  });
});
