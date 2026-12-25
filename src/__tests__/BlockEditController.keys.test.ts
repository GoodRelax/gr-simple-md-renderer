import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    systemTheme: vi.fn(() => "light"),
    showToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});

vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import UIController from "../js/classes/UIController.ts";
import { setupEdit } from "./helpers/editStack.ts";
import { tap, keydown } from "./helpers/editDom.ts";
import { loadFixtureLf } from "./helpers/samples.ts";
import { fakeEditServices, withEditMethods } from "./helpers/uiMocks.ts";
import type { EditStack } from "./helpers/editStack.ts";
import type { Mock } from "vitest";
import type RendererOrchestrator from "../js/classes/RendererOrchestrator.ts";
import type ApplicationState from "../js/classes/ApplicationState.ts";
import type { UIElements } from "../js/classes/UIController.ts";
import type SmoothScrollEngine from "../js/classes/SmoothScrollEngine.ts";

// Spec: INV-14.
// Why: One UIController listens on the document for the file.

let ui: UIController;
let scrollEngine: { startScroll: Mock; stopScroll: Mock; destroy: Mock };
let s: EditStack;

beforeAll(() => {
  const modal = () => {
    const m = document.createElement("div");
    m.innerHTML = '<button class="close-btn"></button><button class="prompt-close"></button>';
    return m;
  };
  const elements = {
    editor: document.createElement("textarea"),
    editorTextOwner: document.createElement("input"),
    fileInfo: document.createElement("div"),
    keyHint: document.createElement("div"),
    preview: document.createElement("div"),
    renderLightBtn: document.createElement("button"),
    renderDarkBtn: document.createElement("button"),
    reloadBtn: document.createElement("button"),
    newTabBtn: document.createElement("button"),
    editBtn: document.createElement("button"),
    clearBtn: document.createElement("button"),
    helpBtn: document.createElement("button"),
    helpModal: modal(),
    guideModal: modal(),
    promptModal: modal(),
    promptText: document.createElement("textarea"),
    copyPromptBtn: document.createElement("button"),
  };
  const orchestrator = {
    isCodeViewActive: vi.fn().mockReturnValue(false),
    isPreRenderState: vi.fn().mockReturnValue(false),
    reRender: vi.fn().mockResolvedValue(undefined),
    reloadCodeView: vi.fn().mockResolvedValue(undefined),
    loadMarkdown: vi.fn().mockResolvedValue(undefined),
    renderCodeView: vi.fn().mockResolvedValue(undefined),
    clear: vi.fn(),
  };
  scrollEngine = { startScroll: vi.fn(), stopScroll: vi.fn(), destroy: vi.fn() };
  ui = new UIController(
    withEditMethods(orchestrator) as unknown as RendererOrchestrator,
    { setTheme: vi.fn(), setMarkdownText: vi.fn() } as unknown as ApplicationState,
    elements as unknown as UIElements,
    scrollEngine as unknown as SmoothScrollEngine,
    fakeEditServices(),
  );
});

afterEach(() => {
  s?.teardown();
  s = null as unknown as EditStack;
  (document.activeElement as HTMLElement)?.blur?.();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function spyShortcuts() {
  return {
    clearDocument: vi.spyOn(ui.opening, "clearDocument").mockImplementation(() => {}),
    renderWithTheme: vi.spyOn(ui, "renderWithTheme").mockResolvedValue(undefined),
    reloadDocument: vi.spyOn(ui, "reloadDocument").mockResolvedValue(undefined),
    open: vi.spyOn(window, "open").mockImplementation(() => null),
    startScroll: vi.spyOn(scrollEngine, "startScroll"),
    toggleEditPalette: vi.spyOn(ui, "toggleEditPalette").mockResolvedValue(undefined),
  };
}

const noneCalled = (spies: Record<string, Mock>) => Object.values(spies).every((spy) => spy.mock.calls.length === 0);

const KEYS = ["c", "l", "r", "e", "d", "n", "ArrowUp"];

describe("AT-BEC-29 keys in the block editor are text, not shortcuts (INV-14)", () => {
  it("should reach a shortcut with each of the same keys on the body (positive control)", async () => {
    const spies = spyShortcuts();
    for (const key of KEYS) keydown(document.body, key);
    expect(Object.entries(spies).map(([name, spy]) => [name, spy.mock.calls.length])).toEqual([
      ["clearDocument", 1],
      ["renderWithTheme", 2],
      ["reloadDocument", 1],
      ["open", 1],
      ["startScroll", 1],
      ["toggleEditPalette", 1],
    ]);
  });

  it.each(KEYS)("should call no shortcut and not prevent '%s' in the editor", async (key) => {
    s = await setupEdit("Hello world.\n");
    tap(s.preview.querySelector(".md-block p") as HTMLElement);
    const ta = s.editor();
    expect(document.activeElement).toBe(ta);
    const spies = spyShortcuts();
    const e = keydown(ta, key);
    expect(noneCalled(spies)).toBe(true);
    expect(e.defaultPrevented).toBe(false);
    expect(s.bec.isEditing()).toBe(true);
  });
});

describe("AT-BEC-42 (5) and INV-14 guards by role and contenteditable", () => {
  // Why: A role that a document writes takes no key away from the page (INV-14 (7)).
  it("should clear on 'c' with focus on a link inside a user-written role=toolbar, as with any link (5)", async () => {
    s = await setupEdit(loadFixtureLf("spoof-block-id.md"));
    const link = s.preview.querySelector('[role="toolbar"] a') as HTMLElement;
    link.focus();
    expect(document.activeElement).toBe(link);
    const spies = spyShortcuts();
    keydown(link, "c");
    expect(spies.clearDocument).toHaveBeenCalledTimes(1);
  });

  it("should do nothing on 'c' and 'l' with focus on a palette button (role=toolbar)", async () => {
    s = await setupEdit("Hello world.\n");
    const button = s.host.palette.querySelector("button") as HTMLButtonElement;
    button.focus();
    const spies = spyShortcuts();
    keydown(button, "c");
    keydown(button, "l");
    expect(noneCalled(spies)).toBe(true);
  });

  it("should not clear on 'c' with focus on a contenteditable element", () => {
    const el = document.createElement("div");
    el.tabIndex = 0;
    Object.defineProperty(el, "isContentEditable", { value: true });
    document.body.appendChild(el);
    el.focus();
    const spies = spyShortcuts();
    keydown(el, "c");
    expect(spies.clearDocument).not.toHaveBeenCalled();
    el.remove();
  });
});
