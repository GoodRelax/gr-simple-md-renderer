import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Marked } from "marked";
import { mathExtension } from "./helpers/math.ts";
import DOMPurify from "dompurify";
import { removeFetchingAttributes } from "../js/attributeRemoval.ts";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import type MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import { CONFIG } from "../js/config.ts";
import { srcsetCandidates } from "../js/srcset.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import { imagesOf } from "./helpers/consentParts.ts";
import { markdownRendererOf } from "./helpers/markdownRendererOf.ts";

const PNG_DATA =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

function createMarked() {
  const marked = new Marked();
  marked.use(mathExtension());
  return marked;
}

describe("AT-EIG External images (CON-12, INV-19, INV-01)", () => {
  let preview: HTMLDivElement;
  let renderer: MarkdownRenderer;

  beforeEach(() => {
    preview = document.createElement("div");
    document.body.appendChild(preview);
    renderer = markdownRendererOf(preview, new MarkedParser(createMarked()));
  });

  afterEach(() => {
    preview.remove();
    vi.restoreAllMocks();
  });

  const placeholders = () =>
    preview.querySelectorAll(".external-image-placeholder");
  const liveImages = () => preview.querySelectorAll("img");

  describe("AT-EIG-01 before consent", () => {
    it.each([
      ["Markdown https", "![logo](https://example.com/a.png)"],
      ["Markdown http", "![logo](http://example.com/a.png)"],
      ["raw <img> https", '<img src="https://example.com/a.png" alt="logo">'],
      ["protocol-relative", '<img src="//example.com/a.png" alt="logo">'],
      ["relative path", "![logo](images/a.png)"],
    ])("should show a placeholder and no <img> with a live src for %s", async (_, md) => {
      await renderer.render(md);
      expect(liveImages().length).toBe(0);
      expect(preview.querySelector("[src]")).toBeNull();
      expect(placeholders().length).toBe(1);
      expect(placeholders()[0].textContent).toContain("logo");
    });

    it("should name the image host in the placeholder", async () => {
      await renderer.render("![logo](https://img.example.org/a.png)");
      expect(placeholders()[0].textContent).toContain("img.example.org");
    });

    it("should gate srcset with any external candidate", async () => {
      await renderer.render(
        '<img srcset="https://example.com/a.png 1x, https://example.com/a@2x.png 2x" alt="s">',
      );
      expect(preview.querySelector("[srcset]")).toBeNull();
      expect(placeholders().length).toBe(1);
    });

    it("should keep data: images as they are", async () => {
      await renderer.render(`![dot](${PNG_DATA})\n\n<img src="${PNG_DATA}" alt="raw">`);
      const imgs = liveImages();
      expect(imgs.length).toBe(2);
      imgs.forEach((img: Element) => expect(img.getAttribute("src")).toBe(PNG_DATA));
      expect(placeholders().length).toBe(0);
    });

    it("should not gate blob: or data: (DOMPurify itself drops them where unsafe)", async () => {
      // Why: DOMPurify's URI rules remove blob: src and data: in srcset, so the page must neither resurrect them nor show a placeholder for them.
      await renderer.render(
        `<img src="blob:https://example.com/0000" alt="b"><img srcset="${PNG_DATA} 2x" alt="s">`,
      );
      expect(placeholders().length).toBe(0);
      expect(liveImages().length).toBe(2);
      expect(preview.querySelector("[data-external-src], [data-external-srcset]")).toBeNull();
    });

    it("should strip remote <source>, <video poster/src>, <audio>, <input type=image> and background", async () => {
      await renderer.render(
        '<picture><source srcset="https://example.com/a.webp"><img src="https://example.com/a.png"></picture>\n\n' +
          '<video src="https://example.com/v.mp4" poster="https://example.com/p.png"></video>\n\n' +
          '<audio><source src="https://example.com/a.mp3"><track src="https://example.com/t.vtt"></audio>\n\n' +
          '<input type="image" src="https://example.com/i.png">\n\n' +
          '<table background="https://example.com/bg.png"><tr><td>x</td></tr></table>',
      );
      ["src", "srcset", "poster", "background"].forEach((attr) => {
        expect(preview.querySelector(`[${attr}]`)).toBeNull();
      });
    });

    it("should strip remote url() in style and SVG presentation attributes, and keep #fragments", async () => {
      await renderer.render(
        '<div style="background:url(https://example.com/bg.png)">a</div>\n\n' +
          '<div style="background:u\\72l(https://example.com/bg.png)">b</div>\n\n' +
          '<div style="background-image:image-set(\'https://example.com/a.png\' 1x)">c</div>\n\n' +
          '<div style="color:red">d</div>\n\n' +
          '<svg><rect fill="url(https://example.com/x.svg#p)"></rect><rect fill="url(#local)"></rect></svg>',
      );
      const divs = preview.querySelectorAll("div");
      expect(divs[0].hasAttribute("style")).toBe(false);
      expect(divs[1].hasAttribute("style")).toBe(false);
      expect(divs[2].hasAttribute("style")).toBe(false);
      expect(divs[3].getAttribute("style")).toBe("color:red");
      const rects = preview.querySelectorAll("rect");
      expect(rects[0].hasAttribute("fill")).toBe(false);
      expect(rects[1].getAttribute("fill")).toBe("url(#local)");
    });

    it("should strip remote href from SVG <image>", async () => {
      await renderer.render(
        '<svg><image href="https://example.com/a.png"></image><image xlink:href="https://example.com/b.png"></image></svg>',
      );
      expect(preview.querySelectorAll("image")).toHaveLength(2);
      preview.querySelectorAll("image").forEach((el: Element) => {
        expect(el.getAttribute("href")).toBeNull();
        expect(el.getAttribute("xlink:href")).toBeNull();
      });
    });

    it("should remove <style> elements", async () => {
      await renderer.render(
        "<style>@import url(https://example.com/x.css); body{background:url(https://example.com/b.png)}</style>\n\ntext",
      );
      expect(preview.querySelector("style")).toBeNull();
      expect(preview.innerHTML).not.toContain("example.com");
    });

    it("should ignore data-external-src written by the document itself", async () => {
      await renderer.render(
        '<div data-external-src="https://example.com/a.png">x</div><img alt="n" data-external-src="https://example.com/b.png">',
      );
      expect(preview.querySelector("[data-external-src]")).toBeNull();
      expect(placeholders().length).toBe(0);
    });

    it("should still strip event handlers and javascript: URLs", async () => {
      await renderer.render(
        '<img src="https://example.com/a.png" onerror="alert(1)" alt="x">\n\n' +
          '<a href="javascript:alert(1)">j</a>\n\n[m](javascript:alert(2))',
      );
      expect(preview.innerHTML).not.toMatch(/onerror|javascript:/i);
    });

    it("should not add its hook to the shared DOMPurify instance (mermaid uses it)", () => {
      const out = DOMPurify.sanitize('<img src="https://example.com/a.png">');
      expect(out).toContain('src="https://example.com/a.png"');
    });
  });

  describe("AT-EIG-02 consent", () => {
    it("should ask once with the fixed sentence (no host list, R14) and load all pending images on OK", async () => {
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      await renderer.render(
        "![a](https://one.example/a.png) ![b](https://two.example/b.png)",
      );
      expect(confirm).not.toHaveBeenCalled();
      // Why: The question names no host (R14), so the placeholders have to.
      expect(placeholders()[0].textContent).toContain("one.example");
      expect(placeholders()[1].textContent).toContain("two.example");

      (placeholders()[0] as HTMLElement).click();

      expect(confirm).toHaveBeenCalledOnce();
      expect(confirm).toHaveBeenCalledWith("Is it OK to get images from other sites?");
      expect(confirm.mock.calls[0][0]).toBe(CONFIG.messages.externalImage.consent);
      expect(placeholders().length).toBe(0);
      const srcs = [...liveImages()].map((img) => img.getAttribute("src"));
      expect(srcs).toEqual(["https://one.example/a.png", "https://two.example/b.png"]);
      expect(preview.querySelector("[data-external-src]")).toBeNull();
    });

    it("should restore srcset too", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      await renderer.render('<img src="https://example.com/a.png" srcset="https://example.com/a@2x.png 2x">');
      (placeholders()[0] as HTMLElement).click();
      const img = liveImages()[0];
      expect(img.getAttribute("srcset")).toBe("https://example.com/a@2x.png 2x");
    });

    it("should keep placeholders on Cancel", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(false);
      await renderer.render("![a](https://example.com/a.png)");
      (placeholders()[0] as HTMLElement).click();
      expect(liveImages().length).toBe(0);
      expect(placeholders().length).toBe(1);
      expect(renderer.placeholders.addressOf("https://example.com/a.png")).toBeNull();
    });

    it("should not follow a surrounding link when the placeholder is clicked", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(false);
      await renderer.render("[![badge](https://example.com/b.svg)](https://example.com/)");
      const event = new MouseEvent("click", { bubbles: true, cancelable: true });
      placeholders()[0].dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    });

    it("should load images directly on later renders while consent is active", async () => {
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      await renderer.render("![a](https://example.com/a.png)");
      (placeholders()[0] as HTMLElement).click();

      await renderer.render("![a](https://example.com/a.png)\n\n![c](https://example.com/c.png)");
      expect(confirm).toHaveBeenCalledOnce();
      expect(placeholders().length).toBe(0);
      expect(liveImages().length).toBe(2);
    });

    it("should ask again after endConsent()", async () => {
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      await renderer.render("![a](https://example.com/a.png)");
      (placeholders()[0] as HTMLElement).click();

      imagesOf(renderer).endConsent();
      await renderer.render("![a](https://example.com/a.png)");
      expect(liveImages().length).toBe(0);
      expect(placeholders().length).toBe(1);
      (placeholders()[0] as HTMLElement).click();
      expect(confirm).toHaveBeenCalledTimes(2);
    });

    it("should not be stored in localStorage, sessionStorage or cookies (INV-04)", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      localStorage.clear();
      sessionStorage.clear();
      await renderer.render("![a](https://example.com/a.png)");
      (placeholders()[0] as HTMLElement).click();
      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);
      expect(document.cookie).toBe("");
    });

    it("should be triggered from the keyboard (Enter)", async () => {
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      await renderer.render("![a](https://example.com/a.png)");
      placeholders()[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      expect(confirm).toHaveBeenCalledOnce();
      expect(liveImages().length).toBe(1);
    });
  });

  describe("AT-EIG-15 retry after a marked image fails (INV-110)", () => {
    it("should restore both written attributes once after a failure", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderer.placeholders.setReloadMark("first");
      const src = "https://example.com/a.png?custom-signature=x";
      const srcset = "https://example.com/a.png?custom-signature=x 1x, https://example.com/b.png?custom-signature=y 2x";
      await renderer.render(`<img src="${src}" srcset="${srcset}">`);
      (placeholders()[0] as HTMLElement).click();
      const img = liveImages()[0];
      expect(img.getAttribute("src")).toContain("grsmd=first");
      expect(img.getAttribute("srcset")).toContain("grsmd=first");

      img.dispatchEvent(new Event("error"));
      expect(img.getAttribute("src")).toBe(src);
      expect(img.getAttribute("srcset")).toBe(srcset);

      const writes = vi.spyOn(img, "setAttribute");
      img.dispatchEvent(new Event("error"));
      expect(writes).not.toHaveBeenCalled();
      expect(img.getAttribute("src")).toBe(src);
      expect(img.getAttribute("srcset")).toBe(srcset);
    });

    it("should leave a successfully loaded marked image alone", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderer.placeholders.setReloadMark("first");
      await renderer.render("![a](https://example.com/a.png)");
      (placeholders()[0] as HTMLElement).click();
      const img = liveImages()[0];
      const marked = img.getAttribute("src");
      const writes = vi.spyOn(img, "setAttribute");
      img.dispatchEvent(new Event("load"));
      expect(img.getAttribute("src")).toBe(marked);
      expect(writes).not.toHaveBeenCalled();
    });
  });

  describe("AT-EIG-16 no retry (INV-110 (8), INV-19)", () => {
    it.each([
      ["a known signed URL", "https://example.com/a.png?sig=x", "first"],
      ["an ordinary first load", "https://example.com/a.png", null],
    ])("should not retry %s", async (_name, src, mark) => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderer.placeholders.setReloadMark(mark);
      await renderer.render(`![a](${src})`);
      (placeholders()[0] as HTMLElement).click();
      const img = liveImages()[0];
      const writes = vi.spyOn(img, "setAttribute");
      img.dispatchEvent(new Event("error"));
      expect(img.getAttribute("src")).toBe(src);
      expect(writes).not.toHaveBeenCalled();
    });

    it("should not retry after consent ends", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderer.placeholders.setReloadMark("first");
      await renderer.render("![a](https://example.com/a.png)");
      (placeholders()[0] as HTMLElement).click();
      const img = liveImages()[0];
      const marked = img.getAttribute("src");
      imagesOf(renderer).endConsent();
      const writes = vi.spyOn(img, "setAttribute");
      img.dispatchEvent(new Event("error"));
      expect(img.getAttribute("src")).toBe(marked);
      expect(writes).not.toHaveBeenCalled();
    });
  });

  describe("AT-EIG-17 retry after the next Reload and in a diagram (INV-110)", () => {
    // Spec: INV-110 (8).
    it("should retry once more after the next Reload", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderer.placeholders.setReloadMark("first");
      await renderer.render("![a](https://example.com/a.png)");
      (placeholders()[0] as HTMLElement).click();
      liveImages()[0].dispatchEvent(new Event("error"));
      renderer.placeholders.setReloadMark("second");
      await renderer.render("![a](https://example.com/a.png?w=1)");
      const img = liveImages()[0];
      expect(img.getAttribute("src")).toBe("https://example.com/a.png?w=1&grsmd=second");
      img.dispatchEvent(new Event("error"));
      expect(img.getAttribute("src")).toBe("https://example.com/a.png?w=1");
    });

    // Spec: INV-110 (8).
    it("should restore a marked image of a diagram once", () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderer.placeholders.setReloadMark("first");
      const image = document.createElementNS("http://www.w3.org/2000/svg", "image");
      const url = "https://example.com/a.png";
      imagesOf(renderer).ask({ placeholders: () => [preview], addressesOf: () => null, showImages: () => {} }, preview);
      image.setAttribute("href", renderer.placeholders.addressOf(url) as string);
      renderer.placeholders.noteWrittenUrl(image, url);
      expect(image.getAttribute("href")).toBe(`${url}?grsmd=first`);
      image.dispatchEvent(new Event("error"));
      expect(image.getAttribute("href")).toBe(url);
      const writes = vi.spyOn(image, "setAttribute");
      image.dispatchEvent(new Event("error"));
      expect(writes).not.toHaveBeenCalled();
    });
  });

  describe("AT-EIG-03 the reload mark (INV-110)", () => {
    const MARK = "1763000000000";

    // Spec: INV-110 (1)(2).
    it("(a) should put the mark on an image loaded while consent is active, and leave no held URL on it", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      await renderer.render("![a](https://example.com/a.png)");
      (placeholders()[0] as HTMLElement).click();
      renderer.placeholders.setReloadMark(MARK);
      await renderer.render("![a](https://example.com/a.png?w=1)");
      const img = liveImages()[0];
      expect(img.getAttribute("src")).toBe(`https://example.com/a.png?w=1&grsmd=${MARK}`);
      expect(img.hasAttribute("data-external-src")).toBe(false);
    });

    // Spec: INV-110 (1).
    it("(b) should put the mark on an image loaded by the consent click", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderer.placeholders.setReloadMark(MARK);
      await renderer.render("![a](https://example.com/a.png)");
      expect(liveImages().length).toBe(0);
      (placeholders()[0] as HTMLElement).click();
      expect(liveImages()[0].getAttribute("src")).toBe(`https://example.com/a.png?grsmd=${MARK}`);
    });

    // Spec: INV-110 (3)(4).
    it("(c) should put the mark on srcset candidates, and keep a signed URL and a data: image as written", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderer.placeholders.setReloadMark(MARK);
      await renderer.render(
        `<img src="https://example.com/a.png?sig=x" srcset="https://example.com/a@2x.png 2x">\n\n![d](${PNG_DATA})`,
      );
      (placeholders()[0] as HTMLElement).click();
      const [signed, data] = liveImages();
      expect(signed.getAttribute("src")).toBe("https://example.com/a.png?sig=x");
      expect(signed.getAttribute("srcset")).toBe(`https://example.com/a@2x.png?grsmd=${MARK} 2x`);
      expect(data.getAttribute("src")).toBe(PNG_DATA);
    });

    // Spec: INV-19, INV-110 (4).
    it("(e) should hold a srcset URL with a comma whole before consent, and put the mark on it after it", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderer.placeholders.setReloadMark(MARK);
      await renderer.render('<img alt="c" srcset="https://example.com/a,b.png 1x">');
      expect(liveImages().length).toBe(0);
      expect(placeholders()[0].textContent).toBe(CONFIG.messages.externalImage.placeholder("c", "example.com"));
      (placeholders()[0] as HTMLElement).click();
      expect(liveImages()[0].getAttribute("srcset")).toBe(`https://example.com/a,b.png?grsmd=${MARK} 1x`);
    });

    // Spec: INV-19, INV-110 (2)(7).
    it("(f) should still send a srcset URL that starts with U+00A0 to the host the placeholder names, after the mark", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderer.placeholders.setReloadMark(MARK);
      await renderer.render('<img alt="m" srcset=", \u00a0https://h.example/a.png 1x">');
      const host = new URL(document.baseURI).host;
      expect(placeholders()[0].textContent).toBe(CONFIG.messages.externalImage.placeholder("m", host));
      (placeholders()[0] as HTMLElement).click();
      const [candidate] = srcsetCandidates(liveImages()[0].getAttribute("srcset") as string);
      expect(candidate.url.endsWith(`grsmd=${MARK}`)).toBe(true);
      expect(new URL(candidate.url, document.baseURI).host).toBe(host);
    });

    // Spec: INV-110 (5).
    it("(d) should load images as written without a mark (null)", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderer.placeholders.setReloadMark(MARK);
      renderer.placeholders.setReloadMark(null);
      await renderer.render("![a](https://example.com/a.png)");
      (placeholders()[0] as HTMLElement).click();
      expect(liveImages()[0].getAttribute("src")).toBe("https://example.com/a.png");
    });
  });

  // Spec: INV-143, INV-19.
  describe("AT-EIG-13 the images next to a document that the launcher opened (INV-143)", () => {
    const PLAN = "C:\\work\\doc\\plan.md";
    const WEB = "![web](https://web.example/w.png)";
    const confirmWith = (answer: boolean) => vi.spyOn(window, "confirm").mockReturnValue(answer);
    const open = async (markdown: string, fullPath: string | null = PLAN) => {
      imagesOf(renderer).endConsent(fullPath);
      await renderer.render(markdown);
    };
    const sources = () => [...liveImages()].map((image) => image.getAttribute("src"));
    const texts = () => [...placeholders()].map((placeholder) => placeholder.textContent);
    const { externalImage, otherFolderImage } = CONFIG.messages;

    it("(a) should show the images in the folder and below it without a question", async () => {
      const ask = confirmWith(false);
      await open("![a](a.png)\n\n![b](images/b.png)\n\n<img src='x\\..\\c.png' srcset='d.png 1x, images/e.png 2x'>");
      expect(sources()).toEqual(["file:///C:/work/doc/a.png", "file:///C:/work/doc/images/b.png", "file:///C:/work/doc/c.png"]);
      expect(liveImages()[2].getAttribute("srcset")).toBe("file:///C:/work/doc/d.png 1x, file:///C:/work/doc/images/e.png 2x");
      expect([placeholders().length, ask.mock.calls.length]).toEqual([0, 0]);
    });

    it("(b) should hold the images of the web, of another PC and of another drive as before", async () => {
      await open(`${WEB}\n\n![pc](//name/a.png)\n\n![drive](/D:/a.png)\n\n<img src='a.png' srcset='https://web.example/2.png 2x'>`);
      expect(liveImages()).toHaveLength(0);
      expect(preview.innerHTML).not.toContain("src=");
      expect(texts()).toEqual([externalImage.placeholder("web", "web.example"), externalImage.placeholder("pc", "name"), externalImage.placeholder("drive", new URL(document.baseURI).host), externalImage.placeholder("", "web.example")]);
    });

    it("(c) should ask for the images of other folders with their own question, and load nothing of the web by it", async () => {
      const ask = confirmWith(true);
      await open(`![up](../up.png)\n\n![dots](%2e%2e/images/dots.png)\n\n${WEB}`);
      expect(texts()).toEqual([otherFolderImage.placeholder("up", "C:\\work"), otherFolderImage.placeholder("dots", "C:\\work\\images"), externalImage.placeholder("web", "web.example")]);
      (placeholders()[0] as HTMLElement).click();
      expect(ask.mock.calls).toEqual([[otherFolderImage.consent]]);
      expect(sources()).toEqual(["file:///C:/work/up.png", "file:///C:/work/images/dots.png"]);
      expect(texts()).toEqual([externalImage.placeholder("web", "web.example")]);
    });

    it("(d) should load no image of another folder by the consent for the web, and ask both for an image that needs both", async () => {
      const ask = confirmWith(true);
      await open(`${WEB}\n\n![up](../up.png)\n\n<img src='../both.png' srcset='https://web.example/2.png 2x'>`);
      (placeholders()[0] as HTMLElement).click();
      expect(sources()).toEqual(["https://web.example/w.png"]);
      (placeholders()[1] as HTMLElement).click();
      expect(ask.mock.calls).toEqual([[externalImage.consent], [otherFolderImage.consent]]);
      expect(sources()).toEqual(["https://web.example/w.png", "file:///C:/work/up.png", "file:///C:/work/both.png"]);
    });

    it("(e) should keep the placeholders when the user refuses", async () => {
      confirmWith(false);
      await open("![up](../up.png)");
      (placeholders()[0] as HTMLElement).click();
      expect([liveImages().length, placeholders().length]).toEqual([0, 1]);
    });

    it("(f) should use neither the folder nor the consent for the next document", async () => {
      confirmWith(true);
      await open("![up](../up.png)");
      (placeholders()[0] as HTMLElement).click();
      for (const next of [null, "D:\\other\\b.md"]) {
        await open("![a](a.png)\n\n![up](../up.png)", next);
        expect(preview.innerHTML).not.toContain("C:/work");
      }
      expect(sources()).toEqual(["file:///D:/other/a.png"]);
      expect(texts()).toEqual([otherFolderImage.placeholder("up", "D:\\")]);
    });

    it("(g) should keep the folder of the document on screen until the next one is there", async () => {
      await open("![a](a.png)");
      imagesOf(renderer).endConsent();
      expect(renderer.placeholders.addressOf("b.png")).toBe("file:///C:/work/doc/b.png");
      await renderer.render("![a](a.png)");
      expect(renderer.placeholders.addressOf("b.png")).toBeNull();
    });

    it("(h) should load again only what the document may load, in a block that is drawn again after one of the consents", async () => {
      confirmWith(true);
      await open(`${WEB}\n\n![up](../up.png)`);
      (placeholders()[0] as HTMLElement).click();
      const block = document.createElement("div");
      block.innerHTML = "<img data-external-src='a.png'><img data-external-src='../up.png' alt='up'><img data-external-src='../up.png' data-external-srcset='https://web.example/2.png 2x' alt='both'>";
      renderer.placeholders.applyImageConsentIn(block);
      expect([...block.children].map((each) => each.getAttribute("src") ?? each.textContent)).toEqual(["file:///C:/work/doc/a.png", otherFolderImage.placeholder("up", "C:\\work"), otherFolderImage.placeholder("both", "C:\\work")]);
    });

    it("(k) should name each place that the user must still allow, and name what is left after each answer (INV-143 (4))", async () => {
      const both = "<img src='../both.png' srcset='https://web.example/2.png 2x' alt='both'>";
      const ask = confirmWith(true);
      await open(`${WEB}\n\n${both}\n\n![up](../up.png)`);
      const title = () => (placeholders()[0] as HTMLElement).title;
      expect(texts()).toEqual([externalImage.placeholder("web", "web.example"), externalImage.placeholder("both", "C:\\work, web.example"), otherFolderImage.placeholder("up", "C:\\work")]);
      (placeholders()[0] as HTMLElement).click();
      expect(texts()).toEqual([otherFolderImage.placeholder("both", "C:\\work"), otherFolderImage.placeholder("up", "C:\\work")]);
      expect(title()).toBe(otherFolderImage.placeholderTitle);

      await open(`${both}\n\n![up](../up.png)`);
      (placeholders()[1] as HTMLElement).click();
      expect(texts()).toEqual([externalImage.placeholder("both", "web.example")]);
      expect(title()).toBe(externalImage.placeholderTitle);

      await open(both);
      ask.mockReset().mockReturnValueOnce(true).mockReturnValue(false);
      (placeholders()[0] as HTMLElement).click();
      expect(ask.mock.calls).toEqual([[otherFolderImage.consent], [externalImage.consent]]);
      expect(texts()).toEqual([externalImage.placeholder("both", "web.example")]);
    });

    it("(i) should put an image on the page without an address, before it asks or restores one", async () => {
      const written: string[] = [];
      const insert = renderer.placeholders.applyImageConsentIn.bind(renderer.placeholders);
      vi.spyOn(renderer.placeholders, "applyImageConsentIn").mockImplementation((root) => {
        written.push(...[...preview.querySelectorAll("img")].map((image) => `${image.getAttribute("src")} ${image.getAttribute("srcset")}`));
        insert(root);
      });
      await open("![a](a.png)\n\n![up](../up.png)\n\n<img src='a.png' srcset='d.png 1x'>");
      expect(written).toEqual(["null null", "null null", "null null"]);
      expect(sources()).toEqual(["file:///C:/work/doc/a.png", "file:///C:/work/doc/a.png"]);
    });

    it("(j) should still take away what else can fetch, and an address that the document wrote for the placeholders", async () => {
      await open("<video src='a.mp4' poster='a.png'></video><svg><image href='a.png'/></svg><img data-external-src='a.png' style='background:url(a.png)'>");
      expect(preview.innerHTML).not.toMatch(/a\.(png|mp4)/);
    });
  });

  describe("AT-EIG-07 a consent belongs to the document on screen when it is given (INV-43 (5))", () => {
    const [A, B] = ["a", "b"].map((name) => `![${name}](https://${name}.example/${name}.png)`);
    const consent = () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      (placeholders()[0] as HTMLElement).click();
    };

    it("(a) should show the image of the old document, and hold back the image of the next one", async () => {
      await renderer.render(A);
      imagesOf(renderer).endConsent();
      consent();
      expect([...liveImages()].map((image) => image.src)).toEqual(["https://a.example/a.png"]);
      expect(renderer.placeholders.addressOf("https://a.example/c.png")).toBe("https://a.example/c.png");
      await renderer.render(B);
      expect([liveImages().length, placeholders().length]).toEqual([0, 1]);
      expect(renderer.placeholders.addressOf("https://b.example/c.png")).toBeNull();
    });

    it("(b) should keep the consent for each later drawing of the same document", async () => {
      await renderer.render(A);
      consent();
      await renderer.render(A);
      expect([liveImages().length, placeholders().length]).toEqual([1, 0]);
    });
  });

  it("AT-EIG-12 should tell that a document is shown only when a full drawing has its blocks on the page (INV-43 (5))", () => {
    const lexer = (src: string) => renderer.lex(src);
    const [a, b] = ["# a\n\nOne\n", "# b\n\nTwo\n"].map((body) => MarkdownBlockModel.fromBody(body, lexer));
    const headings: (string | null | undefined)[] = [];
    vi.spyOn(imagesOf(renderer), "noteDocumentShown").mockImplementation(() => void headings.push(preview.querySelector("h1")?.textContent));
    renderer.renderBlocks(a);
    renderer.renderBlocks(b);
    expect(headings).toEqual(["a", "b"]);
    const shown = renderer.keepShownBlocks();
    renderer.replaceBlocks(b, a);
    renderer.redrawBlocks(a);
    renderer.putBackBlocks(shown);
    expect(headings).toEqual(["a", "b"]);
  });

  describe("AT-EIG-04 crafted srcset values are held before consent (INV-19)", () => {
    const CRAFTED = [
      ["the first ) closes the parentheses (data:)", ", data:image/png;base64,AAAA ((), https://evil.example/b.png 1x"],
      ["the first ) closes the parentheses (blob:)", ", blob:https://goodrelax.github.io/0f1e ((), https://evil.example/b.png 1x"],
      ["U+00A0 and ( stay in the URL", ", data:image/png;base64,AAAA\u00a0(, https://evil.example/b.png 1x"],
    ];
    const placeholderFor = (alt: string) => CONFIG.messages.externalImage.placeholder(alt, "evil.example");

    // Spec: INV-19, INV-110 (4).
    it.each(CRAFTED)("(a) should hold a crafted <img srcset> before consent: %s", async (_, srcset) => {
      vi.spyOn(window, "confirm").mockReturnValue(false);
      await renderer.render(`<img alt="c" src="${PNG_DATA}" srcset="${srcset}">`);
      expect(preview.querySelectorAll("img[srcset]").length).toBe(0);
      expect(placeholders().length).toBe(1);
      expect(placeholders()[0].textContent).toBe(placeholderFor("c"));
    });

    // Spec: INV-19.
    it.each(CRAFTED)("(b) should remove the crafted <picture><source srcset>: %s", async (_, srcset) => {
      vi.spyOn(window, "confirm").mockReturnValue(false);
      await renderer.render(`<picture><source srcset="${srcset}"><img alt="p" src="${PNG_DATA}"></picture>`);
      const source = preview.querySelector("source") as HTMLSourceElement;
      expect(source).not.toBeNull();
      expect(source.hasAttribute("srcset")).toBe(false);
    });

    // Spec: INV-19.
    it("(c) should still hold a srcset that only the comma split reads as external (the second reading)", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(false);
      await renderer.render(`<img alt="d" src="${PNG_DATA}" srcset=", data:image/png;base64,AAAA,https://evil.example/b.png 1x">`);
      expect(preview.querySelectorAll("img[srcset]").length).toBe(0);
      expect(placeholders()[0].textContent).toContain("evil.example");
    });

    const LEADING_SPACES = [
      ["U+00A0 before data:", ", \u00a0data:x 1x"],
      ["U+3000 before blob:", ", \u3000blob:x 1x"],
      ["U+FEFF before data:", ", \ufeffdata:x 1x"],
    ];

    // Spec: INV-19.
    it.each(LEADING_SPACES)("(d) should hold before consent an <img srcset> where %s is a relative URL", async (_, srcset) => {
      vi.spyOn(window, "confirm").mockReturnValue(false);
      await renderer.render(`<img alt="u" srcset="${srcset}">`);
      expect(preview.querySelectorAll("img[srcset]").length).toBe(0);
      expect(placeholders()[0].textContent).toBe(CONFIG.messages.externalImage.placeholder("u", new URL(document.baseURI).host));
    });

    // Spec: INV-19.
    it.each(LEADING_SPACES)("(d) should remove a <picture><source srcset> where %s is a relative URL", async (_, srcset) => {
      vi.spyOn(window, "confirm").mockReturnValue(false);
      await renderer.render(`<picture><source srcset="${srcset}"><img alt="p" src="${PNG_DATA}"></picture>`);
      expect((preview.querySelector("source") as HTMLSourceElement).hasAttribute("srcset")).toBe(false);
    });

    // Spec: INV-19.
    it("(d) should keep the candidate local when a C0 control before data: is stripped by URL parsing", async () => {
      await renderer.render(`<img alt="v" srcset=",\u000bdata:x 1x">`);
      expect(placeholders().length).toBe(0);
      expect((preview.querySelector("img") as HTMLImageElement).getAttribute("srcset")).toBe(",\u000bdata:x 1x");
    });
  });

  describe("AT-EIG-05 CSS url() with a leading Unicode space is a relative URL (INV-19)", () => {
    // Spec: INV-19.
    it.each([
      ["url( U+00A0 data:)", "background-image:url(\u00a0data:image/png,x)"],
      ["url(\" U+00A0 data:\")", 'background-image:url(&quot;\u00a0data:image/png,x&quot;)'],
      ["url( U+3000 blob:)", "background-image:url(\u3000blob:x)"],
    ])("(a) should remove %s before consent", async (_, css) => {
      await renderer.render(`<span style="${css}">a</span>`);
      const span = preview.querySelector("span") as HTMLSpanElement;
      expect(span).not.toBeNull();
      expect(span.hasAttribute("style")).toBe(false);
    });

    // Spec: INV-19.
    it("(b) should keep the value local when CSS whitespace before data: is skipped", async () => {
      await renderer.render('<span style="background-image:url(\tdata:image/png,x)">a</span>');
      expect((preview.querySelector("span") as HTMLSpanElement).getAttribute("style")).toContain("data:image/png,x");
    });
  });

  describe("AT-EIG-06 the CSS allow list (INV-19)", () => {
    const U = "https://one.example/a.png";
    const SVG_NS = "http://www.w3.org/2000/svg";

    /** Summary: The function shall return the value that stays on an attribute after the removal, or null. */
    const attributeAfter = (name: string, value: string) => {
      const el = name === "style" ? document.createElement("span") : document.createElementNS(SVG_NS, "rect");
      el.setAttribute(name, value);
      removeFetchingAttributes(el);
      return el.getAttribute(name);
    };

    // Spec: INV-19.
    const DROPPED = [
      ["an external url()", `background:url(${U})`],
      ["a url() in upper case", `background:URL(${U})`],
      ["a url() of a relative path", "background:url(a.png)"],
      ["a url() with white space before its argument", `background:url(\n\t ${U} )`],
      ["a url() in double quotes", `background:url("${U}")`],
      ["a url() in single quotes", `background:url('${U}')`],
      ["a comment beside a url()", `/*url(#*/background:url(${U})`],
      ["a comment that holds a data: url()", `/*url(data:*/background:url(${U})`],
      ["a comment beside a local url()", "/* a */background:url(#a)"],
      ["a comment inside url()", "background:url(/**/#a)"],
      ["an unclosed comment and a url()", "background:url(#a)/*"],
      ["a string that holds the start of a url()", `--a:"url(#";background:url(${U})`],
      ["a string that holds the start of a quoted url()", `--a:"url('data:";background:url(${U});--b:"')"`],
      ["a local url() followed by an external one", `background:url(#a),url(${U})`],
      ["a url() inside a local url()", `background:url(#a url(${U}))`],
      ["a url() whose fragment comes after another part", "background:url(a.svg#b)"],
      ["an unclosed url()", `background:url(${U}`],
      ["an unclosed local url()", "background:url(#a"],
      ["an unclosed quote in a local url()", 'background:url("#a)'],
      ["a line end inside a quoted local url()", 'background:url("#a\n")'],
      ["text after the string of a local url()", 'background:url("#a" b)'],
      ["an escape in a function name", `background:u\\72l(${U})`],
      ["an escape in a local url()", "background:url(#a\\29)"],
      ["image-set()", `background-image:image-set("${U}" 1x)`],
      ["-webkit-image-set() in mixed case", `background-image:-WebKit-Image-Set("${U}" 1x)`],
      ["image()", `background-image:image("${U}")`],
      ["src()", `background-image:src("${U}")`],
      ["cross-fade()", `background-image:cross-fade("${U}",red)`],
      ["-webkit-cross-fade()", `background-image:-webkit-cross-fade(url(#a),url(#b),50%)`],
      ["a data: URL of an SVG", "filter:url('data:image/svg+xml,x#f')"],
      ["a data: URL of an SVG in upper case", "background:url(DATA:IMAGE/SVG+XML;base64,AAAA)"],
      ["a data: URL without a type", "background:url(data:,x)"],
      ["a data: URL of HTML", 'background:url("data:text/html,x")'],
      ["a data: URL whose type only starts like a raster type", "background:url(data:image/png+xml,x)"],
      ["a data: URL with white space in its type", 'background:url("data: image/png,x")'],
      ["a blob: URL", "background:url(blob:https://one.example/0000)"],
      ["filter() as an image", `background-image:filter("${U}",blur(1px))`],
      ["attr()", "background-image:attr(data-u type(*))"],
      ["@import", `@import "${U}"`],
    ];

    it.each(DROPPED)("(a) should drop the style attribute whole for %s", (_, css) => {
      expect(attributeAfter("style", `color:red;${css}`)).toBeNull();
    });

    // Spec: INV-19.
    const KEPT = [
      ["a color", "color:#ff0000"],
      ["the palette's text color", "color:var(--text-red)"],
      ["a comment and no url()", "/* a note */color:red"],
      ["a CSS filter property", "filter:blur(1px) drop-shadow(0 0 2px red)"],
      ["a gradient", "background-image:linear-gradient(90deg,rgba(0,0,0,.5),hsl(0 0% 50%))"],
      ["calc() and a transform", "width:calc(100% - 2px);transform:rotate(45deg)"],
      ["a KaTeX length", "height:0.8141em;vertical-align:-0.0833em"],
      ["a fragment", "fill:url(#marker)"],
      ["a quoted fragment", "fill:url( \"#marker\" )"],
      ["an upper case url() of a fragment", "fill:URL(#marker)"],
      ["a data: URL", `background:url(${PNG_DATA})`],
      ["a data: URL in upper case", "background:url(DATA:IMAGE/PNG;base64,AAAA)"],
      ["a quoted data: URL", 'background:url( "data:image/webp;base64,AAAA" )'],
      ["a data: URL without base64", "background:url(data:image/gif,x)"],
      ["a data: URL of a JPEG", "background:url(data:image/jpeg;base64,AAAA)"],
      ["two local urls", "fill:url(#a);background:url('data:image/avif;base64,AAAA')"],
    ];

    it.each(KEPT)("(b) should keep the style attribute as written for %s", (_, css) => {
      expect(attributeAfter("style", css)).toBe(css);
    });

    // Spec: INV-19.
    it.each(["fill", "stroke", "filter", "mask", "clip-path", "marker-start", "marker-mid", "marker-end", "cursor"])(
      "(c) should keep a fragment url() and drop an external one in the SVG attribute %s, as the same rule says",
      (name) => {
        expect(attributeAfter(name, "url(#a)")).toBe("url(#a)");
        expect(attributeAfter(name, `url(${U})`)).toBeNull();
        expect(attributeAfter(name, `/*url(#*/url(${U})`)).toBeNull();
      },
    );

    // Spec: INV-19.
    it("(f) should hold the rule for a rendered document, and keep color spans and formulas", async () => {
      await renderer.render(
        `<p style="/*url(#*/background:url(${U})">a</p>\n\n` +
          '<span style="color:#cf222e">red</span> $\\sqrt{x}$\n\n' +
          '<svg><rect fill="url(#g)"></rect></svg>',
      );
      expect(preview.innerHTML).not.toContain("one.example");
      expect((preview.querySelector("span[style]") as HTMLElement).getAttribute("style")).toBe("color:#cf222e");
      expect((preview.querySelector("rect") as SVGElement).getAttribute("fill")).toBe("url(#g)");
      expect(preview.querySelectorAll(".katex [style]").length).toBeGreaterThan(0);
    });

    // Spec: INV-19.
    it("(h) should keep every style that KaTeX and the palette write as written", async () => {
      const formulas = [
        "\\frac{a}{b}",
        "\\sqrt[3]{x+y}",
        "\\overbrace{a+b}^{n}",
        "\\color{red}{x}",
        "\\colorbox{yellow}{y}",
        "\\cancel{x}",
        "\\left(\\int_0^1 x\\right)",
        "\\widehat{abc}\\xrightarrow{f}",
        "\\rule{1em}{2pt}\\kern3pt\\underline{q}",
      ];
      const colors = ["red", "blue", "green"].map((c) => `<span style="color:${c}">c</span>`);
      const md = [...formulas.map((f) => `$${f}$`), colors.join(" ")].join("\n\n");
      const raw = document.createElement("div");
      raw.innerHTML = createMarked().parse(md) as string;
      const styles = (root: Element) => [...root.querySelectorAll("[style]")].map((el) => el.getAttribute("style"));
      await renderer.render(md);
      expect(styles(raw).length).toBeGreaterThan(50);
      expect(styles(preview)).toEqual(styles(raw));
    });

    // Spec: INV-19.
    it("(i) should take an SVG href as a fragment only when # comes first after the characters URL parsing strips", () => {
      const hrefAfter = (value: string) => {
        const image = document.createElementNS(SVG_NS, "image");
        image.setAttribute("href", value);
        removeFetchingAttributes(image);
        return image.getAttribute("href");
      };
      expect(hrefAfter(" #a")).toBe(" #a");
      expect(hrefAfter("\u00a0#a")).toBeNull();
      expect(hrefAfter("\u3000#a")).toBeNull();
    });

    // Spec: INV-19.
    it("(g) should read a long value with many local urls within 1,000 ms", () => {
      const css = "background:" + "url('#".repeat(20000) + "\"".repeat(20000);
      const start = performance.now();
      expect(attributeAfter("style", css)).toBeNull();
      expect(performance.now() - start).toBeLessThan(1000);
    });
  });

  describe("AT-EIG-08 an SVG href that is a data: URL (INV-19 (11))", () => {
    const SVG_NS = "http://www.w3.org/2000/svg";
    // Why: Each of these reads its definition or its picture from an href.
    const READERS = ["use", "linearGradient", "radialGradient", "pattern", "filter", "feImage", "textPath", "mpath", "tref", "cursor", "altGlyph", "image"];
    const kept = (name: string, attribute: string, value: string) => {
      const element = document.createElementNS(SVG_NS, name);
      element.setAttribute(attribute, value);
      removeFetchingAttributes(element);
      return element.getAttribute(attribute);
    };

    it.each(READERS)("(a) should keep on <%s> a reference into the document, and a data: URL on <image> only", (name) => {
      for (const attribute of ["href", "xlink:href"]) {
        expect(kept(name, attribute, "#a")).toBe("#a");
        for (const url of ["data:image/svg+xml,x#a", " data:image/svg+xml,x#a", "blob:https://a.example/x#a"]) expect(kept(name, attribute, url), url).toBe(name === "image" ? url : null);
      }
    });

    // Why: The check stands behind the cleaning, so this shows that it changes no picture that a document shows today.
    it("(b) should take nothing that the cleaning lets through today", () => {
      const cleaning = new DompurifyDocumentSanitizer();
      const elements = READERS.map((name) => `<${name} href="${PNG_DATA}" xlink:href="${PNG_DATA}">x</${name}>`).join("");
      const drawn = document.createElement("div");
      drawn.innerHTML = cleaning.sanitize(`<svg>${elements}</svg>`);
      const holders = [...drawn.querySelectorAll("*")].filter((element) => element.hasAttribute("href") || element.hasAttribute("xlink:href"));
      expect(holders.map((element) => element.localName)).toEqual(["image"]);
    });
  });
});
