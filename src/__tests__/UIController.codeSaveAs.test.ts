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
vi.mock("../js/earlyInput.ts", async () => ({
  ...(await vi.importActual("../js/earlyInput.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { showToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { keydown } from "./helpers/editDom.ts";
import { deferred, fakeFileAccess, fakeFileHandle, pickedFile } from "./helpers/fakeFs.ts";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess } from "./helpers/fakeFs.ts";
import { rendersBy } from "./helpers/codeViewShown.ts";
import type { CodeViewMeta } from "../js/renderingPorts.ts";

type OpenAnswer = Awaited<ReturnType<CodeFileDialog["askOpen"]>>;

const SJIS = Uint8Array.from([0x82, 0xa0, 0x0a]);
const ANSWER: OpenAnswer = { encoding: "shift_jis", lineEndingMode: "\n" };

let app: TestApp;
let access: FakeFileAccess;
let answers: ((answer: OpenAnswer) => void)[];
let closeOpen: ReturnType<typeof vi.fn<CodeFileDialog["closeOpen"]>>;

beforeEach(async () => {
  vi.mocked(showToast).mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
  access = fakeFileAccess();
  answers = [];
  closeOpen = vi.fn(() => answers.at(-1)?.(null));
  const askOpen = () => new Promise<OpenAnswer>((resolve) => answers.push(resolve));
  app = await setupApp({ fileAccess: access, codeDialog: { askOpen, closeOpen }, codeEditor: true, withSearch: true });
});

afterEach(() => {
  app.teardown();
  vi.restoreAllMocks();
});

async function drop(name: string, content: BlobPart) {
  document.dispatchEvent(dropEvent(new File([content], name, { lastModified: 1000 }), fakeFileHandle({ name, content: [content] })));
  await settle();
}

/** Summary: The function shall drop a text file whose reading ends at the returned step only. */
async function dropSlow(name: string, text: string) {
  const file = new File([text], name, { lastModified: 1000 });
  const reading = deferred<ArrayBuffer>();
  file.arrayBuffer = () => reading.promise;
  document.dispatchEvent(dropEvent(file, null));
  await settle();
  return async () => {
    reading.resolve(new TextEncoder().encode(text).buffer as ArrayBuffer);
    await settle();
  };
}

/** Summary: The function shall press Save as, choose the name, and return the step that ends the write. */
async function saveAsToWait(name: string) {
  const writing = deferred();
  const write = access.writeFile.bind(access);
  vi.spyOn(access, "writeFile").mockImplementationOnce(async (...args) => {
    await writing.promise;
    return write(...args);
  });
  vi.spyOn(access, "startSavePicker").mockImplementationOnce(async () => pickedFile(fakeFileHandle({ name })));
  keydown(document.body, "S", { ctrlKey: true, shiftKey: true });
  await settle();
  return async () => {
    writing.resolve();
    await settle();
  };
}

async function saveAs(name: string) {
  const endWrite = await saveAsToWait(name);
  await endWrite();
}

function type(text: string) {
  const input = app.preview.querySelector("textarea.code-edit-input") as HTMLTextAreaElement;
  input.value += text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Summary: The function shall return the name and the text of the document that is there, with the view it is in. */
function shown() {
  if (app.codeEdit.currentCodeDocument.document !== null) return ["code", app.codeEdit.currentCodeDocument.fileName(), app.codeEdit.currentCodeDocument.currentText()];
  if (app.documents.hasSession()) return ["markdown", app.documents.fileName(), app.drawing.body.getBody()];
  return ["none"];
}

const messages = () => vi.mocked(showToast).mock.calls.map(([message]) => message);
const alerts = () => vi.mocked(window.alert).mock.calls.map(([message]) => message);
const infoName = () => (app.elements.fileInfo.textContent as string).split("  |")[0];

describe("AT-UI-153 a code file saved as .md opens again in the turn of its document (INV-90 (8), INV-21 (16-l))", () => {
  beforeEach(async () => {
    await drop("a.txt", "# Hello\n");
    closeOpen.mockClear();
  });

  it("AT-UI-153a should keep the question of a file dropped during the write, and open that file at the answer", async () => {
    const endWrite = await saveAsToWait("b.md");
    await drop("later.txt", SJIS);
    await endWrite();
    expect([closeOpen.mock.calls.length, ...shown()]).toEqual([0, "code", "b.md", "# Hello\n"]);
    answers[0](ANSWER);
    await settle();
    expect(shown()).toEqual(["code", "later.txt", "\u3042\n"]);
  });

  it("AT-UI-153b should open the saved file as Markdown when the user cancels that question", async () => {
    const endWrite = await saveAsToWait("b.md");
    await drop("later.txt", SJIS);
    await endWrite();
    answers[0](null);
    await settle();
    expect(shown()).toEqual(["markdown", "b.md", "# Hello\n"]);
  });

  it.each([["before the save", true], ["during the write", false]])("AT-UI-153c should open the saved file as Markdown, and then a file that was dropped %s and took long to read", async (_name, isBefore) => {
    const early = isBefore ? await dropSlow("slow.txt", "slow\n") : null;
    const endWrite = await saveAsToWait("b.md");
    const finish = early ?? (await dropSlow("slow.txt", "slow\n"));
    await endWrite();
    expect(shown()).toEqual(["markdown", "b.md", "# Hello\n"]);
    await finish();
    expect(shown()).toEqual(["code", "slow.txt", "slow\n"]);
    expect(messages()).toEqual([CONFIG.messages.edit.saved("b.md")]);
  });

  it("AT-UI-153d should not open the saved file again when the document was saved under another name while the question waited", async () => {
    const endWrite = await saveAsToWait("b.md");
    await drop("later.txt", SJIS);
    await endWrite();
    await saveAs("c.txt");
    answers[0](null);
    await settle();
    expect(shown()).toEqual(["code", "c.txt", "# Hello\n"]);
  });

  it("AT-UI-153e (INV-90 (8-b)) should show the new name in the code view when the user cancels the opening, because text typed during the write would go", async () => {
    keydown(document.body, "e");
    const endWrite = await saveAsToWait("b.md");
    type("typed\n");
    vi.mocked(window.confirm).mockReturnValue(false);
    await endWrite();
    expect([...shown(), infoName(), app.ui.checkUnsavedText.isUnsaved()]).toEqual(["code", "b.md", "# Hello\ntyped\n", "b.md", true]);
    expect(document.querySelector(".edit-palette-status")?.textContent).toContain("b.md");
  });

  it("AT-UI-153f (INV-90 (8-b)) should show the new name in the code view when the saved file is refused", async () => {
    keydown(document.body, "e");
    type("\0\n");
    await saveAs("b.md");
    expect([shown()[1], infoName(), app.ui.checkUnsavedText.isUnsaved(), alerts().length]).toEqual(["b.md", "b.md", false, 1]);
  });

  it("AT-UI-153g (INV-81 (3-l)) should keep the Markdown view when the code view of the same file gives its answer only then", async () => {
    const drawing = deferred<CodeViewMeta>();
    app.sourceFileRenderer.render.mockImplementationOnce(rendersBy(() => drawing.promise));
    await drop("a.js", "let a = 1;\n");
    await saveAs("b.md");
    drawing.resolve({ fileName: "a.js", fileSize: 11, lineCount: 2, language: "javascript", updatedAtStr: "" });
    await settle();
    expect([...shown(), document.body.classList.contains("view-markdown")]).toEqual(["markdown", "b.md", "let a = 1;\n", true]);
  });
});

describe("AT-UI-154 a code document that the user worked on stays when its first drawing fails (INV-21 (16-m))", () => {
  const OPENED = "let a = 1;\n";
  const TYPED = "let a = 1;\ntyped\n";
  let failDrawing: () => Promise<void>;

  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const drawing = deferred<never>();
    app.sourceFileRenderer.render.mockImplementationOnce(rendersBy(() => drawing.promise));
    await drop("a.js", OPENED);
    failDrawing = async () => {
      drawing.reject(new Error("mistake in the program"));
      await settle();
    };
  });

  const drawnText = () => [...app.preview.querySelectorAll(".code-line")].map((line) => line.textContent).join("\n");

  it("AT-UI-154a should keep the open editor with the typed text, in the code view", async () => {
    keydown(document.body, "e");
    type("typed\n");
    await failDrawing();
    expect([...shown(), app.codeEdit.editCodeText.isEditing(), document.body.classList.contains("view-code"), alerts()]).toEqual(["code", "a.js", TYPED, true, true, []]);
    expect(infoName()).not.toBe("");
  });

  it("AT-UI-154b should show the typed text when the editor is closed already", async () => {
    keydown(document.body, "e");
    type("typed\n");
    app.elements.editBtn.click();
    await failDrawing();
    expect([...shown(), drawnText(), document.body.classList.contains("view-code"), alerts()]).toEqual(["code", "a.js", TYPED, TYPED, true, []]);
  });

  it("AT-UI-154c (INV-54) should keep the document of a save that goes on, so that the word of the failed save is true", async () => {
    keydown(document.body, "e");
    type("typed\n");
    const writing = deferred<Awaited<ReturnType<FakeFileAccess["writeFile"]>>>();
    vi.spyOn(access, "writeFile").mockImplementationOnce(() => writing.promise);
    keydown(document.body, "s", { ctrlKey: true });
    app.elements.editBtn.click();
    await failDrawing();
    writing.resolve({ failure: "failed" });
    await settle();
    expect([...shown(), app.codeEdit.editCodeText.isUnsaved(), messages()]).toEqual(["code", "a.js", TYPED, true, [CONFIG.messages.edit.saveFailed]]);
  });

  it("AT-UI-154d should tell the user, and keep the text, when it cannot be drawn the second time either", async () => {
    keydown(document.body, "e");
    type("typed\n");
    app.elements.editBtn.click();
    await settle();
    app.sourceFileRenderer.showText.mockImplementationOnce(() => {
      throw new Error("mistake in the program");
    });
    await failDrawing();
    expect([...shown(), messages()]).toEqual(["code", "a.js", TYPED, ["Displaying the document failed. Your text is safe."]]);
  });

  it("AT-UI-154e should leave the Markdown view alone when the file was saved as .md and opened again before the drawing failed", async () => {
    await saveAs("b.md");
    await failDrawing();
    expect([...shown(), document.body.classList.contains("view-markdown"), alerts()]).toEqual(["markdown", "b.md", OPENED, true, []]);
  });

  it("AT-UI-154g should keep a document that the user only saves, while its file is written", async () => {
    const writing = deferred<Awaited<ReturnType<FakeFileAccess["writeFile"]>>>();
    vi.spyOn(access, "writeFile").mockImplementationOnce(() => writing.promise);
    keydown(document.body, "s", { ctrlKey: true });
    await settle();
    expect(app.documents.isSaving()).toBe(true);
    await failDrawing();
    writing.resolve({ lastModified: 2000 });
    await settle();
    expect([...shown(), drawnText(), alerts(), messages()]).toEqual(["code", "a.js", OPENED, OPENED, [], [CONFIG.messages.edit.saved("a.js")]]);
  });

  it("AT-UI-154h should keep an editor that was opened, before anything is typed", async () => {
    keydown(document.body, "e");
    await failDrawing();
    expect([...shown(), app.codeEdit.editCodeText.isEditing(), alerts()]).toEqual(["code", "a.js", OPENED, true, []]);
  });

  it("AT-UI-154f should tell the user and show the initial state when nothing was typed or saved", async () => {
    await failDrawing();
    expect([shown(), alerts()]).toEqual([["none"], [CONFIG.fileDrop.messages.readError]]);
  });
});
