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

import { CONFIG } from "../js/config.ts";
import { LIBRARY_NAMES } from "../js/libraryNames.ts";
import { dropEvent, settle as settlePage, setupApp } from "./helpers/appStack.ts";
import { drawingOf } from "./helpers/fakeDrawer.ts";
import { deferred, fakeFileHandle } from "./helpers/fakeFs.ts";
import { settle, stack } from "./helpers/lazyStack.ts";
import type { MockInstance } from "vitest";
import type { TestApp } from "./helpers/appStack.ts";
import type MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";

let confirm: MockInstance<typeof window.confirm>;

beforeEach(() => {
  confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AT-EIG-10 the consent for the images, for each state and each event (INV-19, INV-43)", () => {
  const PLACEHOLDER = ".external-image-placeholder";
  const DIAGRAM = "```mermaid\nflowchart LR\n  A --> B\n```\n";
  const textOf = (name: string) => `# ${name}\n\nWords of the document ${name} that no other one has: ${name.repeat(300)}.\n\n![${name}](https://${name}.example/a.png)\n`;
  // Why: The first drawing waits for its diagram, so a document that comes next leaves the blocks of the first one on screen.
  type Shown = { app: TestApp; drawing: ReturnType<typeof deferred<ReturnType<typeof drawingOf>>> };
  type State = { isNextWaiting: boolean; isAllowed: boolean };
  let opened: TestApp | null = null;

  afterEach(() => {
    opened?.teardown();
    opened = null;
  });

  const mayLoad = ({ app }: Shown) => app.markdownRenderer.placeholders.addressOf("https://any.example/x.png") !== null;
  const drop = async (name: string, text: string) => {
    document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 }), fakeFileHandle({ name, content: [text] })));
    await settlePage();
  };
  const press = ({ app }: Shown, answer: boolean) => {
    confirm.mockReturnValue(answer);
    const left = document.createElement("span"); // Why: An open editor can bring a placeholder back after the consent, so one is pressed in each state.
    left.className = PLACEHOLDER.slice(1);
    app.preview.append(left);
    left.click();
    left.remove();
    confirm.mockReturnValue(true);
  };
  const typeAndRender = async ({ app }: Shown, text: string) => {
    app.elements.editor.value = text;
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    app.elements.renderLightBtn.click();
    await settlePage();
  };
  const changeWords = ({ app }: Shown) => {
    const block = (app.drawing.body.getModel() as MarkdownBlockModel).getBlocks().find(({ raw }) => raw.startsWith("Words"));
    app.drawing.editing.commitBlock(block?.id as number, "Other words.\n");
  };

  const replaceAll = ({ app: { drawing } }: Shown) => {
    const blocks = (drawing.body.getModel() as MarkdownBlockModel).getBlocks();
    void drawing.editing.deleteBlocks(blocks[0].id, (blocks.at(-1) as (typeof blocks)[number]).id);
    expect(drawing.body.getBody().trim()).toBe("");
    void drawing.editing.insertBlock(textOf("z"), { offset: 0 }).rendering;
  };

  const undoChange = (shown: Shown) => {
    const before = shown.app.drawing.body.getBody();
    changeWords(shown);
    expect(shown.app.drawing.body.getBody()).not.toBe(before);
    void shown.app.drawing.editing.undoLastCommit();
    expect(shown.app.drawing.body.getBody()).toBe(before);
  };

  async function open({ isNextWaiting, isAllowed }: State): Promise<Shown> {
    const drawing = deferred<ReturnType<typeof drawingOf>>();
    opened = await setupApp();
    opened.mermaidLib.draw.mockImplementationOnce(() => drawing.promise);
    const shown = { app: opened, drawing };
    await drop("a.md", textOf("a") + DIAGRAM);
    if (isNextWaiting) await drop("b.md", textOf("b"));
    if (isAllowed) press(shown, true);
    expect(opened.preview.querySelector("h1")?.textContent).toBe("a");
    expect(mayLoad(shown)).toBe(isAllowed);
    return shown;
  }

  /** Summary: The function shall end all drawings, and return the heading on screen with the counts of the images and of the placeholders. */
  async function endOf({ app, drawing }: Shown) {
    drawing.resolve(drawingOf());
    await settlePage();
    await settlePage();
    return [app.preview.querySelector("h1")?.textContent ?? null, app.preview.querySelectorAll("img").length, app.preview.querySelectorAll(PLACEHOLDER).length];
  }

  const A_NONE = { isNextWaiting: false, isAllowed: false };
  const A_ALLOWED = { isNextWaiting: false, isAllowed: true };
  const B_NONE = { isNextWaiting: true, isAllowed: false };
  const B_ALLOWED = { isNextWaiting: true, isAllowed: true };
  const STATES: [string, State][] = [
    ["the document on screen, without a consent", A_NONE],
    ["the document on screen, with a consent", A_ALLOWED],
    ["the document before still on screen, without a consent", B_NONE],
    ["the document before still on screen, with a consent for it", B_ALLOWED],
  ];
  const [ASKS_A, LOADS_A, ASKS_B] = [["a", 0, 1], ["a", 1, 0], ["b", 0, 1]];
  const UNSEEN = expect.anything(); // Why: The code view here is a stand-in, which leaves the blocks of the document on screen; the real one takes them away.
  type Row = [name: string, act: (shown: Shown) => unknown, mayLoadAfter: boolean[], ends: unknown[]];
  const KEPT = [false, true, false, true];
  const ENDED = [false, false, false, false];
  const SAME = [ASKS_A, LOADS_A, ASKS_B, ASKS_B];
  const allOf = <T>(end: T) => [end, end, end, end];
  // Why: The four values of a row stand in the order of STATES.
  const ROWS: Row[] = [
    ["OK at a placeholder", (shown) => press(shown, true), [true, true, true, true], [LOADS_A, LOADS_A, ASKS_B, ASKS_B]],
    ["Cancel at a placeholder", (shown) => press(shown, false), KEPT, SAME],
    ["[Clear]", async ({ app }) => (app.elements.clearBtn.click(), settlePage()), ENDED, allOf(UNSEEN)],
    ["a Markdown file", () => drop("c.md", textOf("c")), ENDED, allOf(["c", 0, 1])],
    ["another text in the top box", (shown) => typeAndRender(shown, textOf("d")), ENDED, allOf(["d", 0, 1])],
    ["the blocks of the next document, or of the same one again", async (shown) => (shown.app.elements.renderDarkBtn.click(), endOf(shown)), [false, true, false, false], SAME],
    ["an edit of a block", changeWords, KEPT, SAME],
    ["an edit and its Undo", undoChange, KEPT, SAME],
    ["an edit that replaces all of the text with another document", replaceAll, KEPT, [["z", 0, 1], ["z", 1, 0], ["z", 0, 1], ["z", 0, 1]]],
    ["[Reload]", async ({ app }) => (app.elements.reloadBtn.click(), settlePage()), KEPT, SAME],
    ["[Save]", async ({ app }) => (void app.ui.requestSave(), settlePage()), KEPT, SAME],
    ["another theme", ({ app }) => app.elements.renderDarkBtn.click(), KEPT, SAME],
    ["the same text with one more line in the top box", (shown) => typeAndRender(shown, `${shown.app.elements.editor.value}\nmore\n`), KEPT, SAME],
    ["a code file", () => drop("c.py", "x = 1\n"), KEPT, allOf(UNSEEN)],
  ];

  for (const [column, [state, how]] of STATES.entries()) {
    it.each(ROWS)(`should do what the table of the consent says in this state: ${state}: %s`, async (_name, act, mayLoadAfter, ends) => {
      const shown = await open(how);
      await act(shown);
      expect(mayLoad(shown)).toBe(mayLoadAfter[column]);
      expect(await endOf(shown)).toEqual(ends[column]);
    });
  }
});

