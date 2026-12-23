import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import PromptCopy from "../js/classes/PromptCopy.ts";
import ModalController from "../js/classes/ModalController.ts";
import { CONFIG } from "../js/config.ts";

// Spec: SC-17, AT-PRC.

const LABEL = "Copy to Clipboard";
let button: HTMLButtonElement;
let hide: ReturnType<typeof vi.spyOn>;
let modal: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  modal = document.createElement("div");
  button = document.createElement("button");
  button.textContent = LABEL;
  const text = document.createElement("textarea");
  modal.append(text, button);
  document.body.append(modal);
  hide = vi.spyOn(ModalController, "hide").mockImplementation(() => {});
  const promptCopy = new PromptCopy(button, text, modal);
  promptCopy.fillPromptText();
  promptCopy.listen();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.replaceChildren();
  delete (document as { execCommand?: unknown }).execCommand;
});

const press = async () => {
  button.click();
  await Promise.resolve();
  await Promise.resolve();
};
const useClipboard = (writeText: (text: string) => Promise<void>) => vi.stubGlobal("navigator", { clipboard: { writeText } });

function expectCopied() {
  expect(button.textContent).toBe(CONFIG.messages.prompt.copied);
  vi.advanceTimersByTime(CONFIG.ui.copyFeedbackDuration - 1);
  expect(hide).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(button.textContent).toBe(LABEL);
  expect(hide).toHaveBeenCalledExactlyOnceWith(modal);
}

describe("AT-PRC the copy of the prompt (SC-17)", () => {
  it("AT-PRC-01 should write the prompt to the clipboard at the press, tell it on the button, and then close the prompt", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    useClipboard(writeText);
    await press();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(CONFIG.messages.prompt.body);
    expectCopied();
  });

  it.each([
    ["refuses the write", () => useClipboard(() => Promise.reject(new Error("refused")))],
    ["has no clipboard", () => vi.stubGlobal("navigator", {})],
  ])("AT-PRC-02 should copy the selected text of the box in a browser that %s", async (_name, setUp) => {
    setUp();
    const copied: string[] = [];
    Object.assign(document, {
      execCommand: () => {
        const box = document.activeElement as HTMLTextAreaElement;
        copied.push(box.value.slice(box.selectionStart, box.selectionEnd));
        return true;
      },
    });
    modal.querySelector("textarea")?.focus();
    await press();
    expect(copied).toEqual([CONFIG.messages.prompt.body]);
    expectCopied();
  });

  it.each([
    ["answers no", () => false, CONFIG.messages.copy.failed],
    ["throws", () => { throw new Error("blocked"); }, CONFIG.messages.copy.blocked],
  ])("AT-PRC-03 should tell it in an alert and keep the prompt open when a fallback %s", async (_name, execCommand, message) => {
    vi.stubGlobal("navigator", {});
    Object.assign(document, { execCommand });
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    await press();
    expect(alert).toHaveBeenCalledExactlyOnceWith(message);
    vi.advanceTimersByTime(CONFIG.ui.copyFeedbackDuration);
    expect(button.textContent).toBe(LABEL);
    expect(hide).not.toHaveBeenCalled();
  });
});
