import { afterEach, describe, expect, it, vi } from "vitest";
import AskToLoadImages from "../js/classes/AskToLoadImages.ts";
import MarkdownTextOps from "../js/classes/MarkdownTextOps.ts";

const PLACEHOLDER = {};

/** Summary: The function shall return the consent with a user who gives this answer, and a page with these placeholders. */
function setup(answer: boolean, placeholders: object[] = [PLACEHOLDER]) {
  const question = { confirmImageLoading: vi.fn(() => answer) };
  const images = new AskToLoadImages(question);
  const page = { placeholders: vi.fn(() => placeholders), showImages: vi.fn() };
  return { question, images, page };
}

describe("AT-EIG-11 AskToLoadImages without a page (INV-19, INV-43)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("(a) should have the consent before the images come back", () => {
    const { images, page } = setup(true);
    page.showImages.mockImplementation(() => expect(images.isAllowed()).toBe(true));
    images.ask(page);
    expect(page.showImages).toHaveBeenCalledExactlyOnceWith([PLACEHOLDER]);
  });

  it("(b) should show and allow nothing on Cancel", () => {
    const { images, page } = setup(false);
    images.ask(page);
    expect([page.showImages.mock.calls.length, images.isAllowed()]).toEqual([0, false]);
  });

  it("(c) should not ask when no image waits", () => {
    const { question, images, page } = setup(true, []);
    images.ask(page);
    expect([question.confirmImageLoading.mock.calls.length, images.isAllowed()]).toEqual([0, false]);
  });

  it("(d) should end the consent when the two texts cannot be compared, and take no later answer for the next document", () => {
    const { images, page } = setup(true);
    images.ask(page);
    vi.spyOn(MarkdownTextOps, "isMostlyReplaced").mockImplementation(() => {
      throw new RangeError("no comparison");
    });
    expect(() => images.endConsentIfOtherText("a", "a")).toThrow(RangeError);
    expect(images.isAllowed()).toBe(false);
    images.ask(page); // Why: The blocks of the document before are still on screen.
    expect(images.isAllowed()).toBe(true);
    images.noteDocumentShown();
    expect(images.isAllowed()).toBe(false);
  });
});
