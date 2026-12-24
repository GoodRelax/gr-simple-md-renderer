import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import { marked } from "marked";

// Spec: INV-140, INV-124.

const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../css/style.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

describe("AT-CNF what a document holds stays inside the preview (INV-140)", () => {
  let preview: HTMLDivElement;
  const shown = async (html: string) => {
    await new MarkdownRenderer(preview, new MarkedParser(marked), null, new DompurifyDocumentSanitizer()).render(html);
    return preview.querySelector("#x") as HTMLElement;
  };

  beforeEach(() => {
    preview = document.createElement("div");
    document.body.append(preview);
  });
  afterEach(() => preview.remove());

  it("AT-CNF-01 (INV-140 (1)) should make the preview the box and the layer of all it holds, on the screen", () => {
    expect(css).toMatch(/@media screen \{\s*#preview \{\s*contain: layout;\s*\}\s*\}/);
  });

  it.each(["static", "relative", "absolute"])("AT-CNF-02 (INV-140 (3)) should keep the position %s, which goes with the text, and the style as it is written", async (position) => {
    const style = `Position:${position};  color: RED`;
    expect((await shown(`<div id="x" style="${style}">t</div>`)).getAttribute("style")).toBe(style);
  });

  it.each(["fixed", "sticky", "FIXED !important", "var(--p)"])("AT-CNF-03 (INV-140 (3)) should take the position %s off and keep the rest of the style", async (position) => {
    const { style } = await shown(`<div id="x" style="color: red; position: ${position}">t</div>`);
    expect([style.position, style.color]).toEqual(["", "red"]);
  });

  it("AT-CNF-04 (INV-140 (1)) should keep no attribute that shows an element over the whole page", async () => {
    const element = await shown('<div id="x" popover>t</div><button popovertarget="x" popovertargetaction="show">b</button>');
    expect(element.getAttributeNames()).toEqual(["id"]);
    expect((preview.querySelector("button") as HTMLElement).getAttributeNames()).toEqual([]);
  });

  it("AT-CNF-05 (INV-124 (1-e)) should take the links off the elements of a formula in MathML, and keep those of a link", async () => {
    const math = await shown('<math id="x" href="b.md"><mi xlink:href="c.md">x</mi></math><a href="d.md">d</a>');
    expect([math, math.firstElementChild as Element].flatMap((element) => element.getAttributeNames())).toEqual(["id"]);
    expect((preview.querySelector("a") as HTMLElement).getAttribute("href")).toBe("d.md");
  });
});
