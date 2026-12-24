// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { preprocessCSS, resolveConfig } from "vite";
import { ofOwnParts } from "../../tools/ownPartRules.mjs";

// Spec: INV-140 (5).

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUTSIDE = ":where(:not(#preview *))";
const INSIDE = ":where(body > #preview > *)";

describe("AT-OPR the rules of the parts of the app reach no element of a document (INV-140 (5))", () => {
  it.each([
    ["#keyHint", `#keyHint${OUTSIDE}`],
    [".dark #controls button:hover, a", `.dark #controls${OUTSIDE} button:hover, a`],
    ["#preview td", `#preview${OUTSIDE} td`],
    ["#codeEditBody.a .b", `#codeEditBody${INSIDE}.a .b`],
    ['#preview span[style*="#CF222E" i]', `#preview${OUTSIDE} span[style*="#CF222E" i]`],
    [".hljs a", ".hljs a"],
  ])("AT-OPR-01 should write %s as %s", (selector, expected) => {
    expect(ofOwnParts(selector)).toBe(expected);
  });

  describe("the style sheets that the build makes", () => {
    let css = "";
    beforeAll(async () => {
      const config = await resolveConfig({ configFile: resolve(root, "vite.config.js") }, "build");
      for (const name of ["style.css", "print.css"]) {
        const file = resolve(root, "src/css", name);
        css += (await preprocessCSS(readFileSync(file, "utf8"), file, config)).code;
      }
    });

    it("AT-OPR-02 should name every part of the app with the place where it stands", () => {
      const selectors = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{/g)].map((match) => match[1].replace(/\[[^\]]*\]/g, "")).filter((selector) => !selector.trim().startsWith("@"));
      const named = selectors.flatMap((selector) => selector.replaceAll(OUTSIDE, "\u0001").replaceAll(INSIDE, "\u0001").match(/#[A-Za-z][\w-]*\u0001?/g) ?? []);
      expect(named.length).toBeGreaterThan(80);
      expect(named.filter((name) => !name.endsWith("\u0001"))).toEqual([]);
    });
  });
});
