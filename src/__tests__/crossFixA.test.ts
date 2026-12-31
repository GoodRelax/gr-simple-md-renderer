// @vitest-environment jsdom
// Spec: AT-XFA, INV-77, INV-90, INV-91, INV-144, 5.11.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG } from "../js/config.ts";
import { dropEvent, settle, setupApp } from "./helpers/appStack.ts";
import type { TestApp } from "./helpers/appStack.ts";
import { keydown, tap } from "./helpers/editDom.ts";
import { deferred, fakeFileAccess, fakeFileHandle, pickedFile } from "./helpers/fakeFs.ts";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), showToast: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});
vi.mock("../js/earlyInput.ts", async () => ({
  ...(await vi.importActual("../js/earlyInput.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn(), isAnyOpen: vi.fn(() => false) },
}));

const PYTHON = "def a():\n    pass\n\ndef b():\n    pass\n\ndef c():\n    pass\n";
let app: TestApp;
let access: ReturnType<typeof fakeFileAccess>;

beforeEach(async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  access = fakeFileAccess();
  app = await setupApp({ fileAccess: access, withIndex: true, codeEditor: true });
});

afterEach(() => {
  app?.teardown();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(name: string, text: string) {
  document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 }), null));
  await settle();
}

function editCode(): HTMLTextAreaElement {
  app.elements.editBtn.click();
  return app.preview.querySelector<HTMLTextAreaElement>(".code-edit-input")!;
}

function typeIn(input: HTMLTextAreaElement, text: string, caret: number) {
  input.value = text;
  input.setSelectionRange(caret, caret);
  input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
}

function down(from: EventTarget) {
  return keydown(from, "ArrowDown", { ctrlKey: true });
}

