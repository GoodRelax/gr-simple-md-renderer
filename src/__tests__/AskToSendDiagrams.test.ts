import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import AskToSendDiagrams from "../js/classes/AskToSendDiagrams.ts";
import { fakePlantUmlPage } from "./helpers/fakePlantUmlPage.ts";
import { listFiles } from "./helpers/listFiles.ts";

/** Summary: The function shall return the consent for a page that shows these diagrams as code, with a user who gives this answer. */
function setup(answer: boolean, sources = ["one", "two"], libraries: { dispatchPage: () => Promise<boolean> } | null = null) {
  const { page, drawing } = fakePlantUmlPage(sources);
  const question = { confirmDiagramSending: vi.fn(() => answer) };
  const body = { getGeneration: () => 1 };
  const answered: Promise<unknown>[] = [];
  const sending = new AskToSendDiagrams(question, drawing, libraries, {
    body,
    queue: { enqueue: async (_step, task) => void answered.push(Promise.resolve(task())) },
    place: { keepPlaceWhile: (draw) => draw(() => {}) },
  });
  sending.noteShown(1);
  const shown = () => page.places.map(({ shows }) => shows);
  const questions = () => question.confirmDiagramSending.mock.calls.length;
  return { page, drawing, sending, shown, questions };
}

describe("AT-DG-10 AskToSendDiagrams without a page (INV-02, INV-03, INV-23)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("(a) should ask once for the diagrams of a full drawing before it sends them, in the theme of the step", async () => {
    const { page, drawing, sending, shown, questions } = setup(true);
    drawing.send.mockImplementationOnce(() => {
      expect(questions()).toBe(1);
      return { box: {}, hasImage: Promise.reject(new Error("one image is not the others")) };
    });
    await sending.runPlantUmlStep({ theme: "dark", mode: "consent" });
    expect([questions(), drawing.send.mock.calls.length, page.sent, shown()]).toEqual([1, 2, [["two", "dark"]], ["code", "sent"]]);
  });

  it("(b) should send nothing on Cancel, at a full drawing and for the diagrams that waited", async () => {
    for (const isHeld of [false, true]) {
      const { page, sending, shown, questions } = setup(false);
      if (isHeld) (sending.holdPlantUml({ theme: "light", mode: "consent" }), sending.runWaitingPlantUml());
      else await sending.runPlantUmlStep({ theme: "light", mode: "consent" });
      expect([questions(), page.sent, shown()]).toEqual([1, [], ["not sent", "not sent"]]);
    }
  });

  it("(c) should ask at each press of [Render] for that diagram only, keep the box on Cancel, and send it once", async () => {
    const { page, sending, shown, questions } = setup(true);
    await sending.runPlantUmlStep({ theme: "light", mode: "placeholder" });
    expect([questions(), page.sent, shown()]).toEqual([0, [], ["[Render]", "[Render]"]]);
    const [, box] = page.places;
    box.press?.();
    box.press?.(); // Why: The box is no longer on the page.
    expect([questions(), page.sent, shown()]).toEqual([1, [["two", "light"]], ["[Render]", "sent"]]);
    const refused = setup(false);
    await refused.sending.runPlantUmlStep({ theme: "light", mode: "placeholder" });
    refused.page.places[0].press?.();
    refused.page.places[0].press?.();
    expect([refused.questions(), refused.page.sent, refused.shown()]).toEqual([2, [], ["[Render]", "[Render]"]]);
  });

  it("(d) should ask nothing while the encoder cannot run: at the step, for the diagrams that waited and at a press", async () => {
    const failed = ["encoding failed", "encoding failed"];
    const step = setup(true);
    step.page.isEncoderReady = false;
    await step.sending.runPlantUmlStep({ theme: "light", mode: "consent" });
    const waiting = setup(true);
    waiting.page.isEncoderReady = false;
    waiting.sending.holdPlantUml({ theme: "light", mode: "consent" });
    waiting.sending.runWaitingPlantUml();
    const pressed = setup(true);
    await pressed.sending.runPlantUmlStep({ theme: "light", mode: "placeholder" });
    pressed.page.isEncoderReady = false;
    for (const { press } of pressed.page.places) press?.();
    for (const { questions, page, shown } of [step, waiting, pressed]) expect([questions(), page.sent, shown()]).toEqual([0, [], failed]);
  });

  it("(e) should send only the diagrams of a full drawing when the libraries are there, and leave the one of an edit at [Render]", () => {
    const { page, sending, shown, questions } = setup(true);
    sending.holdPlantUml({ theme: "light", mode: "consent", keepRender: new Map([["light", new Set(["two"])]]) });
    expect([shown(), questions(), sending.sourcesHeldForRender()]).toEqual([["loading", "loading"], 0, new Map([["light", new Set(["two"])]])]);
    sending.runWaitingPlantUml();
    expect([questions(), page.sent, shown()]).toEqual([1, [["one", "light"]], ["sent", "[Render]"]]);
    expect(sending.sourcesHeldForRender()).toEqual(new Map([["light", new Set(["two"])]]));
  });

  it("(f) should never take a box that the document wrote for one of its own", () => {
    const { page, sending, shown, questions } = setup(true, []);
    page.places = [{ shows: "loading", code: "forged" }, { shows: "[Render]", code: "forged" }];
    sending.runWaitingPlantUml();
    sending.turnHeldPlantUmlToRender();
    expect([questions(), page.sent, shown(), sending.sourcesHeldForRender().size]).toEqual([0, [], ["loading", "[Render]"], 0]);
  });

  it("(g) should ask nothing for the document that is still on screen after another one came", async () => {
    const { page, sending, shown, questions } = setup(true);
    sending.holdPlantUml({ theme: "light", mode: "consent" });
    sending.noteShown(0);
    sending.runWaitingPlantUml();
    expect([questions(), page.sent, shown()]).toEqual([0, [], ["[Render]", "[Render]"]]);
    const next = setup(true);
    next.sending.noteShown(0);
    await next.sending.takePlantUmlStep("light", "consent");
    expect([next.questions(), next.page.sent, next.shown()]).toEqual([0, [], ["[Render]", "[Render]"]]);
  });

  it("(h) should tell the page of the step and of the answer, and start nothing by itself while there is a loader", async () => {
    const dispatchPage = vi.fn(() => Promise.resolve(false));
    const { sending, shown } = setup(true, ["one"], { dispatchPage });
    await sending.takePlantUmlStep("dark", "consent");
    expect(shown()).toEqual(["code"]);
    sending.runWaitingPlantUml();
    expect(dispatchPage.mock.calls).toEqual([["plantUmlStepReached", { theme: "dark", root: undefined, mode: "consent", keepRender: null }], ["waitingPlantUmlAnswered"]]);
  });

  it("(i) should fetch again, without a question, the diagrams that it sent only: at a step, after the wait and at a press (INV-02 (4))", async () => {
    const step = setup(true, ["one"]);
    await step.sending.runPlantUmlStep({ theme: "light", mode: "consent" });
    const waiting = setup(true, ["one"]);
    waiting.sending.holdPlantUml({ theme: "light", mode: "consent" });
    waiting.sending.runWaitingPlantUml();
    const pressed = setup(true, ["one"]);
    await pressed.sending.runPlantUmlStep({ theme: "light", mode: "placeholder" });
    expect(await pressed.sending.refetchDiagram(pressed.page.places[0], "svg")).toBeNull();
    pressed.page.places[0].press?.();
    for (const { page, drawing, sending, questions } of [step, waiting, pressed]) {
      const asked = questions();
      expect(await sending.refetchDiagram(page.places[0], "png")).toEqual({ picture: "one", format: "png" });
      expect(await sending.refetchDiagram({ shows: "sent", code: "forged" }, "svg")).toBeNull();
      expect([drawing.refetchDiagram.mock.calls.length, questions() - asked]).toEqual([1, 0]);
    }
  });

  it("(j) should be the only part that has a diagram sent or fetched again, and main.ts shall hand its method to the copy (INV-02 (3)-(5))", () => {
    const files = listFiles(resolve(dirname(fileURLToPath(import.meta.url)), "../js"), /\.ts$/);
    const callers = files.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/([\w)\]]+)!?\??\.(send|refetchDiagram)\(/g)].map(([, part, method]) => `${basename(file)} ${part}.${method}`));
    expect(callers.sort()).toEqual(["AskToSendDiagrams.ts _drawing.refetchDiagram", "AskToSendDiagrams.ts _drawing.send", "main.ts sending.refetchDiagram"]);
  });
});
