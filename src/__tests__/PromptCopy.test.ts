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
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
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

  it("AT-PRC-07 should restore the label and close the prompt once after the last of two quick copies", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    useClipboard(writeText);
    await press();
    vi.advanceTimersByTime(CONFIG.ui.copyFeedbackDuration - 1);
    await press();
    expect(writeText).toHaveBeenCalledTimes(2);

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

// Spec: 5.13.3.
// Why: Each pair is a row of the table of the answer and the words of the prompt that ask for it.
const ASKED: [string, string[]][] = [
  ["the whole answer", ["six backticks", "as markdown", "only as the first line and the last line", "Write nothing before or after this code block."]],
  ["code and diagram blocks", ["triple backticks", "must specify a language"]],
  ["titles", ["Put a title before each code or diagram block. The title names what the block shows.", "**title:**"]],
  ["explanations", ["Write the explanation for the code block here, immediately after the block"]],
  ["kinds of diagrams", ["Use Mermaid for every diagram that Mermaid can draw.", "Use PlantUML only for a diagram type that Mermaid does not have."]],
  ["labels of arrows", ["MUST have labels"]],
  ["letters in diagrams", ["only letters, digits, and underscores", "Do not put these symbols", "The only exceptions are the line breaks `<br/>` (Mermaid) and `\\n` (PlantUML)."]],
  ["line breaks in labels", ["use `<br/>` inside a quoted string", "PlantUML: use `\\n`"]],
  ["no omission", ["Never use `...`"]],
  ["formulas", ["LaTeX that KaTeX supports", "single dollar signs", "`$$` on its own line", "one empty line before the first `$$` line and one empty line after the last `$$` line"]],
  ["unknown facts", ["Never output speculation or fabrications.", "`Needs checking:`"]],
];

describe("AT-PRC the words of the prompt (5.13.3)", () => {
  it.each(ASKED)("AT-PRC-04 should ask for %s", (_row, words) => {
    for (const word of words) expect(CONFIG.messages.prompt.body).toContain(word);
  });

  it("AT-PRC-05 should hold no word that leaves the rule to judgment", () => {
    expect(CONFIG.messages.prompt.body).not.toMatch(/as a rule|prefer|appropriate|descriptive|e\.g\., `\\`/i);
  });
});
