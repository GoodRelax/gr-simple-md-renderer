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

import { showToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { formatDateTime } from "../js/textTransforms.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import type CodeFileDialog from "../js/classes/CodeFileDialog.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { CodeViewMeta } from "../js/renderingPorts.ts";

let app: TestApp;
let askOpen: ReturnType<typeof vi.fn<CodeFileDialog["askOpen"]>>;

beforeEach(async () => {
  vi.mocked(showToast).mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
  askOpen = vi.fn<CodeFileDialog["askOpen"]>(async () => null);
  app = await setupApp({ fileAccess: fakeFileAccess(), codeDialog: { askOpen }, codeEditor: true });
});

afterEach(() => {
  app.teardown();
  vi.restoreAllMocks();
});

const utf8 = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;

async function drop(name: string, bytes: Uint8Array<ArrayBuffer>) {
  document.dispatchEvent(dropEvent(new File([bytes], name, { lastModified: 1000 })));
  await settle();
}

/** Summary: The function shall drop a file that is not read before finish() (a file that lies in the cloud only), or whose reading fails. */
function dropSlow(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const file = new File([bytes], name, { lastModified: 1000 });
  let end: { finish: () => void; fail: () => void };
  const read = new Promise<ArrayBuffer>((resolve, reject) => (end = { finish: () => resolve(bytes.buffer), fail: () => reject(new Error("NotReadableError")) }));
  file.arrayBuffer = () => read;
  document.dispatchEvent(dropEvent(file));
  return { finish: async () => { end.finish(); await settle(); }, fail: async () => { end.fail(); await settle(); } };
}

async function paste(text: string) {
  const event = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => text } });
  document.dispatchEvent(event);
  await settle();
}

const shown = () => ({ view: document.body.className, name: app.documents.fileName(), body: app.orchestrator.getBody(), code: app.codeEdit.hasDocument() ? app.codeEdit.currentText() : null });

describe("AT-UI-139 what the user asked for last stays, also when a file dropped before it arrives later (INV-21 (16))", () => {
  const LATER: [name: string, act: () => Promise<void>][] = [
    ["a .md that was dropped", () => drop("later.md", utf8("# Later\n"))],
    ["a code file that was dropped", () => drop("later.js", utf8("let later = 1;\n"))],
    ["a pasted text", () => paste("# Pasted\n")],
    ["an empty document", async () => { app.elements.editBtn.click(); await settle(); }],
    ["the start screen after [Clear]", async () => { app.elements.clearBtn.click(); await settle(); }],
  ];
  const SLOW: [name: string, bytes: Uint8Array<ArrayBuffer>][] = [["slow.md", utf8("# Slow\n")], ["slow.js", utf8("let slow = 1;\n")], ["sjis.md", Uint8Array.from([0x82, 0xa0])]];

  it.each(LATER.flatMap(([name, act]) => SLOW.map(([file, bytes]) => [name, file, bytes, act] as const)))("should keep %s, with no question and no word, when %s arrives after it", async (_name, file, bytes, act) => {
    const slow = dropSlow(file, bytes);
    await act();
    const before = shown();
    await slow.finish();
    expect(shown()).toEqual(before);
    expect(askOpen).not.toHaveBeenCalled();
    expect([vi.mocked(window.alert).mock.calls, vi.mocked(window.confirm).mock.calls, vi.mocked(showToast).mock.calls]).toEqual([[], [], []]);
  });

  it("should say nothing when a file that came too late could not be read", async () => {
    const slow = dropSlow("slow.md", utf8("# Slow\n"));
    await drop("later.md", utf8("# Later\n"));
    await slow.fail();
    expect(window.alert).not.toHaveBeenCalled();
  });

  it("should open the slow file when the drop after it was refused", async () => {
    const slow = dropSlow("slow.md", utf8("# Slow\n"));
    await drop("tool.exe", utf8("MZ"));
    await slow.finish();
    expect(app.orchestrator.getBody()).toBe("# Slow\n");
  });

  it("should open two files in the order of the drops when the first arrives first", async () => {
    const first = dropSlow("first.md", utf8("# First\n"));
    const second = dropSlow("second.md", utf8("# Second\n"));
    await first.finish();
    expect(app.orchestrator.getBody()).toBe("# First\n");
    await second.finish();
    expect(app.orchestrator.getBody()).toBe("# Second\n");
  });
});

describe("AT-UI-140 the document changes once for each opening (INV-55 (3), 5.14.11)", () => {
  it.each([
    ["a .md", () => drop("new.md", utf8("# New\n"))],
    ["[Clear]", async () => { app.elements.clearBtn.click(); await settle(); }],
  ])("should end the code document in one step at %s", async (_name, act) => {
    await drop("a.js", utf8("let a = 1;\n"));
    const take = vi.spyOn(app.codeEdit, "takeDocument");
    await act();
    expect(take).toHaveBeenCalledTimes(1);
    expect([app.codeEdit.hasDocument(), app.codeEdit.isEditing()]).toEqual([false, false]);
  });
});

describe("AT-UI-141 the time of the file in the file information (INV-89 (5), INV-104 (1-d))", () => {
  const openLaunched = async (lastModified: number | null) => {
    const file = new File(["let a = 1;\n"], "a.js");
    await app.ui.receiveEarlyInput({ kind: "drop", file, handlePromise: null, launchPath: "D:\\a.js", lastModified });
    await settle();
  };

  it("should show the time that the launcher gave", async () => {
    await openLaunched(1000);
    expect(app.elements.fileInfo.textContent).toContain(`Updated: ${formatDateTime(1000)}`);
  });

  it("should show unknown when the launcher gave none, also after the colors came later", async () => {
    await openLaunched(null);
    const unknown = `Updated: ${CONFIG.messages.edit.saveConflict.unknownTime}`;
    expect(app.elements.fileInfo.textContent).toContain(unknown);
    const metadata: CodeViewMeta = { fileName: "a.js", fileSize: 11, lineCount: 1, language: "javascript", updatedAtStr: "2025-01-01 00:00:00" };
    app.ui.onCodeViewRecolored(metadata);
    expect(app.elements.fileInfo.textContent).toContain(unknown);
  });
});

describe("AT-UI-142 text can be dragged into the text fields of the page (INV-21 (17))", () => {
  function isStopped(type: string, target: EventTarget, types: string[]) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { types, files: [], items: [] } });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it.each(["dragover", "drop"])("should leave a %s of text over a text field to the browser, and stop one of a file or over the rest of the page", async (type) => {
    await drop("a.js", utf8("let a = 1;\n"));
    keydown(document.body, "e");
    const code = app.preview.querySelector("textarea.code-edit-input") as HTMLElement;
    for (const field of [app.elements.editor, code]) {
      expect([isStopped(type, field, ["text/plain"]), isStopped(type, field, ["Files"])]).toEqual([false, true]);
    }
    expect(isStopped(type, app.preview, ["text/uri-list", "text/plain"])).toBe(true);
  });
});
