// Spec: INV-120 (6), FS-31, FS-14, AT-DG, AT-EIG.
// Summary: The tests shall cover the heights held during a redraw of PlantUML and images.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG } from "../js/config.ts";
import { KATEX_OPTIONS, lazyMath } from "../js/lazyMath.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import { plantUmlPartsOf } from "./helpers/consentParts.ts";
import { markdownRendererOf } from "./helpers/markdownRendererOf.ts";

const DIAGRAM = "```plantuml\n@startuml\nA -> B\n@enduml\n```";
const printCss = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../css/print.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const LOCAL = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
const EXTERNAL = "https://example.test/picture.png";

/** Spec: INV-120 (6). @purity non-pure */
function showLoaded(img: HTMLImageElement, height: number, box: HTMLElement = img) {
  vi.spyOn(img, "complete", "get").mockReturnValue(true);
  vi.spyOn(img, "naturalWidth", "get").mockReturnValue(120);
  vi.spyOn(box, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 120, height));
  img.dispatchEvent(new Event("load"));
}

describe("Media heights during a redraw (INV-120 (6))", () => {
  let preview: HTMLDivElement;

  beforeEach(() => {
    preview = document.createElement("div");
    preview.id = "preview";
    document.body.append(preview);
  });

  afterEach(() => {
    preview.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** Spec: FS-31. @purity non-pure */
  function markdown() {
    const renderer = markdownRendererOf(preview, new MarkedParser(new Marked()));
    return {
      renderer,
      draw(body: string, keep = false) {
        renderer.renderBlocks(MarkdownBlockModel.fromBody(body, (source) => renderer.lex(source)), keep);
      },
    };
  }

  /** Spec: AT-DG. @purity non-pure */
  function plantUml() {
    const md = markdown();
    const encode = vi.fn(() => "diagram");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { renderer, sending } = plantUmlPartsOf(preview, { encode });
    return {
      ...md,
      confirm,
      encode,
      renderer,
      send: (theme = "light") => sending.runPlantUmlStep({ theme, mode: "consent" }),
    };
  }

  const boxes = () => [...preview.querySelectorAll<HTMLElement>(".plantuml-wrapper")];
  const images = () => [...preview.querySelectorAll("img")];

  /** Spec: AT-DG. @purity non-pure */
  async function drawLoadedDiagram(t: ReturnType<typeof plantUml>) {
    t.draw(DIAGRAM);
    const sending = t.send();
    showLoaded(images()[0], 160, boxes()[0]);
    await sending;
  }

  it("AT-DG-11a should keep PlantUML heights in order through loading and release each one on load", async () => {
    const t = plantUml();
    const body = `${DIAGRAM}\n\nText\n\n${DIAGRAM}`;
    t.draw(body);
    const initial = t.send();
    expect(boxes().map((box) => box.style.minHeight)).toEqual(["", ""]);
    const [first, second] = boxes();
    const [firstImage, secondImage] = images();
    showLoaded(firstImage, 156, first);
    showLoaded(secondImage, 229, second);
    await initial;

    t.draw(body, true);
    const redrawing = t.send("dark");
    expect(boxes().map((box) => box.style.minHeight)).toEqual(["156px", "229px"]);
    images()[1].dispatchEvent(new Event("load"));
    expect(boxes().map((box) => box.style.minHeight)).toEqual(["156px", ""]);
    images()[0].dispatchEvent(new Event("load"));
    await redrawing;
    expect(boxes().map((box) => box.style.minHeight)).toEqual(["", ""]);
    expect(t.confirm).toHaveBeenCalledTimes(2);
    expect(t.encode).toHaveBeenCalledTimes(4);
  });

  it("AT-DG-11b should skip PlantUML heights when the number of diagrams changes", async () => {
    const t = plantUml();
    await drawLoadedDiagram(t);
    t.draw(`${DIAGRAM}\n\n${DIAGRAM}`, true);
    const redrawing = t.send();
    expect(boxes().map((box) => box.style.minHeight)).toEqual(["", ""]);
    images().forEach((img) => img.dispatchEvent(new Event("load")));
    await redrawing;
  });

  it.each(["error", "timeout"])("AT-DG-11c should drop the kept height when PlantUML ends with %s", async (outcome) => {
    vi.useFakeTimers();
    const t = plantUml();
    await drawLoadedDiagram(t);
    t.draw(DIAGRAM, true);
    const redrawing = t.send();
    const [box] = boxes();
    expect(box.style.minHeight).toBe("160px");
    if (outcome === "timeout") await vi.advanceTimersByTimeAsync(CONFIG.plantuml.imageLoadTimeout);
    else images()[0].dispatchEvent(new Event("error"));
    await redrawing;

    const message = outcome === "timeout"
      ? CONFIG.messages.plantuml.timeout(CONFIG.plantuml.imageLoadTimeout / 1000)
      : CONFIG.messages.plantuml.serverError;
    expect(box.querySelector(".plantuml-error")?.textContent).toBe(message);
    expect(box.style.minHeight).toBe("");
  });

  it("AT-DG-11d should carry the height through the waiting box and release it at Cancel", async () => {
    const t = plantUml();
    await drawLoadedDiagram(t);
    t.draw(DIAGRAM, true);
    const [{ place }] = t.renderer.sourcesIn();
    const waiting = t.renderer.showLoading(place as HTMLElement);
    expect(waiting.style.minHeight).toBe("160px");
    const [held] = t.renderer.boxesOf("loading");
    t.renderer.showNotSent(held);

    expect(preview.querySelector<HTMLElement>(".plantuml-error")?.style.minHeight).toBe("");
    expect(t.encode).toHaveBeenCalledTimes(1);
    expect(images()).toHaveLength(0);
  });

  it("AT-EIG-18a should keep a consented external image and a local image in order until they settle", async () => {
    const t = markdown();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const body = `![remote](${EXTERNAL})\n\n<img src="${LOCAL}" style="min-height: 12px">\n\nText`;
    t.draw(body);
    expect(images().map((img) => img.getAttribute("src"))).toEqual([LOCAL]);
    t.renderer.placeholders.placeholders()[0].click();
    const [remote, local] = images();
    const previousUrl = remote.src;
    showLoaded(remote, 145);
    showLoaded(local, 208);

    const writes = vi.spyOn(Element.prototype, "setAttribute");
    t.renderer.placeholders.setReloadMark("2");
    t.draw(body, true);
    const [nextRemote, nextLocal] = images();
    expect(images().map((img) => img.style.minHeight)).toEqual(["145px", "208px"]);
    expect(nextRemote.src).not.toBe(previousUrl);
    expect(nextLocal.getAttribute("src")).toBe(LOCAL);
    expect(writes.mock.calls.filter(([name]) => name === "src")).toEqual([["src", nextRemote.src]]);
    nextRemote.dispatchEvent(new Event("error"));
    nextLocal.dispatchEvent(new Event("load"));
    await Promise.resolve();
    // Why: INV-110 (8), the retry loads the written URL, so the height stays.
    expect(nextRemote.getAttribute("src")).toBe(EXTERNAL);
    expect(images().map((img) => img.style.minHeight)).toEqual(["145px", "12px"]);
    nextRemote.dispatchEvent(new Event("error"));
    await Promise.resolve();
    expect(images().map((img) => img.style.minHeight)).toEqual(["", "12px"]);
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("AT-EIG-18b should reuse the held height on another redraw before the image settles", () => {
    const t = markdown();
    const body = `![local](${LOCAL})\n\nText`;
    t.draw(body);
    expect(images()[0].style.minHeight).toBe("");
    showLoaded(images()[0], 184);
    t.draw(body, true);
    const [waiting] = images();
    expect(waiting.style.minHeight).toBe("184px");
    t.draw(body, true);
    const [next] = images();
    waiting.dispatchEvent(new Event("load"));
    expect(next.style.minHeight).toBe("184px");
    next.dispatchEvent(new Event("load"));
    expect(next.style.minHeight).toBe("");
  });

  it("AT-EIG-18c should keep the height when the first error leads to an image retry", async () => {
    const t = markdown();
    const body = `![remote](${EXTERNAL})`;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    t.draw(body);
    t.renderer.placeholders.placeholders()[0].click();
    showLoaded(images()[0], 172);
    t.renderer.placeholders.setReloadMark("2");
    t.draw(body, true);
    const [img] = images();
    img.addEventListener("error", () => { img.src = EXTERNAL; }, { once: true });
    img.dispatchEvent(new Event("error"));
    await Promise.resolve();
    expect(img.style.minHeight).toBe("172px");

    img.dispatchEvent(new Event("error"));
    await Promise.resolve();
    expect(img.style.minHeight).toBe("");
  });

  it("AT-EIG-18d should keep a loaded image's height when KaTeX replaces its block", /** @purity non-pure */ () => {
    const math = lazyMath(markedKatex, KATEX_OPTIONS);
    const marked = new Marked().use(math.extension);
    const renderer = markdownRendererOf(preview, new MarkedParser(marked), { math });
    const body = `$x$ <img src="${LOCAL}" style="display: block">`;
    const model = MarkdownBlockModel.fromBody(body, /** @purity non-pure */ (source) => renderer.lex(source));
    renderer.renderBlocks(model);
    const [loaded] = images();
    showLoaded(loaded, 144);

    renderer.useLibrary("katex", { renderToString: /** @purity pure */ () => '<span class="katex">x</span>' });
    expect(renderer.replaceBlocks(model, model, null, true)).toHaveLength(1);
    const [waiting] = images();
    expect(waiting).not.toBe(loaded);
    expect(waiting.style.minHeight).toBe("144px");
    waiting.dispatchEvent(new Event("load"));
    expect(waiting.style.minHeight).toBe("");
  });

  it("AT-EIG-19a should skip image heights when the number of pictures changes", () => {
    const t = markdown();
    const picture = `![local](${LOCAL})`;
    t.draw(picture);
    showLoaded(images()[0], 184);
    t.draw(`${picture}\n\n${picture}`, true);
    expect(images().map((img) => img.style.minHeight)).toEqual(["", ""]);
  });

  it("AT-EIG-19b should leave inline text and unconsented placeholders at their own height", () => {
    const t = markdown();
    const body = `![remote](${EXTERNAL})\n\nText ![inline](${LOCAL}) continues.\n\n![local](${LOCAL})`;
    t.draw(body);
    const [inline, local] = images();
    showLoaded(inline, 25);
    showLoaded(local, 140);
    t.draw(body, true);
    expect(t.renderer.placeholders.placeholders().map((box) => box.style.minHeight)).toEqual([""]);
    expect(images().map((img) => img.style.minHeight)).toEqual(["", "140px"]);
    images()[1].dispatchEvent(new Event("load"));
  });

  it("AT-EIG-19c (FS-14) should override active image and PlantUML heights in print CSS", async () => {
    const t = plantUml();
    const body = `${DIAGRAM}\n\n<img src="${LOCAL}" style="min-height: 12px">`;
    t.draw(body);
    const initial = t.send();
    showLoaded(images()[0], 160, boxes()[0]);
    showLoaded(images()[1], 128);
    await initial;
    t.draw(body, true);
    const redrawing = t.send();
    const [box] = boxes();
    const [diagram, img] = images();
    expect([box.style.minHeight, img.style.minHeight]).toEqual(["160px", "128px"]);

    // Why: jsdom does not lay out pages for print, so check the print rule against the pending boxes.
    const print = printCss.match(/@media print\s*\{([\s\S]*)\}\s*$/)?.[1] ?? "";
    const override = print.match(/(#preview \.grsmd-media-height)\s*\{\s*min-height:\s*var\(--grsmd-media-paper-min-height,\s*revert\)\s*!important;/);
    expect(override).not.toBeNull();
    const selector = override?.[1] ?? ".missing-print-rule";
    expect([box.matches(selector), img.matches(selector)]).toEqual([true, true]);
    expect(img.style.getPropertyValue("--grsmd-media-paper-min-height")).toBe("12px");
    diagram.dispatchEvent(new Event("load"));
    img.dispatchEvent(new Event("load"));
    await redrawing;
  });

  it("AT-EIG-19d should keep an image on its own line between hard breaks", /** @purity non-pure */ () => {
    const t = markdown();
    const body = `Caption  \n**![standalone](${LOCAL})**  \nMore caption\n\nCaption  \n![inline](${LOCAL}) continues.`;
    t.draw(body);
    const [standalone, inline] = images();
    showLoaded(standalone, 140);
    showLoaded(inline, 25);

    t.draw(body, true);
    const [nextStandalone, nextInline] = images();
    expect(nextStandalone.style.minHeight).toBe("140px");
    expect(nextInline.style.minHeight).toBe("");
    nextStandalone.dispatchEvent(new Event("load"));
  });

  it("AT-EIG-19e should hold the image class and minimum height until load", /** @purity non-pure */ () => {
    const t = markdown();
    const body = `<img src="${LOCAL}" style="box-sizing: content-box; padding: 8px; border: 2px solid">`;
    t.draw(body);
    showLoaded(images()[0], 148);

    t.draw(body, true);
    const [waiting] = images();
    expect(waiting.classList.contains("grsmd-media-height")).toBe(true);
    expect(waiting.style.minHeight).toBe("148px");
    expect(waiting.style.boxSizing).toBe("content-box");
    waiting.dispatchEvent(new Event("load"));
    expect(waiting.classList.contains("grsmd-media-height")).toBe(false);
    expect(waiting.style.minHeight).toBe("");
  });
});
