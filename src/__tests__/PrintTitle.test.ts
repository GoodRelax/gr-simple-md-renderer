import { describe, it, expect } from "vitest";
import PrintTitle from "../js/classes/PrintTitle.ts";

// Spec: INV-116, AT-PTT-01.

const OWN = "GR Simple Markdown (GRSMD)";

/** Summary: The function shall make the class on a window and a document of its own, and return them with the print events. */
function setup(name: string | null, title = OWN) {
  const win = new EventTarget();
  const doc = document.implementation.createHTMLDocument(title);
  const file = { name };
  new PrintTitle(win as unknown as Window, doc, () => file.name);
  return { win, doc, file, start: () => win.dispatchEvent(new Event("beforeprint")), end: () => win.dispatchEvent(new Event("afterprint")) };
}

describe("PrintTitle (INV-116)", () => {
  it.each([
    ["notes.md", "notes"],
    ["my.long.name.markdown", "my.long.name"],
    ["README", "README"],
    [".gitignore", ".gitignore"],
  ])("AT-PTT-01 should name the PDF of %s %s, and give the title back after the print", (name, printed) => {
    const t = setup(name);
    t.start();
    expect(t.doc.title).toBe(printed);
    t.end();
    expect(t.doc.title).toBe(OWN);
  });

  it.each([null, ""])("AT-PTT-02 should leave the title as it is when the document has no file name (%j)", (name) => {
    const t = setup(name);
    t.start();
    expect(t.doc.title).toBe(OWN);
    t.end();
    expect(t.doc.title).toBe(OWN);
  });

  it("AT-PTT-03 should give back the unsaved mark with the title (INV-50)", () => {
    const t = setup("notes.md", `* ${OWN}`);
    t.start();
    expect(t.doc.title).toBe("notes");
    t.end();
    expect(t.doc.title).toBe(`* ${OWN}`);
  });

  it("AT-PTT-04 should keep a title that the page got while the print window was open", () => {
    const t = setup("notes.md", `* ${OWN}`);
    t.start();
    t.doc.title = OWN;
    t.end();
    expect(t.doc.title).toBe(OWN);
  });

  it.each(["pointerdown", "keydown"])("AT-PTT-06 (INV-116 (2)) should give the title back at the next %s when the browser does not tell the end of the print", (type) => {
    const t = setup("notes.md");
    t.start();
    t.win.dispatchEvent(new Event(type));
    expect(t.doc.title).toBe(OWN);
  });

  it("AT-PTT-05 should give the title back after two prints that start before one ends, and for a name with two spaces", () => {
    const t = setup("a  b.md");
    t.start();
    t.file.name = "c.md";
    t.start();
    expect(t.doc.title).toBe("c");
    t.end();
    expect(t.doc.title).toBe(OWN);
  });
});
