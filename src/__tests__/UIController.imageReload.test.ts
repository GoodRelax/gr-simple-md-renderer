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
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type DocumentSession from "../js/classes/DocumentSession.ts";

const IMAGE = "https://example.com/pic.png";
const DOC = `# Title\n\n![pic](${IMAGE})\n\nSee ![icon](https://example.com/icon.png?v=1) here.\n`;
const MARKED = /^https:\/\/example\.com\/pic\.png\?grsmd=(\d+)$/;

let app: TestApp;

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
});

/**
 * Spec: INV-110.
 * Why: A .md file is dropped with a fake handle, so that Reload reads the handle.
 */
async function dropMd(text: string, name = "doc.md") {
  const handle = fakeFileHandle({ name, content: [text] });
  document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 }), handle));
  await settle();
  return handle;
}

/**
 * Spec: INV-19.
 * Why: The first placeholder is clicked (confirm answers OK) and the src of every image is returned.
 */
function consentAndReadSources() {
  (app.elements.preview.querySelector(".external-image-placeholder") as HTMLElement)?.click();
  return imageSources();
}

const imageSources = () => [...app.elements.preview.querySelectorAll("img")].map((img) => img.getAttribute("src"));

async function reload() {
  await app.ui.reloadDocument();
  await settle();
}

describe("AT-UI-111 Reload loads external images again (INV-110)", () => {
  // Spec: INV-110 (1)(2)(6).
  it("(a) should mark the image URLs on Reload, and keep the URLs as written in the document text, #editor and the saved body", async () => {
    app = await setupApp();
    await dropMd(DOC);
    expect(consentAndReadSources()).toEqual([IMAGE, "https://example.com/icon.png?v=1"]);

    await reload();
    const [pic, icon] = imageSources();
    const mark = MARKED.exec(pic as string)?.[1];
    expect(mark).toBeDefined();
    expect(icon).toBe(`https://example.com/icon.png?v=1&grsmd=${mark}`);
    expect(app.orchestrator.getBody()).toBe(DOC);
    expect(app.elements.editor.value).toBe(DOC);
    expect((app.ui.documents.session as DocumentSession).getBaselineBodyText()).not.toContain("grsmd");
  });

  // Spec: INV-110 (1)(5).
  it("(b) should keep the mark of the Reload over a theme switch and a block commit, and make a new one on a second Reload", async () => {
    app = await setupApp();
    await dropMd(DOC);
    consentAndReadSources();
    await reload();
    const first = imageSources()[0] as string;

    keydown(document.body, "d");
    await settle();
    expect(imageSources()[0]).toBe(first);

    keydown(document.body, "e");
    const { el } = app.block((b) => b.type === "paragraph" && b.raw.startsWith("See"));
    tap(el.firstElementChild as HTMLElement);
    const ta = app.blockEditor();
    expect(ta.value).toBe("See ![icon](https://example.com/icon.png?v=1) here.");
    ta.value = "See ![icon](https://example.com/icon.png?v=2) here.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    pointer(document.body, "pointerdown");
    pointer(document.body, "pointerup");
    await settle();
    const mark = (MARKED.exec(first) as RegExpExecArray)[1];
    expect(imageSources()).toEqual([first, `https://example.com/icon.png?v=2&grsmd=${mark}`]);

    await reload();
    expect(imageSources()[0]).toMatch(MARKED);
    expect(imageSources()[0]).not.toBe(first);
  });

  // Spec: INV-110 (1).
  it("(c) should put the mark on an image whose consent is given after a Reload", async () => {
    app = await setupApp();
    await dropMd(DOC);
    await reload();
    expect(imageSources()).toEqual([]);
    expect(consentAndReadSources()[0]).toMatch(MARKED);
  });

  // Spec: INV-110 (5).
  it("(d) should load images as written on opening another .md, Clear and a paste", async () => {
    app = await setupApp();
    await dropMd(DOC);
    consentAndReadSources();
    await reload();

    await dropMd(DOC, "other.md");
    expect(consentAndReadSources()[0]).toBe(IMAGE);

    await reload();
    app.elements.clearBtn.click();
    app.elements.editor.value = DOC;
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    await app.ui.renderWithTheme("light");
    await settle();
    expect(consentAndReadSources()[0]).toBe(IMAGE);
  });

  // Spec: INV-110 (5)(6), INV-62.
  it("(f) should keep the mark of a table cell image when another cell is committed, and keep the URL as written in the cell, the table source and #editor", async () => {
    const table = `# T

| A | B |
| --- | --- |
| ![i](${IMAGE}) | y |
`;
    app = await setupApp();
    await dropMd(table);
    consentAndReadSources();
    await reload();
    const marked = imageSources()[0];
    expect(marked).toMatch(MARKED);

    keydown(document.body, "e");
    const cells = () => (app.elements.preview.querySelector("table") as HTMLTableElement).rows[1].cells;
    tap(cells()[0]);
    const imageCell = app.elements.preview.querySelector(".grsmd-cell-editing") as Element;
    expect(imageCell.textContent).toBe(`![i](${IMAGE})`);
    keydown(imageCell, "Tab");
    const other = app.elements.preview.querySelector(".grsmd-cell-editing") as Element;
    expect(other).toBe(cells()[1]);
    other.textContent = "z";
    other.dispatchEvent(new Event("input", { bubbles: true }));
    keydown(other, "Escape");
    await settle();

    const tableRaw = app.block((b) => b.type === "table").block.raw;
    expect(tableRaw).toContain(`| ![i](${IMAGE}) `);
    expect(tableRaw).toMatch(/\| z +\|$/m);
    expect(tableRaw).not.toContain("grsmd");
    expect(imageSources()).toEqual([marked]);
    expect(app.orchestrator.getBody()).not.toContain("grsmd");
    expect(app.elements.editor.value).not.toContain("grsmd");
  });
});
