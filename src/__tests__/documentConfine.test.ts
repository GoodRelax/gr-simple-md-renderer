import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ExternalImageGate from "../js/classes/ExternalImageGate.ts";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import { confineElement, guardAppParts } from "../js/documentConfine.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import { marked } from "marked";

// Spec: INV-140, INV-124.

// Summary: The constant shall hold every attribute of the HTML standard (and the drafts that browsers try out) by which an element opens over the page, opens another one there, or takes the focus or a key of the page.
const OPENING_ATTRIBUTES = [
  "popover", "popovertarget", "popovertargetaction", "command", "commandfor", "closedby", "interestfor", "interesttarget",
  "interestaction", "invoketarget", "invokeaction", "autofocus", "accesskey", "contextmenu", "contenteditable", "formmethod",
];
// Summary: The constant shall hold every attribute of the HTML standard and of WAI-ARIA whose value holds ids of other elements, but the ones above.
const ID_ATTRIBUTES = [
  "for", "form", "headers", "itemref", "list", "anchor", "aria-actions", "aria-activedescendant", "aria-controls",
  "aria-describedby", "aria-details", "aria-errormessage", "aria-flowto", "aria-labelledby", "aria-owns",
];
// Summary: The constant shall hold those whose whole value is one id (the for of a label too, and that of an output is a list).
const ONE_ID_ATTRIBUTES = ["form", "list", "anchor", "aria-activedescendant"];
const withAll = (tag: string, names: string[], value: string) => `<${tag} class="all" ${names.map((name) => `${name}="${value}"`).join(" ")}>t</${tag}>`;