describe("Index paging after edits and layout changes", () => {
  it("AT-XFA-01 should put the code caret on the declaration immediately after a line is inserted", async () => {
    await open("a.py", PYTHON);
    const input = editCode();
    app.index.show();
    const startOfB = PYTHON.indexOf("def b");
    const edited = PYTHON.slice(0, startOfB) + "\n" + PYTHON.slice(startOfB);
    typeIn(input, edited, startOfB + 1);

    expect(down(input).defaultPrevented).toBe(true);
    expect(input.selectionStart).toBe(edited.indexOf("def b"));
  });

  it("AT-XFA-02 should leave the edited paragraph and its caret in place when no heading can be reached", async () => {
    await open("a.md", "First line\nSecond line.\n");
    app.ui.toggleEditPalette();
    tap(app.preview.querySelector("p")!);
    const input = app.blockEditor();
    typeIn(input, "First line\nSecond edited line.", 7);
    input.focus();

    expect(down(input).defaultPrevented).toBe(false);
    expect(app.blockEditor()).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(7);
    expect(app.drawing.body.getBody()).toBe("First line\nSecond line.\n");
  });

  it("AT-XFA-03 should continue to the next code heading after highlighting settles", async () => {
    await open("a.py", PYTHON);
    const input = editCode();
    app.index.cycle();
    app.index.cycle();
    vi.useFakeTimers();
    const edited = PYTHON.replace("    pass", "     pass");
    typeIn(input, edited, edited.indexOf("pass"));
    expect(down(input).defaultPrevented).toBe(true);
    expect(input.selectionStart).toBe(edited.indexOf("def b"));

    vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
    expect(down(input).defaultPrevented).toBe(true);
    expect(input.selectionStart).toBe(edited.indexOf("def c"));
  });

  it.each(["full", "current"])("AT-XFA-04 should enable Next after a heading image resizes in %s", async (stage) => {
    await open("a.md", "# A\n\n## B ![wide](wide.png)\n");
    const heading = app.preview.querySelector("h2")!;
    let height = 100;
    vi.spyOn(heading, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 40, 100, height));
    const scroll = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
    const observe = vi.fn();
    const disconnect = vi.fn();
    let resized: (() => void) | undefined;
    vi.stubGlobal("ResizeObserver", class {
      observe = observe;
      disconnect = disconnect;
      constructor(changed: () => void) {
        resized = changed;
      }
    });
    app.index.show();
    if (stage === "current") app.index.cycle();
    const next = app.indexPanel.querySelector<HTMLButtonElement>("#indexNextBtn")!;
    next.click();
    await vi.waitFor(() => expect(next.getAttribute("aria-disabled")).toBe("true"));
    expect(observe).toHaveBeenCalledWith(heading, { box: "border-box" });

    height = 60;
    resized?.();
    await vi.waitFor(() => expect(next.hasAttribute("aria-disabled")).toBe(false));
    const current = stage === "current" ? "#indexCurrentBtn" : "[aria-current]";
    expect(app.indexPanel.querySelector(current)?.textContent).toBe("A");
    expect(disconnect).toHaveBeenCalledTimes(1);
    next.click();
    expect(scroll.mock.calls).toEqual([[heading, 8], [heading, 8]]);
  });

  it("AT-XFA-05 should keep a focused Index entry usable after saving JavaScript as TypeScript", async () => {
    await open("a.js", "function start() {}\nfunction finish() {}\n");
    app.index.show();
    const entry = app.indexPanel.querySelectorAll<HTMLButtonElement>(".index-entry")[1];
    entry.focus();
    access.startSavePicker = async () => pickedFile(fakeFileHandle({ name: "a.ts" }));
    keydown(entry, "S", { ctrlKey: true, shiftKey: true });
    await settle();

    expect(app.codeEdit.currentCodeDocument.fileName()).toBe("a.ts");
    expect(document.activeElement).toBe(entry);
    const scroll = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
    entry.click();
    expect(scroll).toHaveBeenCalledExactlyOnceWith(app.preview.querySelectorAll(".code-line")[1], 8);
  });

  it("AT-XFA-06 should omit image consent wording and follow changes inside a rendered heading", async () => {
    await open("a.md", "# Start\n\n## ![Map](https://example.org/map.png)\n\n## End\n");
    const [map, end] = app.preview.querySelectorAll("h2");
    const placeholder = map.querySelector(".external-image-placeholder")!;
    expect(placeholder.textContent).toContain("Map");
    app.index.show();
    const labels = () => [...app.indexPanel.querySelectorAll(".index-entry")].map((entry) => entry.textContent);
    expect(labels()).toEqual(["Start", "End"]);

    placeholder.replaceWith(document.createElement("img"));
    (end.firstChild as Text).data = "Final";
    await vi.waitFor(() => expect(labels()).toEqual(["Start", "Final"]));
    const scroll = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
    expect(down(document.body).defaultPrevented).toBe(true);
    expect(scroll).toHaveBeenCalledExactlyOnceWith(end, 8);
  });

  it("AT-XFA-07 should continue paging through JSON after a layout-only redraw", async () => {
    const longValue = "x".repeat(CONFIG.codeEdit.highlightMaxChars + 1);
    const text = `{\n  "a": 1,\n  "b": 2,\n  "c": "${longValue}"\n}\n`;
    await open("a.json", text);
    const input = editCode();
    app.index.cycle();
    app.index.cycle();
    vi.useFakeTimers();
    down(input);
    down(input);
    expect(input.selectionStart).toBe(text.indexOf('  "b"'));

    window.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(CONFIG.codeEdit.highlightPauseMs);
    expect(down(input).defaultPrevented).toBe(true);
    expect(input.selectionStart).toBe(text.indexOf('  "c"'));
  });

  it("AT-XFA-08 should keep an edit open when committing would remove the last available destination", async () => {
    await open("a.md", "# A\n\n## B\n");
    app.ui.toggleEditPalette();
    tap(app.preview.querySelector("h2")!);
    const input = app.blockEditor();
    typeIn(input, "A paragraph", 4);

    expect(down(input).defaultPrevented).toBe(false);
    expect(app.blockEditor()).toBe(input);
    expect(app.drawing.body.getBody()).toBe("# A\n\n## B\n");
  });

  /** Spec: INV-144. @purity non-pure */
  it("AT-XFA-09 should keep the last heading current while previewing an edit to a definition", async () => {
    const body = "# A\n\n## B\n\nParagraph.\n";
    await open("a.md", body);
    app.ui.toggleEditPalette();
    app.index.show();
    vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(/** @purity non-pure */ () => {});
    app.indexPanel.querySelectorAll<HTMLButtonElement>(".index-entry")[1].click();
    tap(app.preview.querySelector("p")!);
    const input = app.blockEditor();
    typeIn(input, "[ref]: /url", 7);
    expect(down(input).defaultPrevented).toBe(false);
    expect(app.blockEditor()).toBe(input);
    expect(app.drawing.body.getBody()).toBe(body);
  });

  /** Spec: INV-91, INV-144. @purity non-pure */
  it("AT-XFA-10 should advance from the remembered code heading after Save As", async () => {
    await open("a.js", "function a() {}\nfunction b() {}\nfunction c() {}\n");
    app.index.show();
    const scroll = vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(/** @purity non-pure */ () => {});
    const entry = app.indexPanel.querySelectorAll<HTMLButtonElement>(".index-entry")[1];
    entry.click();
    /** @purity non-pure */
    access.startSavePicker = async () => pickedFile(fakeFileHandle({ name: "a.ts" }));
    keydown(entry, "S", { ctrlKey: true, shiftKey: true });
    await settle();
    scroll.mockClear();
    expect(down(document.body).defaultPrevented).toBe(true);
    expect(scroll).toHaveBeenCalledExactlyOnceWith(app.preview.querySelectorAll(".code-line")[2], 8);
  });

  /** Spec: INV-144. @purity non-pure */
  it("AT-XFA-11 should stay within the heading-read budget when paging from an unchanged editor", async () => {
    const body = Array.from({ length: 7 }, /** @purity pure */ (_, i) => `# H${i}\n\nParagraph.\n\n`).join("");
    await open("a.md", body);
    app.ui.toggleEditPalette();
    tap(app.preview.querySelector("p")!);
    app.preview.scrollTop = 100;
    const reads = [...app.preview.querySelectorAll("h1")].map(/** @purity non-pure */ (heading, i) =>
      vi.spyOn(heading, "getBoundingClientRect").mockReturnValue(new DOMRect(0, i * 30 - 55, 100, 20)),
    );
    vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(/** @purity non-pure */ () => {});
    expect(down(app.blockEditor()).defaultPrevented).toBe(true);
    const count = reads.reduce(/** @purity pure */ (sum, read) => sum + read.mock.calls.length, 0);
    expect(count).toBeLessThanOrEqual(5);
  });

  /** Spec: INV-144. @purity non-pure */
  it("AT-XFA-12 should keep the live radio selection during an unsuccessful paging preview", async () => {
    await open("a.md", '# Only\n\n<div><input type="radio" name="choice1" checked></div>\n\nParagraph.\n');
    const radio = app.preview.querySelector<HTMLInputElement>('input[type="radio"]')!;
    app.ui.toggleEditPalette();
    tap(app.preview.querySelector("p")!);
    vi.spyOn(app.preview, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
    const attach = vi.spyOn(app.preview, "after");
    const input = app.blockEditor();
    expect(down(input).defaultPrevented).toBe(false);
    expect(app.blockEditor()).toBe(input);
    expect(radio.checked).toBe(true);
    const clone = attach.mock.calls[0][0] as HTMLElement;
    expect(clone.querySelector('input[type="radio"][name]')).toBeNull();
  });

  /** Spec: INV-91. @purity non-pure */
  it("AT-XFA-13 should honor a middle code Index entry when edits change both surrounding entries", async () => {
    const text = PYTHON.replace("def a", "def old_first").replace("def b", "def middle").replace("def c", "def old_last");
    await open("a.py", text);
    const input = editCode();
    app.index.show();
    const entry = app.indexPanel.querySelectorAll<HTMLButtonElement>(".index-entry")[1];
    const edited = text.replaceAll("old_", "new_");
    typeIn(input, edited, 0);
    entry.click();
    expect(input.selectionStart).toBe(edited.indexOf("def middle"));
  });

  /** Spec: INV-144. @purity non-pure */
  it("AT-XFA-14 should keep the current code heading when an added line only changes textarea height", async () => {
    await open("a.py", PYTHON);
    const input = editCode();
    app.index.show();
    let height = 120;
    vi.spyOn(input, "getBoundingClientRect").mockImplementation(/** @purity semi-pure-mutable */ () => new DOMRect(0, 0, 100, height));
    vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(/** @purity non-pure */ () => {});
    app.indexPanel.querySelectorAll<HTMLButtonElement>(".index-entry")[1].click();
    const edited = `${PYTHON}\n`;
    typeIn(input, edited, edited.length);
    height += 20;
    expect(down(input).defaultPrevented).toBe(true);
    expect(input.selectionStart).toBe(edited.indexOf("def c"));
  });

  /** Spec: INV-144. @purity non-pure */
  it("AT-XFA-15 should leave the editor open when restoring a loaded image leaves no previous heading", async () => {
    await open("a.md", '<div>Caption<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></div>\n\n# Only\n\nParagraph.\n');
    const image = app.preview.querySelector("img")!;
    Object.defineProperties(image, { naturalWidth: { value: 80 }, naturalHeight: { value: 800 } });
    app.ui.toggleEditPalette();
    tap(image.parentElement!);
    const input = app.blockEditor();
    app.preview.scrollTop = 40;
    const readRect = HTMLElement.prototype.getBoundingClientRect;
    /** @purity semi-pure-mutable */
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.id === "preview") return new DOMRect(0, 0, 400, 300);
      if (this.tagName !== "H1") return readRect.call(this);
      const picture = this.closest("#preview")?.querySelector("img");
      const hasImageHeight = picture?.naturalHeight || picture?.style.aspectRatio;
      return new DOMRect(0, hasImageHeight ? 80 : -20, 100, 20);
    });
    expect(keydown(input, "ArrowUp", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(app.blockEditor()).toBe(input);
  });

  /** Spec: INV-52, INV-144. @purity non-pure */
  it("AT-XFA-16 should cancel a pending inserted editor when paging succeeds", async () => {
    await open("a.md", "# A\n\n## B\n\nParagraph.\n");
    app.ui.toggleEditPalette();
    const slow = deferred();
    /** @purity non-pure */
    void app.drawing.queue.enqueue("pending render", () => slow.promise);
    try {
      app.ui.blockEdit.dispatch("blockInsertRequested", { kind: "insert", raw: CONFIG.edit.tableTemplate, opens: "cell" });
      expect(down(document.body).defaultPrevented).toBe(true);
    } finally {
      slow.resolve();
    }
    await app.drawing.queue.rendered();
    expect(app.preview.querySelector("table")).not.toBeNull();
    expect(app.ui.blockEdit.isEditing()).toBe(false);
  });

  /** Spec: INV-144. @purity non-pure */
  it("AT-XFA-17 should reuse an empty heading sequence when paging repeatedly from an unchanged editor", async () => {
    await open("a.md", "Paragraph.\n\n".repeat(320));
    app.ui.toggleEditPalette();
    tap(app.preview.querySelector("p")!);
    const input = app.blockEditor();
    const clone = vi.spyOn(app.preview, "cloneNode");
    expect(down(input).defaultPrevented).toBe(false);
    expect(down(input).defaultPrevented).toBe(false);
    expect(clone).not.toHaveBeenCalled();
    expect(app.blockEditor()).toBe(input);
  });
});
