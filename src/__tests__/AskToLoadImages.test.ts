import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import AskToLoadImages from "../js/classes/AskToLoadImages.ts";
import MarkdownTextOps from "../js/classes/MarkdownTextOps.ts";
import { listFiles } from "./helpers/listFiles.ts";

const PLACEHOLDER = {};
const WEB = ["https://web.example/a.png"];

/** Summary: The function shall return the consent with a user who gives this answer, and a page with these placeholders. */
function setup(answer: boolean, placeholders: object[] = [PLACEHOLDER], held = new Map<object, string[]>([[PLACEHOLDER, WEB]])) {
  const question = { confirmImageLoading: vi.fn(() => answer) };
  const images = new AskToLoadImages(question);
  const page = { placeholders: vi.fn(() => placeholders), addressesOf: vi.fn((placeholder: object) => held.get(placeholder) ?? null), showImages: vi.fn() };
  return { question, images, page };
}

describe("AT-EIG-11 AskToLoadImages without a page (INV-19, INV-43)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("(a) should have the consent before the images come back", () => {
    const { images, page } = setup(true);
    page.showImages.mockImplementation(() => expect(images.isAllowed(WEB)).toBe(true));
    images.ask(page, PLACEHOLDER);
    expect(page.showImages).toHaveBeenCalledExactlyOnceWith([PLACEHOLDER]);
  });

  it("(b) should show and allow nothing on Cancel", () => {
    const { images, page } = setup(false);
    images.ask(page, PLACEHOLDER);
    expect([page.showImages.mock.calls, images.isAllowed(WEB)]).toEqual([[[[]]], false]);
  });

  it("(c) should not ask when no image waits", () => {
    const { question, images, page } = setup(true, []);
    images.ask(page, PLACEHOLDER);
    expect([question.confirmImageLoading.mock.calls.length, images.isAllowed(WEB)]).toEqual([0, false]);
  });

  it("(d) should end the consent when the two texts cannot be compared, and take no later answer for the next document", () => {
    const { images, page } = setup(true);
    images.ask(page, PLACEHOLDER);
    vi.spyOn(MarkdownTextOps, "isMostlyReplaced").mockImplementation(() => {
      throw new RangeError("no comparison");
    });
    expect(() => images.endConsentIfOtherText("a", "a")).toThrow(RangeError);
    expect(images.isAllowed(WEB)).toBe(false);
    images.ask(page, PLACEHOLDER); // Why: The blocks of the document before are still on screen.
    expect(images.isAllowed(WEB)).toBe(true);
    images.noteDocumentShown();
    expect(images.isAllowed(WEB)).toBe(false);
  });

  it("(e) should be ended by the parts that change the document only, so that an edit, an Undo and a Reload keep the consent", () => {
    const files = listFiles(resolve(dirname(fileURLToPath(import.meta.url)), "../js"), /\.ts$/);
    const callers = files.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/\.(endConsent(?:IfOtherText)?)\(/g)].map(([, method]) => `${basename(file)} ${method}`));
    expect(callers.sort()).toEqual(["AskToLoadImages.ts endConsent", "DocumentOpening.ts endConsent", "SwitchViewKind.ts endConsent", "TopEditor.ts endConsentIfOtherText"]);
  });

  // Spec: INV-143.
  describe("AT-EIG-14 the folder of the document, without a page (INV-143)", () => {
    const [NEAR, UP] = [["a.png", "images/b.png"], ["../up.png"]];
    const [WAITS_WEB, WAITS_UP, WAITS_BOTH, OWN] = [{ name: "web" }, { name: "up" }, { name: "both" }, { name: "own" }];
    const HELD = new Map<object, string[]>([[WAITS_WEB, WEB], [WAITS_UP, UP], [WAITS_BOTH, [...UP, ...WEB]]]);

    /** Summary: The function shall return the parts with a document of C:\\work\\doc on screen, and a user who gives these answers in turn. */
    function shown(answers: boolean[]) {
      const parts = setup(false, [...HELD.keys(), OWN], HELD);
      for (const answer of answers) parts.question.confirmImageLoading.mockImplementationOnce(() => answer);
      parts.images.endConsent("C:\\work\\doc\\plan.md");
      parts.images.noteDocumentShown();
      return parts;
    }
    const allowed = ({ images }: ReturnType<typeof shown>) => [NEAR, UP, WEB].map((addresses) => images.isAllowed(addresses));

    it("(a) should allow the folder of the document and below it without a question, and nothing else", () => {
      const parts = shown([]);
      expect(allowed(parts)).toEqual([true, false, false]);
      expect(parts.images.isAllowed([...NEAR, ...WEB])).toBe(false);
      expect(parts.question.confirmImageLoading).not.toHaveBeenCalled();
      expect(parts.images.pictureOf("a.png")).toEqual({ place: "inside", address: "file:///C:/work/doc/a.png" });
    });

    it.each([
      ["other folders, OK", WAITS_UP, [true], ["otherFolder"], [WAITS_UP], [true, true, false]],
      ["other sites, OK", WAITS_WEB, [true], ["elsewhere"], [WAITS_WEB], [true, false, true]],
      ["both, OK and OK", WAITS_BOTH, [true, true], ["otherFolder", "elsewhere"], [WAITS_WEB, WAITS_UP, WAITS_BOTH], [true, true, true]],
      ["both, OK and Cancel", WAITS_BOTH, [true, false], ["otherFolder", "elsewhere"], [WAITS_UP], [true, true, false]],
      ["both, Cancel", WAITS_BOTH, [false], ["otherFolder"], [], [true, false, false]],
      ["a placeholder that holds no image, OK", OWN, [true], ["elsewhere"], [WAITS_WEB], [true, false, true]],
    ])("(b) should ask for the places that the pressed placeholder waits for, and show what waits for nothing more (%s)", (_name, pressed, answers, asked, back, after) => {
      const parts = shown(answers);
      parts.images.ask(parts.page, pressed);
      expect(parts.question.confirmImageLoading.mock.calls).toEqual(asked.map((place) => [place]));
      expect(parts.page.showImages).toHaveBeenCalledExactlyOnceWith(back);
      expect(allowed(parts)).toEqual(after);
    });

    it("(c) should keep the folder until the blocks of the next document are there, and use neither the folder nor a consent after that", () => {
      const parts = shown([true, true]);
      parts.images.ask(parts.page, WAITS_BOTH);
      parts.images.endConsent();
      expect(allowed(parts)).toEqual([true, false, false]);
      parts.images.noteDocumentShown();
      expect(allowed(parts)).toEqual([false, false, false]);
    });

    it("(d) should forget the folder when another text takes the place of the document", () => {
      const parts = shown([]);
      parts.images.endConsentIfOtherText("one two three", "one two three four");
      parts.images.noteDocumentShown();
      expect(allowed(parts)).toEqual([true, false, false]);
      parts.images.endConsentIfOtherText("a".repeat(500), "b".repeat(500));
      parts.images.noteDocumentShown();
      expect(allowed(parts)).toEqual([false, false, false]);
    });
  });
});
