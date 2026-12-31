// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import { createHash } from "node:crypto";
import { createContext, runInContext } from "node:vm";
import hljs from "highlight.js/lib/common";
import { gzipSync } from "node:zlib";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import { HELP_LANGUAGES, HELP_PARTS, helpFileOf, helpPartsOf } from "../../tools/helpFiles.mjs";
import { withUiTexts } from "../../tools/uiTexts.mjs";
import { ON_DEMAND_PACKAGES, contentSecurityPolicy, scriptElementsOf, hasExternalImport, hostLookupError, workerSources } from "../../vite.config.js";
import {
  LAZY_DICTIONARIES,
  LAZY_LIBRARIES,
  DATA_ID_PREFIX,
  arrivalNote,
  endsAtItsEndTag,
  escapeScriptData,
  classicCore,
  splitFontFaces,
  layoutForFastStartup,
} from "../../tools/fastStartup.mjs";
import type { Mermaid } from "mermaid";
import type { KatexLike } from "../js/lazyMath.ts";
import type { CodeColorizerPort } from "../js/libraryPorts.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("base64");

/** Summary: The function shall run the CSP plugin's generateBundle on one HTML asset and return the new HTML. */
function csp(html: string) {
  const bundle = { "index.html": { type: "asset", fileName: "index.html", source: html } };
  const ctx = {
    error(msg: string) {
      throw new Error(msg);
    },
  };
  (contentSecurityPolicy.generateBundle as unknown as (options: object, bundle: object) => void).call(ctx, {}, bundle);
  return (/http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(bundle["index.html"].source) as RegExpExecArray)[1];
}

// Why: This is vite-plugin-singlefile's output in small, whose code holds "</head>" and "<body>" in strings, as the real core does (DOMPurify).
const SINGLEFILE = [
  "<!doctype html><html><head>",
  '<meta charset="UTF-8" />',
  '<script type="application/ld+json">{"a":1}</script>',
  '<script type="module" crossorigin>const s="<html><head></head><body>";console.log(s)</script>',
  '<style rel="stylesheet" crossorigin>a{color:red}@font-face{font-family:K;src:url(data:font/woff2;base64,AAAA) format("woff2")}b{color:blue}</style>',
  "</head>",
  '<body><div id="app"></div>',
  "</body></html>",
].join("\n");
const PARTS = {
  boot: "window.__grsmdBoot={}",
  libraries: LAZY_LIBRARIES.map(({ name }) => ({ name, code: `__grsmdBoot.provide("${name}",{s:"</script>"})` })),
  dictionaries: LAZY_DICTIONARIES.map(({ name }) => ({ name, code: `__grsmdBoot.provide("${name}",{packed:"</script>"})` })),
};