describe("AT-DG-09 the PlantUML step, for each state and each kind of drawing (INV-02, INV-03, INV-23, INV-81 (3))", () => {
  const PLANTUML = (word: string) => `@startuml\n${word}\n@enduml`;
  const SOURCES = [PLANTUML("one"), PLANTUML("two")];
  const { canceled, encodingFailed } = CONFIG.messages.plantuml;
  type Kind = "full" | "partial" | "document before" | "waited for [Render]";
  type Time = "loading" | "answering" | "settled";

  async function openStep(time: Time, hasEncoder: boolean) {
    const made = stack(hasEncoder ? {} : { plantuml: new Error("planned") });
    if (time !== "loading") for (const name of LIBRARY_NAMES) (made.libraries.arrive(name), void made.libraries.dispatch(name, "libraryRequested"));
    if (time === "settled") await settle();
    expect(made.libraries.currentPageStartupState).toBe(time);
    return made;
  }

  /** Summary: The function shall run the step for a drawing of this kind, and return what stands at the place of each diagram at once. */
  function runStep({ preview, drawing }: ReturnType<typeof stack>, kind: Kind, sources = SOURCES) {
    preview.replaceChildren(...sources.map((source) => {
      const block = document.createElement("pre");
      block.append(Object.assign(document.createElement("code"), { className: "language-plantuml", textContent: source }));
      return block;
    }));
    if (kind === "document before") drawing.sending.noteShown(-1);
    void drawing.sending.takePlantUmlStep("light", kind === "partial" ? "placeholder" : "consent", undefined, kind === "waited for [Render]" ? new Map([["light", new Set(sources)]]) : null);
    return shownIn(preview);
  }

  const shownIn = (preview: Element) => [...preview.children].map((place) => {
    if (place.matches(".plantuml-loading")) return "loading";
    if (place.matches(".plantuml-pending")) return "[Render]";
    if (place.querySelector("img.plantuml-diagram")) return "sent";
    return place.textContent;
  });

  /** Summary: The function shall end the waits for the images of the server, and let the queue run. */
  async function endStep({ preview }: ReturnType<typeof stack>) {
    await settle();
    for (const image of preview.querySelectorAll("img")) image.dispatchEvent(new Event("load"));
    await settle();
  }

  const both = (what: string) => [what, what];
  const ASK: Kind[] = ["full", "waited for [Render]"];
  const KINDS: Kind[] = ["full", "partial", "document before", "waited for [Render]"];
  const HELD = [
    ...KINDS.flatMap((kind) => [true, false].map((hasEncoder) => ["loading", hasEncoder, kind] as const)),
    ...ASK.flatMap((kind) => [true, false].map((hasEncoder) => ["answering", hasEncoder, kind] as const)),
  ];

  it.each(HELD)("AT-DG-09a should show Loading and ask nothing (%s, with the encoder: %s, %s)", async (time, hasEncoder, kind) => {
    const made = await openStep(time, hasEncoder);
    expect(runStep(made, kind)).toEqual(both("loading"));
    expect(confirm).not.toHaveBeenCalled();
    await endStep(made);
  });

  const LATER = [
    ...(["partial", "document before"] as const).map((kind) => ["answering", kind] as const),
    ...(["partial", "document before", "waited for [Render]"] as const).map((kind) => ["settled", kind] as const),
  ];

  it.each(LATER)("AT-DG-09b should show [Render] and ask nothing, or say that the encoder does not run (%s, %s)", async (time, kind) => {
    for (const [hasEncoder, what] of [[true, "[Render]"], [false, encodingFailed]] as const) {
      const made = await openStep(time, hasEncoder);
      expect(runStep(made, kind)).toEqual(both(what));
      expect(confirm).not.toHaveBeenCalled();
      await endStep(made);
    }
  });

  it.each([
    ["OK", true, true, "sent", 1],
    ["Cancel", true, false, canceled, 1],
    ["no encoder", false, true, encodingFailed, 0],
  ] as const)("AT-DG-09c should ask once for all diagrams of a full drawing when the page is settled (%s)", async (_name, hasEncoder, answer, what, questions) => {
    confirm.mockReturnValue(answer);
    const made = await openStep("settled", hasEncoder);
    expect(runStep(made, "full")).toEqual(both(what));
    expect(confirm).toHaveBeenCalledTimes(questions);
    await endStep(made);
  });

  it.each(["loading", "answering", "settled"] as const)("AT-DG-09d should do nothing without a diagram (%s)", async (time) => {
    const made = await openStep(time, true);
    for (const kind of KINDS) expect(runStep(made, kind, [])).toEqual([]);
    await endStep(made);
    expect(confirm).not.toHaveBeenCalled();
  });

  it.each([
    ["answering", true, ["sent", "[Render]"]],
    ["answering", false, both("[Render]")],
    ["settled", true, ["sent", "[Render]"]],
    ["settled", false, both("[Render]")],
  ] as const)("AT-DG-09e should ask at once for the pressed diagram only, also while the page is answering (%s, OK: %s)", async (time, answer, what) => {
    confirm.mockReturnValue(answer);
    const made = await openStep(time, true);
    runStep(made, "partial");
    (made.preview.querySelector(".plantuml-pending button") as HTMLButtonElement).click();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(shownIn(made.preview)).toEqual(what);
    await endStep(made);
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});
