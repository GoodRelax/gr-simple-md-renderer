// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { preprocessCSS, resolveConfig } from "vite";
import viteConfig, { noHljsThemeCss } from "../../vite.config.js";
import type { ResolvedConfig } from "vite";

// Spec: 5.8.1.
// Why: The CSS goes through vite's own CSS pipeline with this project's vite.config.js, so the file path that vite hands to PostCSS is the one the build uses.

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const stylesDir = resolve(root, "node_modules/highlight.js/styles");

let config: ResolvedConfig;
beforeAll(async () => {
  config = await resolveConfig({ configFile: resolve(root, "vite.config.js") }, "build");
});

/** Summary: The function shall return the CSS after vite's pipeline, as if it were the file at `filename`. */
async function processed(css: string, filename: string) {
  return (await preprocessCSS(css, filename, config)).code;
}

describe("no-hljs-theme-css PostCSS check (spec 5.8.1)", () => {
  it("AT-THM-11 should stand in the build's PostCSS plugins", () => {
    expect((viteConfig.css?.postcss as { plugins: unknown[] }).plugins).toContain(noHljsThemeCss);
  });

  it.each(["github.css", "github-dark.css", "vs2015.css", "base16/github.css"])(
    "AT-THM-12 should fail the build that bundles highlight.js/styles/%s",
    async (file) => {
      const path = resolve(stylesDir, file);
      await expect(processed(readFileSync(path, "utf8"), path)).rejects.toThrow(/must not be bundled/);
    },
  );

  it("AT-THM-13 should recognize Windows paths too, and leave other files as they are", async () => {
    await expect(processed(".hljs { color: red }", "C:\\x\\node_modules\\highlight.js\\styles\\github.css")).rejects.toThrow(
      /must not be bundled/,
    );
    for (const filename of ["/x/src/css/style.css", "/x/node_modules/katex/dist/katex.min.css"]) {
      const code = await processed(".hljs { color: red } a { color: blue }", filename);
      expect(code, filename).toMatch(/\.hljs\s*\{\s*color: red/);
    }
  });
});