describe("the startup layout (INV-81 (1), spec 5.17.1)", () => {
  it("AT-FAST-29 should lay out in order O2: CSS without fonts in head; markup; receiver; core; mermaid, hljs, KaTeX, fonts, PlantUML", () => {
    const html = layoutForFastStartup(SINGLEFILE, PARTS);
    const at = (text: string) => {
      const i = html.indexOf(text);
      expect(i, text).toBeGreaterThanOrEqual(0);
      return i;
    };
    const order = [
      at("<style>a{color:red}b{color:blue}</style>"),
      at("</head>"),
      at('<div id="app">'),
      at("<script>window.__grsmdBoot={}</script>"),
      at('<script>(()=>{"use strict";'),
      at(`<script type="text/plain" id="${DATA_ID_PREFIX}mermaid">`),
      at(`<script>${arrivalNote("mermaid")}</script>`),
      at(`id="${DATA_ID_PREFIX}hljs"`),
      at(`id="${DATA_ID_PREFIX}katex"`),
      at("<style>@font-face{font-family:K"),
      at(`id="${DATA_ID_PREFIX}plantuml"`),
      at(`<script>${arrivalNote("plantuml")}</script>`),
      at("</body>"),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).not.toContain('type="module"');
    expect(html).not.toContain("crossorigin");
    expect(html).toContain('{s:"<\\/script>"}');
  });

  it("AT-FAST-30 should fail for a file that is not singlefile's layout (INV-06)", () => {
    expect(() => layoutForFastStartup("<html><body></body></html>", PARTS)).toThrow(/unexpected layout/);
    const scriptInBody = SINGLEFILE.replace('<script type="module" crossorigin>', "</head><body><script type=\"module\">");
    expect(() => layoutForFastStartup(scriptInBody, PARTS)).toThrow();
  });

  it("AT-FAST-46 should hand over in the arrival note the element right before it (the data block), by reference (C1)", () => {
    expect(arrivalNote("katex")).toBe('__grsmdBoot.arrive("katex",document.currentScript.previousElementSibling)');
    const html = layoutForFastStartup(SINGLEFILE, PARTS);
    for (const { name } of LAZY_LIBRARIES) {
      const data = html.indexOf(`<script type="text/plain" id="${DATA_ID_PREFIX}${name}">`);
      const end = html.indexOf("</script>", data) + "</script>".length;
      // Why: With only white space between the block and its note, the note's previous element is the block.
      expect(html.slice(end).startsWith(`\n<script>${arrivalNote(name)}</script>`), name).toBe(true);
    }
  });

  it("AT-FAST-31 should run the core as a classic script in strict mode, and fail the build on import.meta", () => {
    expect(classicCore("a()")).toBe('(()=>{"use strict";\na()\n})();');
    expect(() => classicCore("console.log(import.meta.url)")).toThrow(/import\.meta/);
  });

  it("AT-FAST-32 should split off the KaTeX @font-face rules and keep the rest of the CSS as it was", () => {
    expect(splitFontFaces("a{x:1}@font-face{src:url(a)}@font-face {src:url(b)}c{y:2}")).toEqual({
      css: "a{x:1}c{y:2}",
      fonts: "@font-face{src:url(a)}@font-face {src:url(b)}",
    });
  });
});

describe("a script's text in the HTML (INV-81 (1))", () => {
  it.each([
    ["plain code", "a<b", true],
    ['"<!--" alone', "x=/<!--(?:-?>)/", true],
    ['"<!--" then "<script"', 's="<!--";t="<script>"', false],
    ['"<!--", "<script" and "-->"', 's="<!--<script>-->"', true],
    ['"<!-->" closes at once', 's="<!-->";t="<script>"', true],
    ['"<SCRIPT/" (any case, "/")', 's="<!--<SCRIPT/"', false],
    ['"<scriptx" is no tag', 's="<!--<scriptx>"', true],
  ])("AT-FAST-33 should tell whether a script's text ends at its end tag for %s", (_name, text, ends) => {
    expect(endsAtItsEndTag(text)).toBe(ends);
  });

  it("AT-FAST-34 should write every \"</script\" (any case) as \"<\\/script\", and fail the build for a text that would not end", () => {
    expect(escapeScriptData('a="</script>";b="</SCRIPT "', "x")).toBe('a="<\\/script>";b="<\\/SCRIPT "');
    expect(() => escapeScriptData('s="<!--<script>"', "lib")).toThrow(/lib: its text would not end/);
  });

  it.each([
    ["a string", 'a="x\0y"', "x\0y"],
    ["a string before a digit", 'a="x\0' + '1"', "x\0" + "1"],
    ["a template", "a=`${1}\0${2}`", "1\0" + "2"],
    ["a string after an escaped backslash", 'a="\\\\\0"', "\\\0"],
    ["a string after a backslash of its own", 'a="\\\0"', "\0"],
  ])("AT-FAST-65 (INV-20) should write a NUL character in %s as an escape with the same value", (_name, code, value) => {
    const text = escapeScriptData(code, "x");
    expect(text).not.toContain("\0");
    expect(new Function(`let a;${text};return a`)()).toBe(value);
  });

  it.each([
    ["\"</script\"", "a=String.raw`</script>`"],
    ["a NUL character", "a=String.raw`${1}\0`"],
  ])("AT-FAST-69 (INV-20) should fail the build when a tagged template holds %s", (_name, code) => {
    expect(() => escapeScriptData(code, "lib")).toThrow(/lib: a tagged template/);
    expect(escapeScriptData(code.replace("String.raw", ""), "lib")).toContain("\\");
  });

  it("AT-FAST-35 should skip comments and take a script's text whole, \"<!--\" in it included, in scriptElementsOf", () => {
    const html = '<!-- <script>no()</script> --><script>x="<!--"</script><script type="text/plain" id="a">y</script>';
    expect(scriptElementsOf(html)).toEqual([
      ["", 'x="<!--"'],
      [' type="text/plain" id="a"', "y"],
    ]);
  });
});

