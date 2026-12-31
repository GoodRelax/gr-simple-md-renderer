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
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import { keydown } from "./helpers/editDom.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess, FakeFileHandle } from "./helpers/fakeFs.ts";
import { reloadsBy } from "./helpers/codeViewShown.ts";
import type { Mocked } from "vitest";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";

// Spec: INV-101 (3)(6), 5.21.3.

const ZWSP = "\u200b";
const RLO = "\u202e";
const tags = (ascii: string) => String.fromCodePoint(...[...ascii].map((c) => 0xe0000 + c.charCodeAt(0)));
const HIDDEN_MD = `# Title\n\nA${ZWSP}B and ${tags("hi")}.\n\nx${RLO}y\n`; // Why: The text has 3 places.
const found = (n: number) => CONFIG.messages.hiddenChars.found(n);
const toasts = () => vi.mocked(showToast).mock.calls.map((c: unknown[]) => c[0]);

let app: TestApp;
let access: FakeFileAccess;
let dialog: Mocked<Pick<CodeFileDialog, "askOpen" | "askSaveEncoding">>;

beforeEach(() => {
  vi.mocked(showToast).mockClear();
  dialog = { askOpen: vi.fn(async () => null), askSaveEncoding: vi.fn(async () => null) };
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function start() {
  access = fakeFileAccess();
  app = await setupApp({ fileAccess: access, codeDialog: dialog, codeEditor: true });
  return app;
}

async function drop(content: string, name: string, handle: FakeFileHandle | null = null) {
  document.dispatchEvent(dropEvent(new File([content], name, { lastModified: 1000 }), handle));
  await settle();
}

function paste(text: string) {
  const e = new Event("paste", { bubbles: true, cancelable: true }) as Event & { clipboardData: object };
  e.clipboardData = { getData: () => text };
  document.dispatchEvent(e);
}

describe("AT-HID-08 INV-101 (3): the toast at open, once; not on an edit or [Light] / [Dark]", () => {
  it("should show one toast with the number of places for a dropped .md, after the preview is drawn, and none for an edit", async () => {
    await start();
    let shownWhenToasted = null;
    vi.mocked(showToast).mockImplementation(() => {
      shownWhenToasted = app.preview.querySelectorAll("span.grsmd-hidden-mark").length;
    });
    const handle = fakeFileHandle({ name: "doc.md", content: [HIDDEN_MD], calls: access.calls });
    await drop(HIDDEN_MD, "doc.md", handle);
    expect(toasts()).toEqual([found(3)]);
    expect(shownWhenToasted).toBe(3); // Why: The document is drawn first.
    vi.mocked(showToast).mockClear();
    vi.mocked(showToast).mockImplementation(() => {});
    const id = app.block((b) => b.raw.startsWith("x")).block.id;
    await app.drawing.editing.commitBlock(id, `x${RLO}y${ZWSP}z`);
    await settle();
    expect(toasts()).toEqual([]);
  });

  it("should show no toast for a document with no hidden character, or with only emoji and a flag", async () => {
    await start();
    await drop("# Plain\n\nText.\n", "plain.md");
    const england = `\u{1F3F4}${tags("gbeng")}\u{E007F}`;
    await drop(`Family \u{1F468}\u200d\u{1F469}\u200d\u{1F467} and ${england}.\n`, "emoji.md");
    expect(toasts()).toEqual([]);
    await drop(`Family \u{1F468}\u200d\u200d\u{1F469}.\n`, "two-zwj.md"); // Why: A second joiner in a row is not an emoji's.
    expect(toasts()).toEqual([found(1)]);
  });

  it("should show one toast for a code file after the code view shows", async () => {
    await start();
    let viewWhenToasted = null;
    vi.mocked(showToast).mockImplementation(() => {
      viewWhenToasted = app.drawing.viewKind.isCodeViewActive() && app.preview.querySelector("#codeViewBody") !== null;
    });
    await drop(`const a = 1;${ZWSP}\n// x${RLO}y\n`, "a.js");
    expect(toasts()).toEqual([found(2)]);
    expect(viewWhenToasted).toBe(true);
  });

  it.each(["light", "dark"] as const)("should show the toast for a paste that starts a document, and not at a render of text typed into #editor in the %s theme", async (theme) => {
    await start();
    paste(HIDDEN_MD);
    await settle();
    expect(toasts()).toEqual([found(3)]);
    app.ui.opening.clearDocument();
    vi.mocked(showToast).mockClear();
    app.elements.editor.value = HIDDEN_MD;
    await app.ui.renderWithTheme(theme);
    await settle();
    expect(app.preview.querySelectorAll("span.grsmd-hidden-mark")).toHaveLength(3);
    expect(toasts()).toEqual([]);
  });

  it("should show the toast for a paste and a drop of the early input (INV-81 (4))", async () => {
    await start();
    await app.ui.receiveEarlyInput({ kind: "paste", text: HIDDEN_MD });
    await settle();
    expect(toasts()).toEqual([found(3)]);
    vi.mocked(showToast).mockClear();
    await app.ui.receiveEarlyInput({ kind: "drop", file: new File([`a${ZWSP}b\n`], "b.txt"), handlePromise: null });
    await settle();
    expect(toasts()).toEqual([found(1)]);
  });

  it("AT-HID-08 (INV-101 (3)) should show no toast for the first document when another one is opened while the first is drawn", async () => {
    await start();
    const loadMarkdown = app.drawing.viewKind.loadMarkdown.bind(app.drawing.viewKind);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    // Why: The first drawing ends only when it is released.
    vi.spyOn(app.drawing.viewKind, "loadMarkdown").mockImplementationOnce((...args) => loadMarkdown(...args).then((r) => held.then(() => r)));
    document.dispatchEvent(dropEvent(new File([HIDDEN_MD], "hidden.md", { lastModified: 1000 })));
    await settle();
    expect(app.drawing.viewKind.loadMarkdown).toHaveBeenCalledTimes(1);
    await drop("# Plain\n", "plain.md");
    release();
    await settle();
    expect((app.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("Plain");
    expect(toasts()).not.toContain(found(3));
  });

  it("should not count U+FEFF at the start of a pasted text, and count one further on", async () => {
    await start();
    paste(`\ufeff# T\n\nplain\n`);
    await settle();
    expect(app.drawing.body.getBody().charCodeAt(0)).toBe(0xfeff);
    expect(toasts()).toEqual([]);
    app.ui.opening.clearDocument();
    paste(`\ufeff# T\n\npl\ufeffain\n`);
    await settle();
    expect(toasts()).toEqual([found(1)]);
  });
});

describe("AT-HID-10 INV-101 (6): the open dialog and the unsaved question come first; a Cancel gives no toast", () => {
  const MIXED = `a${ZWSP}\r\nb\nc\n`; // Why: The mixed line endings make the open dialog ask.

  it("should take the answer of the dialog before the toast, which comes after the code view shows", async () => {
    await start();
    const order: string[] = [];
    dialog.askOpen.mockImplementation(async () => {
      order.push(`dialog, toasts so far: ${vi.mocked(showToast).mock.calls.length}`);
      return { encoding: "utf-8", lineEndingMode: "\n" };
    });
    vi.mocked(showToast).mockImplementation((message: string) => order.push(`${message} code view shown: ${app.preview.querySelector("#codeViewBody") !== null}`));
    await drop(MIXED, "mixed.txt");
    expect(order).toEqual(["dialog, toasts so far: 0", `${found(1)} code view shown: true`]);
  });

  it("should show no toast and change nothing at Cancel in the open dialog", async () => {
    await start();
    await drop("# Kept\n", "kept.md");
    await drop(MIXED, "mixed.txt"); // Why: The answer of askOpen is null, which is Cancel.
    expect(dialog.askOpen).toHaveBeenCalledTimes(1);
    expect(toasts()).toEqual([]);
    expect((app.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("Kept");
    dialog.askOpen.mockResolvedValue({ encoding: "utf-8", lineEndingMode: "\n" });
    await drop(MIXED, "mixed.txt");
    expect(toasts()).toEqual([found(1)]);
  });

  it("should show no toast and keep the document at Cancel of the unsaved question (INV-21)", async () => {
    await start();
    await drop("# Kept\n\nText.\n", "kept.md");
    keydown(document.body, "e"); // Why: The palette starts edit mode.
    const id = app.block((b) => b.raw.startsWith("Text")).block.id;
    await app.drawing.editing.commitBlock(id, "Changed.");
    await settle();
    vi.mocked(window.confirm).mockReturnValue(false);
    await drop(HIDDEN_MD, "hidden.md");
    expect(window.confirm).toHaveBeenCalled();
    expect(toasts()).toEqual([]);
    expect((app.preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("Kept");
    vi.mocked(window.confirm).mockReturnValue(true);
    await drop(HIDDEN_MD, "hidden.md");
    expect(toasts()).toEqual([found(3)]);
  });
});

describe("AT-HID-14 INV-101 (3), INV-21 Reload: Reload tells the hidden characters as an opening does; a refused Reload does not", () => {
  it("should show one toast in the Markdown view after the preview is drawn again, with the number in the file read now", async () => {
    await start();
    const handle = fakeFileHandle({ name: "doc.md", content: [HIDDEN_MD], calls: access.calls });
    await drop(HIDDEN_MD, "doc.md", handle);
    vi.mocked(showToast).mockClear();
    let shownWhenToasted = null;
    vi.mocked(showToast).mockImplementation(() => {
      shownWhenToasted = app.preview.querySelectorAll("span.grsmd-hidden-mark").length;
    });
    handle.state.content = [`${HIDDEN_MD}\nmore${ZWSP}\n`];
    await app.ui.reloadDocument();
    await settle();
    expect(toasts()).toEqual([found(4)]);
    expect(shownWhenToasted).toBe(4); // Why: The document is drawn first.
    vi.mocked(showToast).mockClear();
    handle.state.content = ["# Plain\n"];
    await app.ui.reloadDocument();
    await settle();
    expect(toasts()).toEqual([]);
  });

  it("should show one toast in the code view after it shows the file read now", async () => {
    await start();
    const handle = fakeFileHandle({ name: "a.js", content: ["let a = 1;\n"], calls: access.calls });
    await drop("let a = 1;\n", "a.js", handle);
    app.sourceFileRenderer.reload.mockImplementation(reloadsBy(async (_handle, _isCurrent, readText) => {
      await readText(await handle.getFile());
      return { fileName: "a.js", fileSize: 1, lineCount: 2, language: "javascript", updatedAtStr: "y" };
    }));
    vi.mocked(showToast).mockClear();
    const order: string[] = [];
    const setViewMode = app.ui.chrome.setViewMode.bind(app.ui.chrome);
    vi.spyOn(app.ui.chrome, "setViewMode").mockImplementation((...args) => {
      order.push(`view ${args[0]}`);
      return setViewMode(...args);
    });
    vi.mocked(showToast).mockImplementation((message: string) => order.push(message));
    handle.state.content = [`let a = 1;${ZWSP}\n// x${RLO}y\n`];
    await app.ui.reloadDocument();
    await settle();
    expect(order).toEqual(["view code", found(2)]);
  });

  it("should show the alert only, and no toast, for a Reload refused by the open checks (U+0000)", async () => {
    await start();
    const handle = fakeFileHandle({ name: "doc.md", content: ["# Doc\n"], calls: access.calls });
    await drop("# Doc\n", "doc.md", handle);
    vi.mocked(showToast).mockClear();
    handle.state.content = [`${HIDDEN_MD}\u0000\n`];
    await app.ui.reloadDocument();
    await settle();
    expect(window.alert).toHaveBeenCalledWith(CONFIG.fileDrop.messages.binaryFile);
    expect(toasts()).toEqual([]);
  });
});