const readCss = (name: string) => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../css", name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const css = readCss("style.css");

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

  it("AT-CNF-01 (INV-140 (1)) should make the preview the box and the layer of all it holds on the screen, and let the page scroll sideways where the page itself scrolls", () => {
    expect(css).toMatch(/@media screen \{\s*#preview \{\s*z-index: 0;\s*contain: layout;\s*\}\s*\}\s*@media screen and \(any-pointer: coarse\) \{\s*#preview \{\s*contain: none;\s*will-change: contain;\s*\}\s*\}/);
  });

  it.each(["static", "relative", "absolute"])("AT-CNF-02 (INV-140 (3)) should keep the position %s, which goes with the text, and the style as it is written", async (position) => {
    const style = `Position:${position};  color: RED`;
    expect((await shown(`<div id="x" style="${style}">t</div>`)).getAttribute("style")).toBe(style);
  });

  it.each(["fixed", "sticky", "FIXED !important", "var(--p)"])("AT-CNF-03 (INV-140 (3)) should take the position %s off and keep the rest of the style", async (position) => {
    const { style } = await shown(`<div id="x" style="color: red; position: ${position}">t</div>`);
    expect([style.position, style.color]).toEqual(["", "red"]);
  });

  it.each(["div", "button", "dialog", "input", "a", "form", "label"])("AT-CNF-04 (INV-140 (1)(4)) should keep on a %s no attribute that opens an element over the page or takes the focus", async (tag) => {
    await shown(withAll(tag, OPENING_ATTRIBUTES, "x"));
    expect((preview.querySelector(".all") as HTMLElement).getAttributeNames()).toEqual(["class"]);
  });

  it("AT-CNF-03b (INV-140 (3)) should clean the style of a form that has a field named style", () => {
    preview.innerHTML = '<form style="position: fixed; color: red"><input name="style"></form>';
    const form = preview.firstElementChild as HTMLFormElement;
    // Why: A browser gives the field in the place of the style, and jsdom does not.
    Object.defineProperty(form, "style", { value: form.firstElementChild });
    confineElement(form);
    expect(form.getAttribute("style")).toBe("color: red;");
  });

  it("AT-CNF-11 (INV-140 (6)) should clean a form whose fields hide the parts of an element that the cleaning reads", () => {
    preview.innerHTML = '<form class="modal mine" style="position: fixed" background="https://a.example/x.png"><input></form>';
    const form = preview.firstElementChild as HTMLFormElement;
    // Why: A browser gives the field in the place of each part, and jsdom does not. DOMPurify takes away a form that hides the other parts, before these checks.
    for (const name of ["getAttribute", "hasAttribute", "hasAttributes", "getAttributeNames", "localName", "classList", "className", "id", "matches", "closest"]) Object.defineProperty(form, name, { value: form.firstElementChild });
    new ExternalImageGate(preview).neutralize(form);
    confineElement(form);
    expect([...form.attributes].map(({ name, value }) => `${name}=${value}`)).toEqual(["class=mine", "style="]);
  });

  it("AT-CNF-05 (INV-124 (1-g)) should take the links off the elements of a formula in MathML, and keep those of a link", async () => {
    const math = await shown('<math id="x" href="b.md"><mi xlink:href="c.md">x</mi></math><a href="d.md">d</a>');
    expect([math, math.firstElementChild as Element].flatMap((element) => element.getAttributeNames())).toEqual(["id"]);
    expect((preview.querySelector("a") as HTMLElement).getAttribute("href")).toBe("d.md");
  });

  describe("a document that names a part of the app (INV-140 (4))", () => {
    let part: HTMLButtonElement;
    beforeEach(() => {
      part = document.createElement("button");
      part.id = "part";
      document.body.prepend(part);
      guardAppParts(preview, ["part"]);
    });
    afterEach(() => {
      part.remove();
      guardAppParts(document.createElement("div"), []);
    });

    it.each(["part", " part\t", "part part"])("AT-CNF-06 should take off every attribute that names it alone: %j", async (value) => {
      for (const tag of ["label", "output", "input", "td", "div"]) {
        const names = value === "part" ? ID_ATTRIBUTES : ID_ATTRIBUTES.filter((name) => !ONE_ID_ATTRIBUTES.includes(name) && (name !== "for" || tag === "output"));
        await shown(tag === "td" ? `<table><tr>${withAll(tag, names, value)}</tr></table>` : withAll(tag, names, value));
        expect((preview.querySelector(".all") as HTMLElement).getAttributeNames()).toEqual(["class"]);
      }
    });

    it("AT-CNF-06a should take only its id out of a list of ids, and leave a list without it as it is written", async () => {
      const label = await shown('<p id="x" aria-labelledby="part  d1 d2" aria-describedby="d1  d2">t</p>');
      expect([label.getAttribute("aria-labelledby"), label.getAttribute("aria-describedby")]).toEqual(["d1 d2", "d1  d2"]);
    });

    it("AT-CNF-06b should keep what names an element of the document", async () => {
      const box = await shown('<input id="x" type="checkbox" list="l"><label for="x" aria-describedby="n">t</label><a href="#n" aria-labelledby="x n">1</a><p id="n">n</p>');
      expect(box.getAttribute("list")).toBe("l");
      const label = preview.querySelector("label") as HTMLLabelElement;
      expect([label.htmlFor, label.getAttribute("aria-describedby"), preview.querySelector("a")?.getAttribute("aria-labelledby")]).toEqual(["x", "n", "x n"]);
      label.click();
      expect((box as HTMLInputElement).checked).toBe(true);
    });

    it("AT-CNF-06c should read the value of an attribute that names one element as one id, with any space in it", async () => {
      for (const [tag, name] of [["label", "for"], ["input", "list"], ["div", "aria-activedescendant"]]) {
        expect((await shown(`<${tag} id="x" ${name}="part d1"></${tag}>`)).getAttribute(name), name).toBe("part d1");
        expect((await shown(`<${tag} id="x" ${name}="part"></${tag}>`)).hasAttribute(name), name).toBe(false);
      }
      expect((await shown('<output id="x" for="part d1">t</output>')).getAttribute("for")).toBe("d1");
    });

    it("AT-CNF-06d should divide a list of ids at the spaces of HTML only", async () => {
      const kept = "part\u00a0d1 part\u3000d2 part\u000bd3";
      const box = await shown(`<p id="x" aria-labelledby="${kept}" aria-owns="d1&#9;part&#10;d2&#12;part&#13;d3 part">t</p>`);
      expect([box.getAttribute("aria-labelledby"), box.getAttribute("aria-owns")]).toEqual([kept, "d1 d2 d3"]);
    });

    it("AT-CNF-07 should press nothing of the app from a label, also when the app makes the part later", async () => {
      let presses = 0;
      part.addEventListener("click", () => presses++);
      await shown('<label for="part">a</label><label for="later">b</label>');
      part.id = "later";
      preview.querySelectorAll("label").forEach((label) => label.click());
      expect(presses).toBe(0);
    });

    it("AT-CNF-08 should let an animation move only its own parent", async () => {
      await shown('<svg><rect id="x"><animateTransform class="all" href="#part" xlink:href="#part"/></rect></svg>');
      expect(preview.querySelector(".all")?.getAttributeNames()).toEqual(["class"]);
    });
  });

  describe("a document that has a class of a part of the app (INV-140 (5))", () => {
    const rules = `${css}${readCss("print.css")}`.matchAll(/[^{};]+(?=\{)/g);
    const classesOf = (selector: string) => [...selector.replace(/\[[^\]]*\]/g, "").matchAll(/\.([A-Za-z_-][\w-]*)/g)].map((match) => match[1]);
    const named = [...new Set([...rules].flatMap(([selector]) => classesOf(selector)))];
    const isOfLibrary = (name: string) => /^(?:hljs|katex)/.test(name);

    it("AT-CNF-09 should leave none of the classes that the style sheets name on it, but those of code and of formulas", async () => {
      const box = await shown(`<div id="x" class="${named.join(" ")}">t</div>`);
      const left = [...box.classList];
      expect(named).toEqual(expect.arrayContaining(["modal", "edit-palette", "dark", "mermaid", "md-block-editor", "grsmd-paper-text"]));
      expect(left.filter((name) => !isOfLibrary(name)).sort()).toEqual(["class_", "function_", "inherited__", "language_", "math-pending"]);
      expect(left.filter(isOfLibrary)).toEqual(named.filter(isOfLibrary));
      for (const name of named.filter((each) => !left.includes(each))) expect((await shown(`<div id="x" class="${name}">t</div>`)).getAttributeNames(), name).toEqual(["id"]);
    });

    it("AT-CNF-10 should keep every other class, and take one off in an SVG too", async () => {
      const box = await shown('<div id="x" class="mine  modal\u00a0x Modal">t</div><p class="mine&#10;modal&#9;dark yours">p</p><svg><g class="modal mine"/></svg>');
      expect(box.getAttribute("class")).toBe("mine  modal\u00a0x Modal");
      expect([preview.querySelector("p"), preview.querySelector("g")].map((element) => element?.getAttribute("class"))).toEqual(["mine yours", "mine"]);
    });
  });
});
