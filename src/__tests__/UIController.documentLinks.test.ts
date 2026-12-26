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
    const retarget = vi.spyOn(app.orchestrator.place, "retargetPendingAnchor");
    const idOf = (text: string) => app.block((b) => b.raw.startsWith(text)).block.id;
    press("a");
    app.index.show();
    (app.indexPanel.querySelector(".index-entry") as HTMLElement).click();
    app.search.open();
    app.searchEl.input.value = "NEEDLE";
    app.searchEl.next.click();
    await settle();
    await vi.waitFor(() => expect(retarget.mock.calls.map(([id]) => [id])).toEqual([[idOf("## Far")], [idOf("## Far")], [idOf("NEEDLE")]]));
    app.orchestrator.keepJump(document.body);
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

  it("AT-LNK-08 should ask for the image only when an external image inside a relative link is pressed (INV-19)", async () => {
    await open("[![badge](https://example.com/i.png)](b.md)\n");
    expect(press(".external-image-placeholder")).toBe(true);
    expect(window.confirm).toHaveBeenCalledTimes(1);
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
    await app.orchestrator.replaceBody("[x](b.md)\n\nEDITED\n", 0);
    await settle();
    expect(document.title.startsWith(CONFIG.edit.titleUnsavedPrefix)).toBe(true);
    expect(press("a")).toBe(true);
    expect(app.orchestrator.getBody()).toContain("EDITED");
    expect(document.title.startsWith(CONFIG.edit.titleUnsavedPrefix)).toBe(true);
    expect(app.ui.palette.isShown()).toBe(true);
    expect(window.confirm).not.toHaveBeenCalled();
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
