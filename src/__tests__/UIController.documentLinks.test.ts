import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => ({
  ...(await vi.importActual("../js/utils.ts")),
  applyTheme: vi.fn(),
  showToast: vi.fn(),
  waitForDOMStability: vi.fn().mockResolvedValue(true),
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { CONFIG } from "../js/config.ts";
import { showToast } from "../js/utils.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { tap } from "./helpers/editDom.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { Mock } from "vitest";
import { anchorOfLink, isRelativeLink, linkedFileName } from "../js/linkAddresses.ts";
import { alertLinkedDocument } from "../js/documentNotices.ts";
import { canCloseTab } from "../js/domLinkedFiles.ts";
import OpenLinkedDocument from "../js/classes/OpenLinkedDocument.ts";
import type { FileReference } from "../js/fileReference.ts";
import { deferred, fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";

// Spec: INV-124, INV-125, INV-126.

const WEB = "https://example.org/app/index.html";
const FILE = "file:///C:/Temp/grsmd-launch-1.html";
const { notOpened } = CONFIG.messages.link;

describe("the rules of a link address (INV-124)", () => {
  it.each([
    ["b.md"], ["./b.md"], ["../a/b.md"], ["/a.md"], ["b.md#part"], ["?q=1"], [""], [" b.md"], ["www.example.com"], ["\\a.md"],
    ["\u00a0#x"], // Why: The browser reads a no-break space as part of the address, so the press would leave the page.
  ])("AT-LNK-01a should take %j as a relative link on the web and on a file: page", (href) => {
    expect(isRelativeLink(href, WEB)).toBe(true);
    expect(isRelativeLink(href, FILE)).toBe(true);
  });

  it.each([
    ["#part"], [" #part"], ["\n#part"], ["#"], ["https://example.com/b.md"], ["HTTP://example.com"], ["https://example.org/app/b.md"], ["mailto:a@example.com"], ["tel:1"], ["http://["],
  ])("AT-LNK-01b should not take %j as a relative link", (href) => {
    expect(isRelativeLink(href, WEB)).toBe(false);
    expect(isRelativeLink(href, FILE)).toBe(false);
  });

  it("AT-LNK-01c should take //host/x as another site on the web, and as a folder of the network on a file: page", () => {
    expect(isRelativeLink("//example.com/b.md", WEB)).toBe(false);
    expect(isRelativeLink("//example.org/b.md", WEB)).toBe(true);
    expect(isRelativeLink("//example.com/b.md", FILE)).toBe(true);
  });

  it("AT-LNK-01d should take an address that only looks absolute (https:b.md on an https page) as relative", () => {
    expect(isRelativeLink("https:b.md", WEB)).toBe(true);
    expect(isRelativeLink("https:b.md", FILE)).toBe(false);
  });

  it.each([[WEB], [FILE]])("AT-LNK-01e (INV-126) should take the whole address of the page %s with a # as a place in the document", (page) => {
    expect(["#a", `${page}#a`, ` ${page}#`].map((href) => anchorOfLink(href, `${page}#b`))).toEqual(["#a", "#a", "#"]);
    expect([page, `${page}?q#a`, "b.md#a", "https://example.com/#a", "http://["].map((href) => anchorOfLink(href, page))).toEqual([null, null, null, null, null]);
  });

  it.each([
    ["docs/b%20c.md?x#part", "b c.md"],
    ["docs\\b.md", "b.md"],
    ["docs/", "docs"],
    ["%E3%83%A1.md", "\u30e1.md"],
    ["100%.md", "100%.md"],
    ["a%0Ab%E2%80%AE.md", "ab.md"],
    ["", ""], ["..", ""], ["../", ""], ["?q", ""], ["/", ""],
  ])("AT-LNK-02 should give as the name of %j %j", (href, name) => {
    expect(linkedFileName(href)).toBe(name);
  });
});

describe("a press on a link of the document (INV-124)", () => {
  let app: TestApp;
  let alertSpy: Mock;

  beforeEach(() => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {}) as unknown as Mock;
  });
  afterEach(() => {
    app?.teardown();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function open(markdown: string, options = {}) {
    app = await setupApp(options);
    document.dispatchEvent(dropEvent(new File([markdown], "t.md", { lastModified: 1 })));
    await settle();
  }

  /** Summary: The function shall press the first element of the selector and return true when the app took the press, so that the page stays. */
  function press(selector: string, init: MouseEventInit = {}, type = "click") {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
    // Why: jsdom logs "not implemented" for a navigation, so a listener after the app's keeps what the app decided and then stops it.
    let taken = false;
    const last = (e: Event) => {
      taken = e.defaultPrevented;
      e.preventDefault();
    };
    window.addEventListener(type, last, { once: true });
    (app.preview.querySelector(selector) as Element).dispatchEvent(event);
    return taken;
  }

  it.each([
    ["a click", {}, "click"],
    ["Ctrl+click", { ctrlKey: true }, "click"],
    ["Shift+click", { shiftKey: true }, "click"],
    ["a middle click", { button: 1 }, "auxclick"],
  ])("AT-LNK-03 should stay on the page and show one alert that names the file for %s on a relative link", async (_label, init, type) => {
    await open("[**b**](docs/b%20c.md)\n");
    const before = app.preview.innerHTML;
    expect(press("a strong", init, type)).toBe(true);
    expect(alertSpy.mock.calls).toEqual([[notOpened("b c.md")]]);
    expect(app.preview.innerHTML).toBe(before);
  });

  it("AT-LNK-04 should say the name twice in the alert, and say \"this link\" and \"the file\" for an address without a name (as the owner ruled, KD8)", async () => {
    await open("[x]()\n");
    expect(press("a")).toBe(true);
    expect(alertSpy.mock.calls).toEqual([[notOpened("")]]);
    expect(notOpened("b.md")).toBe("GRSMD can't open b.md from a link. Open b.md in GRSMD directly.");
    expect(notOpened("")).toBe("GRSMD can't open this link. Open the file in GRSMD directly.");
  });

  it.each([["https://example.com/b.md"], ["mailto:a@example.com"]])("AT-LNK-05 should leave a press on %s to the browser, as before", async (href) => {
    await open(`[x](${href})\n`);
    expect(press("a")).toBe(false);
    expect(press("a", { button: 1 }, "auxclick")).toBe(false);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("AT-LNK-05b (INV-126, INV-140 (4)) should not leave to the browser a link that names a place with the whole address of the page", async () => {
    await open(`[x](${window.location.href.split("#")[0]}#saveBtn)\n`);
    expect(press("a")).toBe(true);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  /** Spec: INV-124, INV-149. @purity non-pure */
  function pressWithMouse(selector: string, init: MouseEventInit = {}, type = "click") {
    const target = app.preview.querySelector(selector) as Element;
    const event = { bubbles: true, cancelable: true, clientX: 10, clientY: 10, ...init };
    const point = { ...event, pointerId: 1, pointerType: "mouse" };
    const pointerDown = new PointerEvent("pointerdown", point);
    const mouseDown = new MouseEvent("mousedown", event);
    target.dispatchEvent(pointerDown);
    if (!pointerDown.defaultPrevented) target.dispatchEvent(mouseDown);
    target.dispatchEvent(new PointerEvent("pointerup", point));
    expect(press(selector, { ...init, detail: 1 }, type)).toBe(true);
    return pointerDown.defaultPrevented || mouseDown.defaultPrevented;
  }

  /** Summary: The function shall open the document with the Index and return the spy of its jumps. */
  async function openForJumps(markdown: string) {
    await open(markdown, { withIndex: true });
    return vi.spyOn(app.index.scrollMemento, "scrollTargetTo").mockImplementation(() => {});
  }

  it.each([
    ["a click", {}, "click"],
    ["Ctrl+click", { ctrlKey: true }, "click"],
    ["a middle click", { button: 1 }, "auxclick"],
  ])("AT-LNK-28 should go to the heading as the Index does for %s on a link to it, and keep the address and the history (INV-126 (3)(4))", async (_label, init, type) => {
    const jump = await openForJumps("[x](#chapter-2)\n\n## Chapter 2\n");
    const before = [window.location.href, window.history.length];
    expect(press("a", init, type)).toBe(true);
    const heading = app.preview.querySelector("h2");
    app.index.show();
    (app.indexPanel.querySelector(".index-entry") as HTMLElement).click();
    expect(jump.mock.calls).toEqual([[heading, 8], [heading, 8]]);
    expect([window.location.href, window.history.length]).toEqual(before);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("AT-LNK-29 should move nothing and say nothing for a link to a place that the document does not have", async () => {
    const jump = await openForJumps("[x](#nowhere)\n\n## Chapter 2\n");
    vi.mocked(showToast).mockClear();
    expect(press("a")).toBe(true);
    expect(jump).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it("AT-LNK-30 should go to the heading for a link in a drawn diagram too", async () => {
    const jump = await openForJumps('<div><svg><a xlink:href="#far"><rect width="9" height="9"/></a></svg></div>\n\n## Far\n');
    app.preview.querySelector("svg")?.parentElement?.classList.add("mermaid"); // Why: GRSMD gives the class to the box of a diagram, and a document cannot write it (INV-140 (5)).
    expect(press("svg rect")).toBe(true);
    expect(jump.mock.calls).toEqual([[app.preview.querySelector("h2"), 8]]);
  });

  it("AT-LNK-31 should leave the open block and its text as they are when a link is pressed while the block is open (Enter on the link: no press outside)", async () => {
    const jump = await openForJumps("[x](#far)\n\npara\n\n## Far\n");
    app.ui.toggleEditPalette();
    tap(app.block((b) => b.raw.startsWith("para")).el.firstElementChild as HTMLElement);
    const editor = app.blockEditor();
    editor.value = "EDITED";
    expect(press("a")).toBe(true);
    expect(jump).toHaveBeenCalledTimes(1);
    expect(app.blockEditor()).toBe(editor);
    expect(editor.value).toBe("EDITED");
  });

  it("AT-LNK-34 should hand the block jumped to by a link, the Index or Find to a render still to come, as the block to keep in place (INV-46, INV-77 (3), INV-80 (4))", async () => {
    await open("[x](#far)\n\npara\n\n## Far\n\nNEEDLE **bold**\n", { withIndex: true, withSearch: true });
    // Why: jsdom's Range has no boxes, and Find goes to a range.
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => new DOMRect();
    const retarget = vi.spyOn(app.drawing.place, "retargetPendingAnchor");
    const idOf = (text: string) => app.block((b) => b.raw.startsWith(text)).block.id;
    press("a");
    app.index.show();
    (app.indexPanel.querySelector(".index-entry") as HTMLElement).click();
    app.search.open();
    app.searchEl.input.value = "NEEDLE";
    app.searchEl.next.click();
    await settle();
    await vi.waitFor(() => expect(retarget.mock.calls.map(([id]) => [id])).toEqual([[idOf("## Far")], [idOf("## Far")], [idOf("NEEDLE")]]));
    app.drawing.place.keepJump(document.body);
    expect(retarget).toHaveBeenCalledTimes(3);
    delete (Range.prototype as Partial<Range>).getClientRects;
    delete (Range.prototype as Partial<Range>).getBoundingClientRect;
  });

  it("AT-LNK-06 should do nothing on a right click and on a press beside a link", async () => {
    await open("[x](b.md) text\n\npara\n");
    expect(press("a", { button: 2 }, "auxclick")).toBe(false);
    expect(press("p + p, .md-block + .md-block p")).toBe(false);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("AT-LNK-07 should count a link in an SVG and an image map of the document too", async () => {
    await open('<svg><a xlink:href="pic.svg"><rect width="9" height="9"/></a></svg>\n\n<map name="m"><area href="area.md"></map>\n');
    expect(press("svg rect")).toBe(true);
    expect(press("area")).toBe(true);
    expect(alertSpy.mock.calls).toEqual([[notOpened("pic.svg")], [notOpened("area.md")]]);
  });

  it.each([["click", 0], ["auxclick", 1]] as const)("AT-LNK-08 should ask for image consent only on %s inside a relative link (INV-19)", async (type, button) => {
    const openLink = vi.fn(async (_href: string) => {});
    await open("[![badge](https://example.com/i.png)](b.md)\n", { openLink });
    expect(press(".external-image-placeholder", { button }, type)).toBe(true);
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(openLink).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it.each([["b.md"], ["#a"]])("AT-LNK-09 should only move the caret on a press on a link to %s in an open table cell", async (address) => {
    await open(`| a |\n|---|\n| [x](${address}) |\n`);
    const link = app.preview.querySelector("td a") as HTMLElement;
    Object.defineProperty(link, "isContentEditable", { value: true }); // Why: jsdom has no isContentEditable.
    expect(press("td a")).toBe(false);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("AT-LNK-10 should keep unsaved changes and edit mode, and ask nothing about leaving the page", async () => {
    await open("[x](b.md)\n\npara\n");
    app.ui.toggleEditPalette();
    await app.drawing.editing.replaceBody("[x](b.md)\n\nEDITED\n", 0);
    await settle();
    expect(document.title.startsWith(CONFIG.edit.titleUnsavedPrefix)).toBe(true);
    expect(press("a")).toBe(true);
    expect(app.drawing.body.getBody()).toContain("EDITED");
    expect(document.title.startsWith(CONFIG.edit.titleUnsavedPrefix)).toBe(true);
    expect(app.ui.palette.isShown()).toBe(true);
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it.each([
    ["click", {}],
    ["click", { ctrlKey: true }],
    ["click", { metaKey: true }],
    ["click", { shiftKey: true }],
    ["click", { detail: 0 }],
    ["auxclick", { button: 1 }],
  ] as const)("AT-LKD-129 should give a relative link to the use case on %s", async (type, init) => {
    const openLink = vi.fn(async (_href: string) => {});
    await open("[b](docs/b.md?raw=1#far)\n", { openLink });
    expect(press("a", init, type)).toBe(true);
    expect(openLink.mock.calls).toEqual([["docs/b.md?raw=1#far"]]);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("AT-LKD-130 should keep the open editor and unsaved text through a mouse press on a linked document", async () => {
    vi.stubGlobal("showDirectoryPicker", vi.fn());
    const openLink = vi.fn(async (_href: string) => {});
    await open("[b](b.md)\n\npara\n", { openLink });
    app.ui.toggleEditPalette();
    tap(app.block((b) => b.raw.startsWith("para")).el.firstElementChild as HTMLElement);
    const editor = app.blockEditor();
    editor.value = "EDITED";
    const link = app.preview.querySelector("a") as HTMLElement;
    const top = app.preview.scrollTop;
    tap(link);
    expect(press("a", { detail: 1 })).toBe(true);
    await settle();
    expect(openLink.mock.calls).toEqual([["b.md"]]);
    expect(app.blockEditor()).toBe(editor);
    expect(editor.value).toBe("EDITED");
    expect(app.preview.scrollTop).toBe(top);
  });

  it.each([
    ["click", { detail: 1 }, "click"],
    ["Ctrl+click", { detail: 1, ctrlKey: true }, "click"],
    ["Shift+click", { detail: 1, shiftKey: true }, "click"],
    ["middle click", { detail: 1, button: 1 }, "auxclick"],
    ["Enter", { detail: 0 }, "click"],
  ] as const)("AT-LKD-142 should keep the open paragraph and its typed text on %s without a folder picker", async (_way, init, type) => {
    vi.stubGlobal("showDirectoryPicker", undefined);
    const markdown = "[**b**](docs/b%20c.md#part)\n\npara\n";
    await open(markdown);
    app.ui.toggleEditPalette();
    tap(app.block((b) => b.raw.startsWith("para")).el.firstElementChild as HTMLElement);
    const editor = app.blockEditor();
    editor.value = "EDITED";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    app.preview.scrollTop = 37;

    if (init.detail === 0) {
      app.preview.querySelector("a")?.focus();
      expect(press("a strong", init, type)).toBe(true);
    } else {
      expect(pressWithMouse("a strong", init, type)).toBe(true);
    }

    await settle();
    expect(alertSpy.mock.calls).toEqual([[notOpened("b c.md")]]);
    expect(app.blockEditor()).toBe(editor);
    expect(editor.value).toBe("EDITED");
    expect(app.drawing.body.getBody()).toBe(markdown);
    expect(document.title.startsWith(CONFIG.edit.titleUnsavedPrefix)).toBe(true);
    expect(app.ui.palette.isShown()).toBe(true);
    expect(app.preview.scrollTop).toBe(37);
  });

  it.each(["cell", "gap"])("AT-LKD-143 should keep the open %s editor on a relative link in a diagram", async (kind) => {
    vi.stubGlobal("showDirectoryPicker", undefined);
    const markdown = '<div><svg><a xlink:href="b.md"><rect width="9" height="9"/></a></svg></div>\n\n| A |\n|---|\n| x |\n';
    await open(markdown);
    // Why: A diagram wrapper is normally marked by the renderer.
    app.preview.querySelector("svg")?.parentElement?.classList.add("mermaid");
    app.ui.toggleEditPalette();
    if (kind === "cell") {
      tap(app.preview.querySelector("td") as HTMLElement);
    } else {
      app.ui.blockEdit.dispatch("gapInsertRequested", { kind: "gap", afterBlockId: null, beforeBlockId: app.block(() => true).block.id });
    }
    const selector = kind === "cell" ? ".grsmd-cell-editing" : ".md-block-gap textarea";
    const editor = app.preview.querySelector(selector) as HTMLElement;
    if (editor instanceof HTMLTextAreaElement) editor.value = "EDITED";
    else editor.textContent = "EDITED";

    expect(pressWithMouse(".mermaid rect")).toBe(true);
    await settle();
    expect(alertSpy.mock.calls).toEqual([[notOpened("b.md")]]);
    expect(app.preview.querySelector(selector)).toBe(editor);
    expect(editor instanceof HTMLTextAreaElement ? editor.value : editor.textContent).toBe("EDITED");
    expect(app.drawing.body.getBody()).toBe(markdown);
  });

  it("AT-LKD-131 should leave a prior document in place when a linked file arrives late", async () => {
    await open("# My document\n");
    const before = app.preview.innerHTML;
    const opened = vi.fn();
    await app.ui.opening.openDroppedFile(new File(["# Late\n"], "late.md"), null, null, 1, { opened, stopWaiting: vi.fn() });
    expect(opened).not.toHaveBeenCalled();
    expect(app.preview.innerHTML).toBe(before);
  });

  it("AT-LKD-132 should run the drop checks before announcing lost folder access", async () => {
    app = await setupApp();
    const opened = vi.fn();
    await app.ui.opening.openDroppedFile(new File(["a\u0000b"], "binary.md"), null, null, 1, { opened, stopWaiting: vi.fn() });
    expect(opened).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a refused file", new File(["MZ"], "tool.exe")],
    ["a canceled encoding question", new File([Uint8Array.of(0x82, 0xa0)], "later.md")],
  ])("INV-149 should finish opening the linked document after %s", async (_reason, later) => {
    app = await setupApp();
    const data = deferred<ArrayBuffer>();
    const file = new File(["# Linked\n"], "b.md");
    vi.spyOn(file, "arrayBuffer").mockReturnValue(data.promise);
    const opened = vi.fn();
    const opening = app.ui.opening.openDroppedFile(file, null, null, 1, { opened, stopWaiting: vi.fn() });
    document.dispatchEvent(dropEvent(later));
    await settle();
    data.resolve(new TextEncoder().encode("# Linked\n").buffer);
    await opening;
    expect(app.preview.querySelector("h1")?.textContent).toBe("Linked");
    expect(opened).toHaveBeenCalledOnce();
  });

  it("INV-149 should end the opening notice when the encoding question appears", async () => {
    const choice = deferred<null>();
    const askOpen = vi.fn(() => choice.promise);
    app = await setupApp({ codeDialog: { askOpen } });
    const stopWaiting = vi.fn();
    const file = new File([Uint8Array.of(0x82, 0xa0)], "b.md");
    const opening = app.ui.opening.openDroppedFile(file, null, null, 1, { opened: vi.fn(), stopWaiting });
    await settle();
    expect(askOpen).toHaveBeenCalledOnce();
    expect(stopWaiting).toHaveBeenCalledOnce();
    choice.resolve(null);
    await opening;
  });

  it("INV-149 should tell the reader about unavailable shared access in a toast", () => {
    vi.mocked(showToast).mockClear();
    alertLinkedDocument("noFolderAccess", "b.md");
    expect(vi.mocked(showToast).mock.calls).toEqual([[CONFIG.messages.linkedDocuments.noFolderAccess, CONFIG.codeView.toastDurationMs]]);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it.each(["noAnswer", "notOpened"] as const)("AT-LKD-149 should tell the reader to open the file directly (%s)", (reason) => {
    alertLinkedDocument(reason, "b.md");
    expect(alertSpy.mock.calls).toEqual([["GRSMD can't open b.md from a link. Open b.md in GRSMD directly."]]);
  });

  it("AT-LKD-148 should tell a failed receipt, which has no file name, with a text that needs none", () => {
    alertLinkedDocument("receiptFailed", "");
    expect(alertSpy.mock.calls).toEqual([["Reading the file failed."]]);
  });

  /** Summary: The function shall connect folder selection to the document changes made by the page. */
  async function withLinkedFolders() {
    const folder = { name: "work" };
    const target = { name: "next.md" };
    const pickFolder = vi.fn(async (_start: FileReference | typeof folder | null): Promise<typeof folder | null> => folder);
    const resolveInside = vi.fn(async (_folder: typeof folder, _child: FileReference | typeof folder): Promise<string[] | null> => ["docs", "a.md"]);
    const readTarget = vi.fn(async (_folder: typeof folder, _names: string[]) => target);
    const send = vi.fn(async () => true);
    const askHigher = vi.fn(() => false);
    let links: OpenLinkedDocument<typeof folder, typeof target>;
    app = await setupApp({
      fileAccess: fakeFileAccess(),
      openLink: (href) => links.openLink(href),
      onMarkdownTaken: () => links.documentChanged(),
    });
    links = new OpenLinkedDocument(app.documents, {
      pickFolder, resolveInside, readTarget,
      matchesLaunch: async () => true, copyFolder: async () => true,
    }, {
      hasOriginal: true, openLinkedTab: () => ({ handOver: send, cancel: () => {} }),
    }, {
      askHigher, tell: alertLinkedDocument,
    });
    return { folder, links, pickFolder, resolveInside, readTarget, send, askHigher };
  }

  /** Spec: INV-149. @purity non-pure */
  async function openFileWithLink(name: string, href = "next.md") {
    const text = `[Next](${href})\n`;
    const handle = fakeFileHandle({ name, content: [text] });
    await app.ui.opening.openDroppedFile(new File([text], name), Promise.resolve(handle));
    return handle;
  }

  it.each(["handover", "picker cancellation", "declined higher folder", "read failure"] as const)(
    "AT-LKD-144 should keep the open editor and its text through %s",
    async (outcome) => {
      const { pickFolder, readTarget, send, askHigher } = await withLinkedFolders();
      const outside = outcome === "declined higher folder";
      const href = outside ? "../../next.md" : "next.md";
      const markdown = `[Next](${href})\n\npara\n`;
      const handle = fakeFileHandle({ name: "a.md", content: [markdown] });
      await app.ui.opening.openDroppedFile(new File([markdown], "a.md"), Promise.resolve(handle));
      await settle();
      app.ui.toggleEditPalette();
      tap(app.block((b) => b.raw.startsWith("para")).el.firstElementChild as HTMLElement);
      const editor = app.blockEditor();
      editor.value = "EDITED";

      if (outcome === "picker cancellation") pickFolder.mockResolvedValueOnce(null);
      if (outcome === "read failure") readTarget.mockRejectedValueOnce(new Error("Read refused"));
      expect(pressWithMouse("a")).toBe(true);
      await settle();

      const notices = CONFIG.messages.linkedDocuments;
      const expectedAlerts = {
        handover: [],
        "picker cancellation": [[notices.noFolderSelected]],
        "declined higher folder": [],
        "read failure": [[notices.cannotRead("next.md")]],
      };
      expect(pickFolder).toHaveBeenCalledOnce();
      expect(askHigher.mock.calls).toHaveLength(outside ? 1 : 0);
      expect(send.mock.calls).toHaveLength(outcome === "handover" ? 1 : 0);
      expect(alertSpy.mock.calls).toEqual(expectedAlerts[outcome]);
      expect(app.blockEditor()).toBe(editor);
      expect(editor.value).toBe("EDITED");
      expect(app.drawing.body.getBody()).toBe(markdown);
    },
  );

  it.each(["replacement", "Clear then replacement"])("AT-LKD-133 should reuse the folder after %s with a file inside it", async (way) => {
    const { folder, pickFolder, resolveInside, send } = await withLinkedFolders();
    const a = await openFileWithLink("a.md");
    expect(press("a")).toBe(true);
    await settle();
    if (way === "Clear then replacement") {
      app.elements.clearBtn.click();
      await settle();
      expect(app.documents.session).toBeNull();
    }
    resolveInside.mockResolvedValueOnce(["docs", "b.md"]);
    const b = await openFileWithLink("b.md");
    expect(press("a")).toBe(true);
    await settle();
    expect(resolveInside.mock.calls).toEqual([[folder, a], [folder, b]]);
    expect(pickFolder.mock.calls).toEqual([[a]]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("AT-LKD-134 should choose and keep a new folder for a file outside the old one", async () => {
    const { folder, pickFolder, resolveInside, readTarget } = await withLinkedFolders();
    const a = await openFileWithLink("a.md");
    press("a");
    await settle();
    const other = { name: "other" };
    pickFolder.mockResolvedValueOnce(other);
    resolveInside.mockResolvedValueOnce(null).mockResolvedValueOnce(["b.md"]);
    const b = await openFileWithLink("b.md");
    press("a");
    await settle();
    press("a");
    await settle();
    expect(resolveInside.mock.calls).toEqual([[folder, a], [folder, b], [other, b]]);
    expect(pickFolder.mock.calls).toEqual([[a], [b]]);
    expect(readTarget.mock.calls).toEqual([[folder, ["docs", "next.md"]], [other, ["next.md"]], [other, ["next.md"]]]);
  });

  it("AT-LKD-135 should ask for a pasted document and keep its chosen folder through Clear", async () => {
    const { links, pickFolder, readTarget } = await withLinkedFolders();
    vi.mocked(window.confirm).mockReturnValue(true);
    const a = await openFileWithLink("a.md");
    press("a");
    await settle();
    const pastedFolder = { name: "paste" };
    pickFolder.mockResolvedValueOnce(pastedFolder);
    await app.ui.opening.openPastedDocument("# Pasted\n\n[Next](next.md)\n", "light", true);
    expect(press("a")).toBe(true);
    await settle();
    expect(pickFolder.mock.calls).toEqual([[a], [null]]);
    expect(readTarget).toHaveBeenLastCalledWith(pastedFolder, ["next.md"]);
    expect(links._base?.key).toBe(app.documents.session?.documentId);
    app.elements.clearBtn.click();
    await settle();
    expect(app.documents.session).toBeNull();
    expect(links._base?.folder).toBe(pastedFolder);
  });

  it("AT-LKD-136 should reuse the folder after Reload and stop the previous opening", async () => {
    const { pickFolder, readTarget, send } = await withLinkedFolders();
    const a = await openFileWithLink("a.md");
    press("a");
    await settle();
    const pending = deferred<{ name: string }>();
    readTarget.mockReturnValueOnce(pending.promise);
    press("a");
    await settle();
    expect(readTarget).toHaveBeenCalledTimes(2);
    app.elements.reloadBtn.click();
    await settle();
    expect(a.calls).toContain("getFile");
    pending.resolve({ name: "next.md" });
    await settle();
    expect(send).toHaveBeenCalledOnce();
    press("a");
    await settle();
    expect(send).toHaveBeenCalledTimes(2);
    expect(pickFolder.mock.calls).toEqual([[a]]);
  });

  it("AT-LKD-137 should resolve from the replacement file's directory inside the kept folder", async () => {
    const { folder, pickFolder, resolveInside, readTarget } = await withLinkedFolders();
    const a = await openFileWithLink("a.md");
    press("a");
    await settle();
    resolveInside.mockResolvedValueOnce(["other", "nested", "b.md"]);
    await openFileWithLink("b.md", "../next.md");
    press("a");
    await settle();
    expect(pickFolder.mock.calls).toEqual([[a]]);
    expect(readTarget.mock.calls).toEqual([[folder, ["docs", "next.md"]], [folder, ["other", "next.md"]]]);
  });

  it.each([false, true])("INV-149 should use the shared folder with Reload during the first drawing set to %s", async (reload) => {
    const { folder, links, pickFolder, readTarget } = await withLinkedFolders();
    const text = "# Linked\n\n[Next](next.md)\n";
    const handle = fakeFileHandle({ name: "b.md", content: [text] });
    const drawing = deferred();
    vi.spyOn(app.drawing.rendering.view, "waitForStable").mockReturnValueOnce(drawing.promise);
    const stopWaiting = vi.fn();
    const opening = app.ui.opening.openDroppedFile(new File([text], "b.md"), Promise.resolve(handle), null, 1, {
      opened: () => links.remember(folder, ["docs", "b.md"], handle),
      stopWaiting,
    });
    await settle();
    expect(app.preview.querySelector("a")?.textContent).toBe("Next");
    if (reload) {
      const reloading = app.ui.reloadDocument();
      await settle();
      drawing.resolve();
      await Promise.all([opening, reloading]);
      expect(handle.calls).toContain("getFile");
    }
    expect(press("a")).toBe(true);
    await settle();
    expect(stopWaiting).toHaveBeenCalledOnce();
    expect(pickFolder).not.toHaveBeenCalled();
    expect(readTarget.mock.calls).toEqual([[folder, ["docs", "next.md"]]]);
    drawing.resolve();
    await opening;
  });

  it("INV-149 should keep the receiving tab after the reader starts a document", async () => {
    await withLinkedFolders();
    const canClose = () => canCloseTab(app.ui.opening.hasOpeningRequested, app.ui.checkUnsavedText.hasTextToLose());
    expect(canClose()).toBe(true);
    app.elements.editor.value = "# Typed";
    expect(canClose()).toBe(false);
    app.elements.editor.value = "";
    await app.ui.opening.openDroppedFile(new File(["# My file\n"], "mine.md"), null);
    expect(app.ui.checkUnsavedText.hasTextToLose()).toBe(false);
    expect(canClose()).toBe(false);
  });

  it("AT-LNK-11 should write nothing of the link to the console", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
    await open("[x](secret-name.md)\n");
    press("a");
    expect(spies.flatMap((spy) => spy.mock.calls).join(" ")).not.toContain("secret-name");
  });

  it.each([["the button"], ["the n key"]])("AT-LAUNCH-50 should open by New Tab (%s) the GRSMD.html that the launcher copied, also after another document and Clear", async (how) => {
    const url = "file:///C:/Tools/a%20b/GRSMD.html";
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    await open("# A\n", { grsmdUrl: url });
    const newTab = () => (how === "the button" ? app.elements.newTabBtn.click() : document.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true })));
    newTab();
    document.dispatchEvent(dropEvent(new File(["# B"], "b.md", { lastModified: 2 })));
    await settle();
    newTab();
    app.ui.opening.clearDocument();
    newTab();
    expect(openSpy.mock.calls).toEqual([[url, "_blank", "noopener"], [url, "_blank", "noopener"], [url, "_blank", "noopener"]]);
    expect(document.documentElement.outerHTML).not.toContain("Tools");
  });

  it("AT-LAUNCH-51 should open the page's own address by New Tab when there is no launcher's URL", async () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    await open("# A\n");
    app.elements.newTabBtn.click();
    expect(openSpy.mock.calls).toEqual([[window.location.href, "_blank", "noopener"]]);
  });
});
