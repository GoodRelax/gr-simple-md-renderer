// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { preprocessCSS, resolveConfig } from "vite";
import { ofOwnParts, ownClassNames } from "../../tools/ownPartRules.mjs";

// Spec: INV-140 (5).

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const PLACE = ":where(:not(#preview > * *))";

describe("AT-OPR the rules of the parts of the app reach no element of a document (INV-140 (5))", () => {
  it.each([
    ["#keyHint", `#keyHint${PLACE}`],
    [".dark #controls button:hover, a", `.dark #controls${PLACE} button:hover, a`],
    ["#preview td", `#preview${PLACE} td`],
    ["#codeEditBody.a .b", `#codeEditBody${PLACE}.a .b`],
    ['#preview span[style*="#CF222E" i]', `#preview${PLACE} span[style*="#CF222E" i]`],
    [".hljs a", ".hljs a"],
  ])("AT-OPR-01 should write %s as %s", (selector, expected) => {
    expect(ofOwnParts(selector)).toBe(expected);
  });

  describe("the style sheets that the build makes", () => {
    let named: string[] = [];
    beforeAll(async () => {
      const config = await resolveConfig({ configFile: resolve(root, "vite.config.js") }, "build");
      let css = "";
      for (const name of ["style.css", "print.css"]) {
        const file = resolve(root, "src/css", name);
        css += (await preprocessCSS(readFileSync(file, "utf8"), file, config)).code;
      }
      const selectors = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{/g)].map((match) => match[1].replace(/\[[^\]]*\]/g, "")).filter((selector) => !selector.trim().startsWith("@"));
      named = selectors.flatMap((selector) => selector.replaceAll(PLACE, "\u0001").match(/#[A-Za-z][\w-]*\u0001?/g) ?? []);
    });

    it("AT-OPR-02 should name every part of the app with the place where it can stand", () => {
      expect(named.length).toBeGreaterThan(80);
      expect(named.filter((name) => !name.endsWith("\u0001"))).toEqual([]);
    });

    it("AT-OPR-03 should reach each part where it stands, in the preview too without a list of these parts, and no element of a document with the same id", () => {
      const { document } = new JSDOM(readFileSync(resolve(root, "src/index.html"), "utf8")).window;
      const preview = document.querySelector("body > #preview") as Element;
      const ids = [...new Set([...named.map((name) => name.slice(1, -1)), "aNewPart"])];
      const made = ids.filter((id) => document.getElementById(id) === null);
      expect(made).toContain("affordanceText");
      const parts = ids.map((id) => document.getElementById(id) ?? preview.appendChild(Object.assign(document.createElement("div"), { id })));
      expect(parts.filter((part) => !part.matches(`#${part.id}${PLACE}`)).map((part) => part.id)).toEqual([]);
      preview.insertAdjacentHTML("beforeend", `<div class="md-block">${ids.map((id) => `<p id="${id}"><b id="${id}">t</b></p>`).join("")}</div>`);
      const ofDocument = [...preview.querySelectorAll(".md-block [id]")];
      expect(ofDocument).toHaveLength(ids.length * 2);
      expect(ofDocument.filter((element) => element.matches(`#${element.id}${PLACE}`)).map((element) => element.id)).toEqual([]);
    });
  });

  it("AT-OPR-04 should list each class of a rule once, a new one too, but not the classes of code and of formulas, a part of a value or a word of a comment", () => {
    const css = '/* .no {} */ @media (min-width: 1.5em) { .b.a:not(.c) > p[title=".no"], .hljs-title.function_ { margin: .5em; background: url(x.png) } } .a, .katex, .math-pending, .-d { }';
    expect(ownClassNames(css)).toEqual(["-d", "a", "b", "c"]);
  });

  it.each([".a\\:b { }", "@media print { .c, .\u898b { } }"])("AT-OPR-05 should stop the build at a name that it cannot read: %s", (css) => {
    expect(() => ownClassNames(css)).toThrow("in ASCII without an escape");
    expect(ownClassNames('.a[title="\u898b"]::before { content: "\\201C \u898b"; } /* .\u898b { */')).toEqual(["a"]);
  });
});
