import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import CodeCommandPalette from "../js/classes/CodeCommandPalette.ts";
import { CONFIG } from "../js/config.ts";
import { keydown, pointer, trackListeners } from "./helpers/editDom.ts";
import type { Mock } from "vitest";

// Spec: INV-92.

const L = CONFIG.messages.codeCommands;

let button: HTMLButtonElement;
let box: HTMLDivElement;
let other: HTMLButtonElement;
let host: { runCommand: Mock };
let palette: CodeCommandPalette;

beforeEach(() => {
  button = Object.assign(document.createElement("button"), { id: "commandsBtn" });
  box = Object.assign(document.createElement("div"), { id: "codeCommandPalette" });
  other = document.createElement("button");
  document.body.append(button, box, other);
  host = { runCommand: vi.fn() };
});

afterEach(() => {
  palette?.hide();
  palette = null as unknown as CodeCommandPalette;
  button.remove();
  box.remove();
  other.remove();
  vi.restoreAllMocks();
});

function make(isApple = false) {
  palette = new CodeCommandPalette({ button, box }, host, L, { isApple });
  return palette;
}

const commands = () => [...box.querySelectorAll("button.code-command")];

describe("CodeCommandPalette (INV-92, NE-13)", () => {
  it("AT-CCP-01 should make a dialog with its name, closed, with Fold and Unfold and their Ctrl keys (Apple: Option)", () => {
    make();
    expect([box.getAttribute("role"), box.getAttribute("aria-label"), box.hidden, button.getAttribute("aria-expanded")]).toEqual([
      "dialog",
      L.title,
      true,
      "false",
    ]);
    expect(commands().map((b) => [(b as HTMLElement).dataset.command, b.textContent])).toEqual([
      ["fold", "Fold one level (Ctrl+Left)"],
      ["unfold", "Unfold one level (Ctrl+Right)"],
    ]);
    palette = null as unknown as CodeCommandPalette;
    box.replaceChildren();
    make(true);
    expect(commands().map((b) => b.textContent)).toEqual(["Fold one level (Option+Left)", "Unfold one level (Option+Right)"]);
  });

  it("AT-CCP-02 should open under the button with the focus on the first command, and close again with the focus back", () => {
    make();
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue({ left: 300, right: 380, top: 10, bottom: 40, width: 80, height: 30 } as unknown as DOMRect);
    Object.defineProperty(box, "offsetWidth", { configurable: true, value: 200 });
    other.focus();
    button.click();
    expect([palette.isShown(), button.getAttribute("aria-expanded"), box.style.left, box.style.top]).toEqual([true, "true", "180px", "44px"]);
    expect(document.activeElement).toBe(commands()[0]);
    palette.toggle();
    expect([palette.isShown(), button.getAttribute("aria-expanded")]).toEqual([false, "false"]);
    expect(document.activeElement).toBe(other);
  });

  it("AT-CCP-03 should run a command and stay open (to fold again)", () => {
    make();
    palette.show();
    (commands()[0] as HTMLElement).click();
    (commands()[0] as HTMLElement).click();
    (commands()[1] as HTMLElement).click();
    expect(host.runCommand.mock.calls).toEqual([["fold"], ["fold"], ["unfold"]]);
    expect(palette.isShown()).toBe(true);
  });

  it("AT-CCP-04 should close at Esc in the box, let the key go no further and give the focus back, but not during IME composition", () => {
    make();
    other.focus();
    palette.show();
    expect(keydown(commands()[0], "Escape", { isComposing: true }).defaultPrevented).toBe(false);
    expect(palette.isShown()).toBe(true);
    const e = keydown(commands()[0], "Escape");
    expect([e.defaultPrevented, palette.isShown(), document.activeElement === other]).toEqual([true, false, true]);
  });

  it("AT-CCP-05 should close at a press outside (no focus moved), and not at a press in the box or on the button", () => {
    make();
    other.focus();
    palette.show();
    pointer(commands()[1], "pointerdown");
    pointer(button, "pointerdown");
    expect(palette.isShown()).toBe(true);
    pointer(document.body, "pointerdown");
    expect(palette.isShown()).toBe(false);
    expect(document.activeElement).toBe(commands()[0]);
  });

  it("AT-CCP-06 should disable the button, close the box and not open it when off (not a JSON file, not the code view)", () => {
    make();
    palette.setAvailable(true);
    palette.show();
    palette.setAvailable(false);
    expect([button.disabled, palette.isShown()]).toEqual([true, false]);
    palette.show();
    expect(palette.isShown()).toBe(false);
  });

  it("AT-CCP-07 should leave no document or window listener when closed", () => {
    const listeners = trackListeners();
    const onDocument = () => listeners.active((t) => t === document);
    const onWindow = () => listeners.active((t) => t === window);
    make();
    palette.show();
    expect([onDocument(), onWindow()]).toEqual([1, 1]);
    palette.hide();
    expect([onDocument(), onWindow()]).toEqual([0, 0]);
    listeners.restore();
  });
});
