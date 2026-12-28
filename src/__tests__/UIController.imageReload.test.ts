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
import { CONFIG } from "../js/config.ts";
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

// Spec: INV-110 (2)(6)(8), INV-143.
it("AT-EIG-21 should reload pictures next to a launched document and keep the other folder waiting for consent", async () => {
  const name = "doc.md";
  const text = "<img src='pic.png' srcset='pic.png 1x, pic@2x.png 2x'>\n\n![up](../up.png)\n";
  const handle = fakeFileHandle({ name, content: [text] });
  app = await setupApp({ fileAccess: fakeFileAccess({ picker: Promise.resolve(handle) }) });
  await app.ui.receiveEarlyInput({
    kind: "drop",
    file: new File([text], name),
    handlePromise: null,
    launchPath: "C:\\work\\doc\\doc.md",
  });
  await settle();

  const src = "file:///C:/work/doc/pic.png";
  const large = "file:///C:/work/doc/pic@2x.png";
  expect(imageSources()).toEqual([src]);

  // Why: A document from the launcher gets a handle for Reload when it is saved.
  await app.ui.requestSaveAs();
  await settle();
  const ask = vi.mocked(window.confirm);
  ask.mockClear();

  app.elements.reloadBtn.click();
  await settle();
  const first = new URL(imageSources()[0] ?? "").searchParams.get("grsmd");
  expect(first).toMatch(/^\d+$/);
  expect(imageSources()).toEqual([`${src}?grsmd=${first}`]);

  keydown(document.body, "r");
  await settle();
  const second = new URL(imageSources()[0] ?? "").searchParams.get("grsmd");
  expect(second).toMatch(/^\d+$/);
  expect(second).not.toBe(first);
  expect(imageSources()).toEqual([`${src}?grsmd=${second}`]);

  const img = app.elements.preview.querySelector<HTMLImageElement>("img")!;
  expect(img.getAttribute("srcset")).toBe(`${src}?grsmd=${second} 1x, ${large}?grsmd=${second} 2x`);
  const held = app.markdownRenderer.placeholders.placeholders();
  expect(held).toHaveLength(1);
  expect(held[0].textContent).toBe(CONFIG.messages.otherFolderImage.placeholder("up", "C:\\work"));
  expect(app.markdownRenderer.placeholders.addressesOf(held[0])).toEqual(["../up.png"]);
  expect(ask).not.toHaveBeenCalled();
  expect(app.elements.editor.value).toBe(text);

  img.dispatchEvent(new Event("error"));
  expect(img.getAttribute("src")).toBe(src);
  expect(img.getAttribute("srcset")).toBe(`${src} 1x, ${large} 2x`);
  const write = vi.spyOn(img, "setAttribute");
  img.dispatchEvent(new Event("error"));
  expect(write).not.toHaveBeenCalled();
});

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
    expect(app.drawing.body.getBody()).toBe(DOC);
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
    expect(app.drawing.body.getBody()).not.toContain("grsmd");
    expect(app.elements.editor.value).not.toContain("grsmd");
  });
});