describe("the spelling dictionary in the layout (INV-115 (2), spec 5.22.4)", () => {
  it("AT-FAST-62 should put the dictionary's data block and arrival note after the PlantUML encoder, at the end of <body>", () => {
    const html = layoutForFastStartup(SINGLEFILE, PARTS);
    const plantumlNote = html.indexOf(`<script>${arrivalNote("plantuml")}</script>`);
    const data = html.indexOf(`<script type="text/plain" id="${DATA_ID_PREFIX}spell">`);
    const note = html.indexOf(`<script>${arrivalNote("spell")}</script>`);
    expect(plantumlNote).toBeGreaterThan(0);
    expect(data).toBeGreaterThan(plantumlNote);
    expect(note).toBeGreaterThan(data);
    expect(html.indexOf("</body>")).toBeGreaterThan(note);
    expect(html).toContain('{packed:"<\\/script>"}');
    expect(layoutForFastStartup(SINGLEFILE, { boot: PARTS.boot, libraries: PARTS.libraries })).not.toContain(`${DATA_ID_PREFIX}spell`);
  });
});

describe("the CSP of the laid-out file (INV-20, INV-81 (1))", () => {
  it("AT-FAST-36 should hash every script (receiver, core, arrival notes and each library's data), not JSON-LD and comments", () => {
    const html = layoutForFastStartup(SINGLEFILE, PARTS).replace("<body>", "<body><!-- <script>no()</script> -->");
    const policy = csp(html);
    const scripts = scriptElementsOf(html).filter(([attrs]) => !attrs.includes("ld+json"));
    expect(scripts).toHaveLength(2 + 2 * (LAZY_LIBRARIES.length + LAZY_DICTIONARIES.length));
    for (const [, text] of scripts) expect(policy).toContain(`'sha256-${sha(text)}'`);
    expect(policy).not.toContain(sha('{"a":1}'));
    expect(policy).not.toContain(sha("no()"));
    expect(policy).not.toMatch(/unsafe-eval|strict-dynamic|script-src[^;]*unsafe-inline/);
  });

  it("AT-FAST-37 should fail the build for a text/plain script that is not a library's data block", () => {
    const html = layoutForFastStartup(SINGLEFILE, PARTS).replace(`id="${DATA_ID_PREFIX}hljs"`, 'id="other"');
    expect(() => csp(html)).toThrow(/not a library's data block/);
  });

  it("AT-FAST-38a should tell an external import, or the name of a CDN, from a local import (INV-07)", () => {
    expect(hasExternalImport('import("https://cdn.example/x.js")')).toBe(true);
    expect(hasExternalImport("x.cdnjs.y")).toBe(true);
    expect(hasExternalImport('import a from "./a.js"')).toBe(false);
  });
});

describe("AT-FAST-72 the core holds no on-demand library (INV-81 (1))", () => {
  it.each(["mermaid", "@mermaid-js/core", "@mermaid-js/plugin-hand-drawn", "roughjs", "highlight.js", "katex", "plantuml-encoder", "wordlist-english"])("AT-FAST-72a should know %s as a package that must stay out of the core", (name) => {
    expect(ON_DEMAND_PACKAGES.test(`C:/app/node_modules/${name}/dist/a.js`)).toBe(true);
    expect(ON_DEMAND_PACKAGES.test(`C:\\app\\node_modules\\${name.replace("/", "\\")}\\dist\\a.js`)).toBe(true);
  });

  it.each(["marked", "marked-katex-extension", "dompurify"])("AT-FAST-72b should let %s into the core", (name) => {
    expect(ON_DEMAND_PACKAGES.test(`C:/app/node_modules/${name}/dist/a.js`)).toBe(false);
  });
});

describe("AT-FAST-39 the real build (INV-81)", () => {
  let html: string;
  let viteGzip: number;
  beforeAll(async () => {
    const outDir = mkdtempSync(join(tmpdir(), "grsmd-fast-"));
    try {
      await build({
        configFile: join(root, "vite.config.js"),
        logLevel: "silent",
        build: { outDir, emptyOutDir: true },
      });
      html = readFileSync(join(outDir, "index.html"), "utf8");
      viteGzip = gzipSync(html).length;
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 180_000);

  // Why: jsdom reads the page with the rules of the HTML parser, which change NUL and CR and end a script at its first end tag, so its text is what a browser hashes.
  it("AT-FAST-68 (INV-20) should list in the policy the hash of every script and data block as the HTML parser reads it", () => {
    const { document } = new JSDOM(html).window;
    const policy = document.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')?.content ?? "";
    const scripts = [...document.querySelectorAll("script")].filter((script) => script.type !== "application/ld+json");
    const unlisted = scripts.filter((script) => !policy.includes(`'sha256-${sha(script.text)}'`));
    expect(unlisted.map((script) => script.id || script.text.slice(0, 60))).toEqual([]);
    expect(scripts.map((script) => script.id).filter(Boolean)).toEqual([...LAZY_LIBRARIES, ...LAZY_DICTIONARIES].map(({ name }) => `${DATA_ID_PREFIX}${name}`));
    expect(policy.match(/'sha256-/g)).toHaveLength(scripts.length);
  });

  // Spec: INV-02 (7), INV-81 (1).
  it("AT-FAST-74 should have the meta that stops the lookup of hosts right after the character set and the policy, before all else", () => {
    const head = new JSDOM(html).window.document.head;
    const names = [...head.children].slice(0, 3).map((element) => (element as HTMLMetaElement).httpEquiv || element.outerHTML);
    expect(names).toEqual(['<meta charset="UTF-8">', "Content-Security-Policy", "x-dns-prefetch-control"]);
    expect(hostLookupError(html)).toBeNull();
  });

  // Spec: AT-MRO-10.
  it("AT-MRO-10 should hold in the built page each help part of src/help as written, with the names of the screen parts, at its place (the version and notice slots aside)", () => {
    const blank = (text: string) =>
      text
        .replace(/\r\n/g, "\n")
        .replace(/(<p\b[^>]*\bdata-build-version\b[^>]*>)[\s\S]*?(<\/p>)/g, "$1$2")
        .replace(/(<p\b[^>]*\bdata-third-party-list\b[^>]*>)[\s\S]*?(<\/p>)/g, "$1$2");
    const page = blank(html);
    for (const lang of HELP_LANGUAGES) {
      const parts = helpPartsOf(readFileSync(join(root, helpFileOf(lang)), "utf8").replace(/\r\n/g, "\n"));
      for (const part of HELP_PARTS) expect(page.split(blank(withUiTexts(root, parts.get(part) as string))), `${lang} ${part}`).toHaveLength(2);
    }
    expect(page.indexOf('<div class="help-body" lang="en">')).toBeLessThan(page.indexOf('<div class="help-body" lang="ja" hidden>'));
    expect(page).not.toMatch(/<!-- help(?:-part)?: /);
  });

  // Spec: AT-UIT-10.
  it("AT-UIT-10 (CON-18) should hold the words of the screen and no wording ID in the built page", () => {
    expect(html).toContain('<button id="editBtn">Edit</button>');
    expect(html).not.toMatch(/\b(?:TXT|TRM)-\d/);
  });

  it("AT-FAST-38b should hold no external import in the code of any library and dictionary of the built page (INV-07)", () => {
    const data = scriptElementsOf(html).filter(([attrs]) => attrs.includes("text/plain"));
    expect(data).toHaveLength(LAZY_LIBRARIES.length + LAZY_DICTIONARIES.length);
    expect(data.filter(([, text]) => hasExternalImport(text)).map(([attrs]) => attrs)).toEqual([]);
  });

  it("should have the data blocks in O2 order, each hashed in the CSP, and no module script", () => {
    const policy = (/http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html) as RegExpExecArray)[1];
    const scripts = scriptElementsOf(html);
    const data = scripts.filter(([attrs]) => attrs.includes("text/plain"));
    expect(data.map(([attrs]) => (/id="([^"]*)"/.exec(attrs) as RegExpExecArray)[1])).toEqual([...LAZY_LIBRARIES, ...LAZY_DICTIONARIES].map((l) => `${DATA_ID_PREFIX}${l.name}`));
    for (const [attrs, text] of scripts) {
      if (attrs.includes("ld+json")) continue;
      expect(policy, attrs).toContain(`'sha256-${sha(text)}'`);
      expect(endsAtItsEndTag(text)).toBe(true);
    }
    expect(html).not.toMatch(/<script type="module"/);
  });

  // Spec: CON-03, AT-FAST-63.
  // Why: The console of the page is watched while the library scripts of the built file run and draw text that makes KaTeX and highlight.js log.
  it("AT-FAST-63 CON-03 should write nothing to the console from the libraries of the built page, whatever the document holds", async () => {
    const page = new JSDOM(html);
    const codeOf = (name: string) => (page.window.document.getElementById(`${DATA_ID_PREFIX}${name}`) as HTMLElement).textContent;
    const { window } = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only" });
    const lines: unknown[][] = [];
    const pageConsole = window.console as unknown as Record<string, (...args: unknown[]) => void>;
    for (const method of Object.keys(pageConsole)) pageConsole[method] = (...args) => void lines.push([method, ...args]);
    const given = {} as { katex: KatexLike; hljs: CodeColorizerPort; mermaid: Pick<Mermaid, "renderSync"> & { ready: Promise<void> }; plantuml: { encode(source: string): string } };
    const boot = { provide: (name: string, library: unknown) => void Object.assign(given, { [name]: library }) };
    Object.assign(window, { __grsmdBoot: boot });
    // Why: jsdom has no canvas and says so in the console, and mermaid then takes the widths of its own tables.
    Object.assign(window.HTMLCanvasElement.prototype, { getContext: () => null });
    for (const { name } of LAZY_LIBRARIES) window.eval(codeOf(name));
    expect(Object.keys(given).sort()).toEqual(LAZY_LIBRARIES.map(({ name }) => name).sort());

    expect(given.katex.renderToString("\u79d8\u5bc6 \\message{secret}")).toContain("\u79d8");
    // Why: highlight.js logs a language that it does not know before it throws, and colorBlock asks first.
    expect(() => given.hljs.color("my secret = 1", "secretlang")).toThrow();
    await given.mermaid.ready;
    const { svg, warnings } = given.mermaid.renderSync('flowchart LR\n  A["$$\u79d8\u5bc6$$ fa:fa-user"] --> B', { id: "d1" });
    expect(svg).toContain("\u79d8");
    expect(warnings.length).toBeGreaterThan(0); // Why: Mermaid gives what it has to say as a value.
    expect(given.plantuml.encode("secret")).toBeTruthy();
    expect(lines).toEqual([]);
    window.console.info("the watch works");
    expect(lines).toHaveLength(1);
  }, 60_000);

  // Spec: INV-20, INV-129, CON-03, AT-FAST-64.
  // Why: The context has only what a worker has of these names, so the worker's script is seen to need no page.
  it("AT-FAST-64 should have the worker's script in the core once and checked, take highlight.js from the page's one data block, give the page's colors and keep the console silent in the worker of the built page", async () => {
    const plugin = workerSources(root);
    const failed = (message: string) => {
      throw new Error(message);
    };
    const load = plugin.load as unknown as (this: { error: typeof failed }, id: string) => Promise<string | null>;
    const resolveId = plugin.resolveId as unknown as (source: string) => string | null;
    const code = await load.call({ error: failed }, resolveId("grsmd-worker-source") as string) as string;
    const source = JSON.parse(code.slice("export default ".length, -1)) as string;
    expect(hasExternalImport(source)).toBe(false);
    expect(source).not.toMatch(/importScripts|eval\(|new Function/);
    expect(source.length).toBeLessThan(4096);
    expect(resolveId("./other.ts")).toBeNull();

    const page = new JSDOM(html).window.document;
    const library = (page.getElementById(`${DATA_ID_PREFIX}hljs`) as HTMLElement).textContent as string;
    expect(html.split("registerLanguage(").length).toBe(library.split("registerLanguage(").length); // Why: A second copy of highlight.js would double this.
    const core = scriptElementsOf(html).map(([, text]) => text).find((text) => text.startsWith('(()=>{"use strict";')) as string;
    expect(core.split("__grsmdBoot={provide").length + core.split("__grsmdBoot = {").length).toBe(3);

    const messages: { kind: string; value?: unknown }[] = [];
    const lines: unknown[][] = [];
    const log = (...args: unknown[]) => void lines.push(args);
    const self: Record<string, unknown> = { performance, queueMicrotask, navigator: { userAgent: "" }, postMessage: (m: { kind: string }) => void messages.push(m), console: { log, warn: log, error: log, info: log, debug: log } };
    self.self = self;
    const context = createContext(self);
    runInContext([source, library].join("\n;\n"), context);
    await Promise.resolve();
    expect(messages.map((m) => m.kind)).toEqual(["started"]);
    const send = (data: object) => {
      (self.onmessage as (e: { data: object }) => void)({ data });
      return messages.at(-1) as { kind: string; value?: unknown };
    };
    const text = "const secret = `a ${b}`; // note\n";
    expect(send({ kind: "color", text, language: "javascript" })).toMatchObject({ kind: "answered", value: { html: hljs.highlight(text, { language: "javascript" }).value } });
    expect(send({ kind: "find", text: "a secret", source: "s\\w+", flags: "gm", limit: 5 }).value).toEqual([{ index: 2, 0: "secret" }]);
    expect(send({ kind: "color", text: "secret", language: "secretlang" })).toEqual({ kind: "failed" });
    expect(lines).toEqual([]);
  }, 60_000);

  it("should put the CSP first, the core before any library and the third-party notices after the last one, with a small core", () => {
    const cspAt = html.indexOf('http-equiv="Content-Security-Policy"');
    const firstScript = html.search(/<script\b/);
    expect(cspAt).toBeLessThan(firstScript);
    const coreEnd = html.indexOf("</script>", html.indexOf('<script>(()=>{"use strict";')) + 9;
    expect(coreEnd).toBeLessThan(html.indexOf(`id="${DATA_ID_PREFIX}mermaid"`));
    expect(html.indexOf("THIRD-PARTY SOFTWARE NOTICES")).toBeGreaterThan(html.indexOf(arrivalNote("spell")));
    const usable = gzipSync(html.slice(0, coreEnd)).length;
    console.log(`fast_startup_usable_prefix_gzip=${usable} total_gzip=${viteGzip}`);
    // Why: The libraries are not in the core, so what comes before them is a small part.
    expect(usable).toBeLessThan(viteGzip / 5);
  });
});
