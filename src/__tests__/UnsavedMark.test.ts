import { describe, it, expect } from "vitest";
import DocumentLocation from "../js/classes/DocumentLocation.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import UnsavedMark from "../js/classes/UnsavedMark.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import { createSavingDocuments } from "./helpers/uiMocks.ts";

// Spec: INV-21, INV-22, INV-50.
// Why: A question that leaves out one kind of text lets the user lose that text without a word, so every kind is tested with and without every other.

type Expected = { isOpen: boolean; isUnsaved: boolean; hasTextToLose: boolean };

const TEXT = "# Text\n";
const BLANK = " \n\t\n";
const SAVED = { isOpen: true, isUnsaved: false, hasTextToLose: false };
const UNSAVED = { isOpen: true, isUnsaved: true, hasTextToLose: true };

/** Summary: Each row shall hold a document (the body as opened, the body now, whether a file holds it) or null for none, and what the two questions answer of it. */
const DOCUMENTS: [string, { opened: string; now: string; isInFile: boolean } | null, Expected][] = [
  ["no document", null, { isOpen: false, isUnsaved: false, hasTextToLose: false }],
  ["a file as saved", { opened: TEXT, now: TEXT, isInFile: true }, SAVED],
  ["a blank file as saved", { opened: BLANK, now: BLANK, isInFile: true }, SAVED],
  ["a file with a changed body", { opened: TEXT, now: "# Changed\n", isInFile: true }, UNSAVED],
  ["a file that was emptied", { opened: TEXT, now: "", isInFile: true }, UNSAVED],
  ["a text that no file holds", { opened: TEXT, now: TEXT, isInFile: false }, { isOpen: true, isUnsaved: false, hasTextToLose: true }],
  ["a blank text that no file holds", { opened: BLANK, now: BLANK, isInFile: false }, SAVED],
  ["a changed text that no file holds", { opened: TEXT, now: "# Changed\n", isInFile: false }, UNSAVED],
  ["a text that no file holds and that was emptied", { opened: TEXT, now: "", isInFile: false }, UNSAVED],
];
const NO_YES = [false, true];
const OTHERS = NO_YES.flatMap((code) => NO_YES.flatMap((block) => NO_YES.flatMap((top) => NO_YES.map((unopened) => ({ code, block, top, unopened })))));

/** Summary: The function shall return the part that answers the two questions, over a real Markdown document and told answers of the other parts. */
function partOver(open: (typeof DOCUMENTS)[number][1], { code, block, top, unopened }: (typeof OTHERS)[number], askedAs: boolean[] = []) {
  const { documents } = createSavingDocuments(fakeFileAccess());
  if (open) {
    const { session } = documents.documentOfPaste(open.opened);
    documents.takeDocument({ session, location: open.isInFile ? new DocumentLocation("doc.md", fakeFileHandle()) : null });
  }
  return new UnsavedMark({
    turn: new EventTurn(),
    documents,
    drawing: { body: { getBody: () => open?.now ?? TEXT } },
    editCodeText: { isUnsaved: (isTyping = false) => (askedAs.push(isTyping), code) },
    blockEdit: { hasUncommittedChange: () => block },
    topEditor: { isChangedSinceRender: () => top, hasUnopenedText: () => unopened },
  } as unknown as ConstructorParameters<typeof UnsavedMark>[0]);
}

describe("AT-TTL text to lose", () => {
  it.each(DOCUMENTS)("AT-TTL-01 (INV-21, INV-22, INV-50) should tell unsaved and text to lose for %s, with and without every other kind of text", (_name, open, expected) => {
    expect(OTHERS).toHaveLength(16);
    for (const others of OTHERS) {
      const part = partOver(open, others);
      const isUnsaved = expected.isUnsaved || others.code || (expected.isOpen && (others.block || others.top));
      expect({ ...others, isUnsaved: part.isDirty() }).toEqual({ ...others, isUnsaved });
      expect({ ...others, hasTextToLose: part.hasTextToLose() }).toEqual({ ...others, hasTextToLose: isUnsaved || expected.hasTextToLose || others.unopened });
    }
  });

  it("AT-TTL-02 (SC-27) should pass on that a key was typed for the mark only, so that the question before a loss compares the texts", () => {
    const askedAs: boolean[] = [];
    const part = partOver(null, { code: false, block: false, top: false, unopened: false }, askedAs);
    part.isDirty(true);
    part.isDirty();
    part.hasTextToLose();
    expect(askedAs).toEqual([true, false, false]);
  });
});
