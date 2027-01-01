import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { build as viteBuild, defineConfig } from "vite";
import { configDefaults } from "vitest/config";
import { viteSingleFile } from "vite-plugin-singlefile";
import { CONFIG } from "./src/js/config.ts";
import { separatedOf, separatedOfEpochSeconds, stampBuildVersion } from "./tools/version.mjs";
import { APP_VIRTUAL, collectNotices, formatHelpList, formatNotices, stampNotices, verdictOf } from "./tools/notices.mjs";
import { helpFiles } from "./tools/helpFiles.mjs";
import { ownClasses, ownPartRules } from "./tools/ownPartRules.mjs";
import { DATA_ID_PREFIX, LAZY_DICTIONARIES, LAZY_LIBRARIES, layoutForFastStartup, withSilentConsole } from "./tools/fastStartup.mjs";
import { mermaidRepairs } from "./tools/mermaidRepairs.mjs";
import { DICTIONARY_PACKAGE, collectWords, dictionaryFiles, dictionaryModule, packDictionary, packingError } from "./tools/spellDictionary.mjs";

/** @typedef {import("vite").Plugin} Plugin */

// Keep only the woff2 source in each @font-face rule, dropping the woff/ttf
// fallback copies. woff2 is supported by every browser that can run this app
// (ES modules, File System Access API), so the other formats are dead weight
// once inlined. Same glyphs, roughly two-thirds fewer font bytes.
/** @satisfies {import("postcss").Plugin} */
const katexWoff2Only = {
  postcssPlugin: "katex-woff2-only",
  /** @purity non-pure */
  Declaration(decl) {
    if (decl.prop !== "src" || !decl.value.includes("woff2")) return;
    const woff2 = decl.value.split(",").filter((part) => part.includes("woff2"));
    if (woff2.length) decl.value = woff2.join(",").trim();
  },
};

// The code colors are style.css's own (Primer prettylights, spec 5.8.1). A
// highlight.js theme is a set of global .hljs rules that would override or
// mix with them, so importing any file from highlight.js/styles fails the
// build.
/** @satisfies {import("postcss").Plugin} */
export const noHljsThemeCss = {
  postcssPlugin: "no-hljs-theme-css",
  /** @purity pure */
  Once(root) {
    const file = root.source?.input?.file ?? "";
    const match = /[\\/]highlight\.js[\\/]styles[\\/](.+)$/.exec(file);
    if (match) {
      throw root.error(`highlight.js theme "${match[1]}" must not be bundled; style.css colors the code`);
    }
  },
};

// Fail the build if the output still imports code from the network. All
// libraries must be bundled; a leftover CDN import would make the app depend
// on that host to start. Listed after fastStartup so it sees the final HTML,
// the on-demand libraries' data included.
// The Oxc minifier (Vite 8) may emit import(`...`) with a template literal.
const REMOTE_IMPORT = /\bimport\b[^;]*?\bfrom\s*["']https?:\/\/|\bimport\s*\(\s*["'`]https?:\/\//;

/**
 * @param {string} code
 * @returns {boolean}
 * @purity pure
 */
export function hasExternalImport(code) {
  return REMOTE_IMPORT.test(code) || code.includes("cdnjs");
}

/** @satisfies {Plugin} */
const noExternalImports = {
  name: "no-external-imports",
  enforce: "post",
  /** @purity non-pure */
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      const code = file.type === "chunk" ? file.code : String(file.source);
      if (hasExternalImport(code)) {
        this.error(`External import or "cdnjs" found in ${file.fileName}`);
      }
    }
  },
};

// Fast startup (INV-81, spec 5.17): the core (the app, marked, DOMPurify)
// runs right after the markup; mermaid, highlight.js, KaTeX and the PlantUML
// encoder are each built alone (an IIFE) and put after it as data blocks
// that run on demand (src/js/classes/LibraryLoader.ts). The layout is in
// tools/fastStartup.mjs. marked-katex-extension's "katex" in the core is a stand-in:
// src/js/lazyMath.ts draws with the KaTeX that runs on demand.
const KATEX_STAND_IN = `${APP_VIRTUAL}katex-stand-in`;
// Why: mermaid 13 keeps its parts in packages of their own (@mermaid-js), and draws with roughjs.
export const ON_DEMAND_PACKAGES = /[\\/]node_modules[\\/](?:mermaid|@mermaid-js[\\/][^\\/]+|roughjs|highlight\.js|katex|plantuml-encoder|wordlist-english)[\\/]/;

// Spec: 5.28 (7).
// Why: Mermaid can also draw a diagram as text characters, which GRSMD never asks for; it loads that part with import(), which takes about 75 kB (gzip) of the file.
const TEXT_OUTPUT_IMPORT = /import\((["'])(?:[^"']*\/)?(?:ascii(?:\.js|\/[^"']*)?|[^"']*\/ascii)\1\)/g;
const TEXT_OUTPUT_MODULE = /[\\/]node_modules[\\/](?:@mermaid-js|mermaid)[\\/].*[\\/]ascii[\\/.]/;

/** @satisfies {Plugin} */
const withoutTextOutput = {
  name: "without-text-output",
  enforce: "pre",
  /** @purity pure */
  transform(code, id) {
    if (!/[\\/]node_modules[\\/](?:@mermaid-js|mermaid)[\\/]/.test(id)) return null;
    const rest = code.replace(TEXT_OUTPUT_IMPORT, 'Promise.reject(new Error("no text output"))');
    return rest === code ? null : { code: rest, map: null };
  },
};

/** Summary: The map shall give the plugins that build one on-demand library, by its entry. */
const LIBRARY_PLUGINS = new Map([["src/js/lazy/mermaid.ts", [withoutTextOutput, mermaidRepairs()]]]);

// Spec: INV-115, 5.22.4. The spelling dictionary is a module made at build time
// from the word lists of wordlist-english (tools/spellDictionary.mjs). Its id
// does not point into node_modules, so dictionarySources() gives the third-party
// notices the JSON files it is made of (each with a share of the packed length):
// without them the notices check would pass and leave the package out.
export const SPELL_DICTIONARY_ID = "grsmd-spell-dictionary";
const SPELL_DICTIONARY_RESOLVED = `${APP_VIRTUAL}spell-dictionary`;

/**
 * @param {string} projectDir
 * @purity non-pure
 */
export function spellDictionary(projectDir) {
  const root = join(projectDir, "node_modules", DICTIONARY_PACKAGE);
  /** @type {{code: string, sources: {id: string, renderedLength: number}[]}|null} */
  let built = null;
  /** @purity non-pure */
  const make = () => {
    if (built) return built;
    const files = dictionaryFiles().map(({ file, level }) => ({ id: join(root, file).replace(/\\/g, "/"), level }));
    const levels = collectWords(files.map(({ id, level }) => ({ level, words: JSON.parse(readFileSync(id, "utf8")) })));
    const packed = packDictionary(levels);
    const error = packingError(packed, levels);
    if (error) throw new Error(error);
    const code = dictionaryModule(packed);
    const share = Math.max(1, Math.floor(code.length / files.length));
    built = { code, sources: files.map(({ id }) => ({ id, renderedLength: share })) };
    return built;
  };
  return {
    plugin: /** @satisfies {Plugin} */ ({
      name: "spell-dictionary",
      /** @purity pure */
      resolveId(source) {
        return source === SPELL_DICTIONARY_ID ? SPELL_DICTIONARY_RESOLVED : null;
      },
      /** @purity non-pure */
      load(id) {
        return id === SPELL_DICTIONARY_RESOLVED ? make().code : null;
      },
    }),
    sources: () => make().sources,
  };
}

// One on-demand script built alone: an IIFE, minified, nothing split off.
/**
 * @param {string} projectDir
 * @param {string} entry
 * @param {Plugin[]} [extraPlugins]
 * @purity non-pure
 */
export async function buildIife(projectDir, entry, extraPlugins = []) {
  const result = await viteBuild({
    configFile: false,
    logLevel: "warn",
    root: projectDir,
    publicDir: false,
    plugins: [...(LIBRARY_PLUGINS.get(entry) ?? []), ...extraPlugins],
    build: {
      write: false,
      minify: true,
      lib: { entry: join(projectDir, entry), formats: ["iife"], name: "grsmdOnDemand", fileName: () => "on-demand.js" },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  const outputs = /** @type {import("vite").Rolldown.RolldownOutput[]} */ (Array.isArray(result) ? result : [result]).flatMap((r) => r.output);
  if (outputs.length !== 1 || outputs[0].type !== "chunk") {
    throw new Error(`${entry}: expected one script, got ${outputs.map((o) => o.fileName).join(", ")}`);
  }
  const [chunk] = /** @type {import("vite").Rolldown.OutputChunk[]} */ (outputs);
  const modules = Object.entries(chunk.modules).map(([id, info]) => ({ id, renderedLength: info.renderedLength }));
  const textOutput = modules.find(({ id, renderedLength }) => renderedLength > 0 && TEXT_OUTPUT_MODULE.test(id));
  if (textOutput) throw new Error(`${entry}: mermaid's text output is in the script again: ${textOutput.id}`);
  return { code: chunk.code, modules };
}

/** Spec: INV-129, 5.23.2. */
const WORKER_SOURCE_ID = "grsmd-worker-source";
const HLJS_SOURCE_ID = "grsmd-hljs-source";
const MERMAID_SOURCE_ID = "grsmd-mermaid-source";
const TEXT_OF_SCRIPT = new Map([
  [WORKER_SOURCE_ID, "src/js/workerScript.ts"],
  [HLJS_SOURCE_ID, "src/js/lazy/hljs.ts"],
  [MERMAID_SOURCE_ID, "src/js/lazy/mermaid.ts"],
]);

/**
 * Spec: INV-20, INV-129, CON-03, 5.23.2.
 * Why: The core carries the worker's script as text, where the check of the finished page would not see an import behind the escaped quotes, so the script is checked before it becomes text.
 * Why: The dev server has no data blocks, so src/js/lazy/dev.ts reads the scripts of highlight.js and mermaid as text.
 * @param {string} projectDir
 * @purity pure
 */
export function workerSources(projectDir) {
  return /** @satisfies {Plugin} */ ({
    name: "worker-sources",
    /** @purity pure */
    resolveId(source) {
      return TEXT_OF_SCRIPT.has(source) ? `${APP_VIRTUAL}${source}` : null;
    },
    /** @purity non-pure */
    async load(id) {
      const source = id.startsWith(APP_VIRTUAL) ? id.slice(APP_VIRTUAL.length) : "";
      const entry = TEXT_OF_SCRIPT.get(source);
      if (!entry) return null;
      const { code, modules } = await buildIife(projectDir, entry);
      if (hasExternalImport(code)) this.error(`External import or "cdnjs" found in ${source}`);
      // Why: The third-party notices do not see the modules of this text.
      const bundled = source === WORKER_SOURCE_ID && modules.find((m) => /[\\/]node_modules[\\/]/.test(m.id));
      if (bundled) this.error(`the worker's script must not bundle a package: ${bundled.id}`);
      return `export default ${JSON.stringify(withSilentConsole(code))};`;
    },
  });
}

// lazyModules() gives the modules of the on-demand scripts to the
// third-party notices.
/** @purity non-pure */
export function fastStartup() {
  let projectDir = "";
  /** @type {Parameters<typeof layoutForFastStartup>[1]|null} */
  let parts = null;
  /** @type {{id: string, renderedLength: number}[]} */
  let lazyModules = [];
  /** @type {string[]} */
  const coreModules = [];
  return /** @satisfies {Plugin & {lazyModules: () => typeof lazyModules}} */ ({
    name: "fast-startup",
    apply: "build",
    enforce: "post",
    lazyModules: () => lazyModules,
    /** @purity non-pure */
    configResolved(config) {
      projectDir = dirname(config.root); // root is <project>/src
    },
    /** @purity non-pure */
    async buildStart() {
      coreModules.length = 0;
      const boot = await buildIife(projectDir, "src/js/bootScript.ts");
      const libraries = [];
      lazyModules = [];
      for (const { name, entry } of LAZY_LIBRARIES) {
        const built = await buildIife(projectDir, entry);
        if (hasExternalImport(built.code)) this.error(`External import or "cdnjs" found in ${name}`);
        libraries.push({ name, code: withSilentConsole(built.code) });
        lazyModules.push(...built.modules);
      }
      const dictionaries = [];
      const dictionary = spellDictionary(projectDir);
      for (const { name, entry } of LAZY_DICTIONARIES) {
        const built = await buildIife(projectDir, entry, [dictionary.plugin]);
        if (hasExternalImport(built.code)) this.error(`External import or "cdnjs" found in ${name}`);
        dictionaries.push({ name, code: built.code });
        lazyModules.push(...built.modules, ...dictionary.sources());
      }
      parts = { boot: boot.code, libraries, dictionaries };
    },
    /** @purity non-pure */
    renderChunk(_code, chunk) {
      coreModules.push(...Object.keys(chunk.modules));
      return null;
    },
    /** @purity non-pure */
    generateBundle(_options, bundle) {
      // the KaTeX CSS (no fonts) stays in the core's <style>
      const heavy = coreModules.filter((id) => ON_DEMAND_PACKAGES.test(id) && !/\.css($|\?)/.test(id));
      if (heavy.length > 0) this.error(`the core must not bundle an on-demand library: ${heavy[0]}`);
      for (const file of Object.values(bundle)) {
        if (file.type !== "asset" || !file.fileName.endsWith(".html")) continue;
        try {
          file.source = layoutForFastStartup(String(file.source), /** @type {NonNullable<typeof parts>} */ (parts));
        } catch (error) {
          this.error(`${file.fileName}: ${/** @type {Error} */ (error).message}`);
        }
      }
    },
  });
}

// Before Vite's own resolver: the core's marked-katex-extension gets the stand-in.
/** @satisfies {Plugin} */
const katexStandIn = {
  name: "katex-stand-in",
  apply: "build",
  enforce: "pre",
  /** @purity pure */
  resolveId(source, importer) {
    if (source === "katex" && /marked-katex-extension/.test(importer ?? "")) return KATEX_STAND_IN;
    return null;
  },
  /** @purity pure */
  load(id) {
    if (id !== KATEX_STAND_IN) return null;
    return 'export default { renderToString() { throw new Error("KaTeX runs on demand (src/js/lazyMath.ts)"); } };';
  },
};

// The dev server has no data blocks: the receiver and the libraries come
// from src/js/lazy/dev.ts, which runs before main.ts.
/** @satisfies {Plugin} */
const devLibraries = {
  name: "dev-libraries",
  apply: "serve",
  /** @purity pure */
  transformIndexHtml() {
    return [{ tag: "script", attrs: { type: "module", src: "/js/lazy/dev.ts" }, injectTo: "head" }];
  },
};

// The version shown in the help (R3, R4; the rule is spec 1.7). A release
// build (npm run build:release, mode "release") shows package.json's version;
// any other build or the dev server shows the time of the HEAD commit as a
// development build, so the same commit always gives the same text. The
// version goes into the HTML as text, not into a script, so the CSP hash does
// not change. A missing version, a malformed one, an unreadable HEAD or a
// help without exactly one version slot per language fails the build.
/**
 * @param {string} mode
 * @param {{readPackage: () => {version?: string}, headEpochSeconds: () => number}} sources
 * @returns {{kind: "release"|"dev", instant: string}}
 * @purity semi-pure-mutable
 */
export function buildVersionOf(mode, { readPackage, headEpochSeconds }) {
  if (mode === "release") {
    const version = readPackage().version;
    if (version === undefined) {
      throw new Error("package.json has no version; a release build runs from tools/release.mjs");
    }
    return { kind: "release", instant: separatedOf(version) };
  }
  return { kind: "dev", instant: separatedOfEpochSeconds(headEpochSeconds()) };
}

/** @purity non-pure */
export function buildVersion() {
  let mode = "";
  let projectDir = "";
  const readPackage = () => JSON.parse(readFileSync(join(projectDir, "package.json"), "utf8"));
  const headEpochSeconds = () =>
    Number(execFileSync("git", ["log", "-1", "--format=%ct"], { cwd: projectDir, encoding: "utf8" }).trim());
  return /** @satisfies {Plugin} */ ({
    name: "build-version",
    /** @purity non-pure */
    configResolved(config) {
      mode = config.mode;
      projectDir = dirname(config.root); // root is <project>/src
    },
    /** @purity semi-pure-mutable */
    transformIndexHtml(html) {
      try {
        return stampBuildVersion(html, buildVersionOf(mode, { readPackage, headEpochSeconds }));
      } catch (error) {
        throw new Error(`build-version: ${/** @type {Error} */ (error).message}`);
      }
    },
  });
}

// Third-party notices (spec appendix A.2): the copyright and license texts of
// the bundled packages go into a comment at the end of the HTML, and a short
// list into the help. The packages come from the chunk's modules, so a new
// dependency is picked up by itself; a license outside ALLOWED_LICENSES, a
// missing text, or code bundled inside a dist that tools/third-party-extras.mjs
// does not list (by its marks, the host's declared dependencies, or the record
// of that prebuilt dist's version) fails the build. A text still pending fails
// a release build and warns in any other. GRSMD's own notice heads the
// comment, and its license text (the project's LICENSE) is in the comment
// once. The comment and the list are HTML text, not script, so the CSP hash
// does not change.
/**
 * @param {{moreModules?: () => {id: string, renderedLength: number}[]}} [options]
 * @returns the Vite plugin
 * @purity non-pure
 */
export function thirdPartyNotices({ moreModules = () => [] } = {}) {
  let mode = "";
  let projectDir = "";
  /** @type {{id: string, renderedLength: number}[]} */
  const modules = [];
  /** @type {import("./tools/notices.mjs").NoticesFs} */
  const fs = {
    readText: (path) => readFileSync(path, "utf8"),
    readBytes: (path) => readFileSync(path),
    list: (dir) => readdirSync(dir),
  };
  return /** @satisfies {Plugin} */ ({
    name: "third-party-notices",
    apply: "build",
    enforce: "post",
    /** @purity non-pure */
    configResolved(config) {
      mode = config.mode;
      projectDir = dirname(config.root); // root is <project>/src
    },
    /**
     * A new build (watch mode, or a second build with this plugin) starts empty.
     * @purity non-pure
     */
    buildStart() {
      modules.length = 0;
    },
    /** @purity non-pure */
    renderChunk(_code, chunk) {
      for (const [id, info] of Object.entries(chunk.modules)) {
        modules.push({ id, renderedLength: info.renderedLength });
      }
      return null;
    },
    /** @purity non-pure */
    generateBundle(_options, bundle) {
      const outcome = collectNotices({ modules: [...modules, ...moreModules()], nodeModules: join(projectDir, "node_modules"), fs });
      const { error, warning } = verdictOf(outcome, mode);
      if (error) this.error(error);
      if (warning) this.warn(warning);
      const { entries } = outcome;
      const ownLicense = fs.readText(join(projectDir, "LICENSE"));
      const parts = { notices: formatNotices(entries, ownLicense), list: formatHelpList(entries) };
      for (const file of Object.values(bundle)) {
        if (file.type !== "asset" || !file.fileName.endsWith(".html")) continue;
        try {
          file.source = stampNotices(String(file.source), parts);
        } catch (error) {
          this.error(`${file.fileName}: ${/** @type {Error} */ (error).message}`);
        }
      }
    },
  });
}

// Content-Security-Policy for the built single file (INV-20), as defense in
// depth behind DOMPurify. script-src allows exactly the file's scripts by
// their sha256 hashes: the receiver, the core, the arrival notes, and the
// on-demand libraries' data blocks, which LibraryLoader runs as scripts of
// their own (INV-81). Listed last so it hashes the final text. Build only:
// the dev server serves the script from a URL and injects its own client.
//
// img-src allows https: because external images load after the user consents
// (INV-19) and a <meta> CSP cannot change at runtime. The consent gate is
// what keeps them from loading earlier; the CSP still blocks http: images,
// media, frames, plugins, remote fonts and any fetch except to PlantUML.
const PLANTUML_ORIGIN = new URL(CONFIG.plantuml.serverUrl).origin;
const SCRIPT_TYPES = new Set(["", "module", "text/javascript", "application/javascript"]);

/**
 * @param {string[]} scriptHashes
 * @returns {string}
 * @purity pure
 */
export function buildCsp(scriptHashes) {
  return [
    "default-src 'none'",
    `script-src ${scriptHashes.map((h) => `'sha256-${h}'`).join(" ")}`,
    // KaTeX and Mermaid write inline style attributes.
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${PLANTUML_ORIGIN} https:`,
    "font-src data:",
    // DiagramCopyController fetches the PlantUML image to copy it.
    `connect-src ${PLANTUML_ORIGIN}`,
    // Spec: INV-129.
    // Why: A worker's script may come only from a blob URL, which only a script of this page can make, and the worker keeps this policy.
    "worker-src blob:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

// The script elements of an HTML text, outside comments: [attributes, text].
// A comment is skipped whole, and a script's text is taken whole (its
// "</script" are escaped, tools/fastStartup.mjs), whichever starts first.
/**
 * @param {string} html
 * @returns {[attributes: string, text: string][]}
 * @purity pure
 */
export function scriptElementsOf(html) {
  /** @type {[attributes: string, text: string][]} */
  const found = [];
  for (const m of html.matchAll(/<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!m[0].startsWith("<!--")) found.push([m[1], m[2]]);
  }
  return found;
}

/** @satisfies {Plugin} */
export const contentSecurityPolicy = {
  name: "content-security-policy",
  apply: "build",
  enforce: "post",
  /** @purity non-pure */
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type !== "asset" || !file.fileName.endsWith(".html")) continue;
      const html = String(file.source);

      const hashes = [];
      // Comments may hold disabled snippets; they never execute.
      for (const [attrs, body] of scriptElementsOf(html)) {
        if (/\ssrc\s*=/i.test(attrs)) {
          this.error(`${file.fileName}: <script src> is not allowed (inline only)`);
        }
        const type = (/\stype\s*=\s*["']?([^"'\s>]*)/i.exec(attrs)?.[1] ?? "").toLowerCase();
        if (type === "text/plain") {
          // a library's data runs as a script of its own: hashed too; any
          // other text/plain block fails (nothing runs unlisted)
          const id = /\sid\s*=\s*["']?([^"'\s>]*)/i.exec(attrs)?.[1] ?? "";
          if (!id.startsWith(DATA_ID_PREFIX)) this.error(`${file.fileName}: a text/plain script that is not a library's data block`);
        } else if (!SCRIPT_TYPES.has(type)) {
          // Data blocks such as application/ld+json never execute.
          continue;
        }
        // Why: The HTML parser puts U+FFFD in place of a NUL character, so the browser would hash another text and not run the script.
        if (body.includes("\0")) this.error(`${file.fileName}: a script holds a NUL character (tools/fastStartup.mjs, escapeScriptData)`);
        // Why: A lone surrogate has no UTF-8 form, so the file would hold U+FFFD in its place without a word.
        if (/[\ud800-\udfff]/u.test(body)) this.error(`${file.fileName}: a script holds half of a surrogate pair, which the file cannot hold`);
        // The HTML parser turns CR LF / CR into LF before the browser hashes.
        const source = body.replace(/\r\n?/g, "\n");
        hashes.push(createHash("sha256").update(source, "utf8").digest("base64"));
      }
      if (hashes.length === 0) {
        this.error(`${file.fileName}: no inline script found to hash`);
      }

      // A <meta> CSP only governs what comes after it: put it first in <head>.
      const meta = `<meta http-equiv="Content-Security-Policy" content="${buildCsp(hashes)}" />`;
      const charset = /<meta\s+charset\s*=[^>]*>/i;
      if (!charset.test(html)) {
        this.error(`${file.fileName}: <meta charset> not found; cannot place the CSP`);
      }
      file.source = html.replace(charset, (tag) => `${tag}\n    ${meta}`);
    }
  },
};

// The launch slot (INV-104 (5), SC-29): launcher/Open-Grsmd.ps1 replaces it
// with the file to open, in a temporary copy of the page. The build keeps
// exactly one, inside <head>; the launcher refuses a page without it.
export const LAUNCH_SLOT = "<!--grsmd-launch-slot-->";

/**
 * What is wrong with the launch slot of a built page, or null.
 * @purity pure
 * @param {string} html
 * @returns {string|null}
 */
export function launchSlotError(html) {
  const count = html.split(LAUNCH_SLOT).length - 1;
  if (count === 0) return "no launch slot";
  if (count > 1) return `${count} launch slots (one expected)`;
  const headEnd = html.search(/<\/head>/i);
  if (headEnd < 0 || html.indexOf(LAUNCH_SLOT) > headEnd) return "the launch slot is not inside <head>";
  return null;
}

/** @satisfies {Plugin} */
export const launchSlot = {
  name: "launch-slot",
  apply: "build",
  enforce: "post",
  /**
   * Fail the build when a page's launch slot is wrong.
   * @purity non-pure
   */
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type !== "asset" || !file.fileName.endsWith(".html")) continue;
      const error = launchSlotError(String(file.source));
      if (error) this.error(`${file.fileName}: ${error}`);
    }
  },
};

/**
 * Spec: INV-02 (7).
 * Summary: The function shall tell what is wrong with the meta that keeps the browser from looking up the hosts of links by itself, or null.
 * Why: The browser acts on it from where it stands, so it comes before all that can name a host.
 * @purity pure
 * @param {string} html
 * @returns {string|null}
 */
export function hostLookupError(html) {
  /** @type {string[]} */
  const tags = html.replace(/<!--[\s\S]*?-->/g, "").match(/<(?:meta|script|style|link|body|a)\b[^>]*>/gi) ?? [];
  const metas = tags.filter((tag) => /^<meta\b.*\bx-dns-prefetch-control\b/i.test(tag));
  if (metas.length !== 1) return `${metas.length} metas x-dns-prefetch-control (one expected)`;
  if (!/\bcontent="off"/i.test(metas[0])) return "the meta x-dns-prefetch-control is not off";
  const first = tags.findIndex((tag) => !/^<meta\b/i.test(tag));
  if (first >= 0 && first < tags.indexOf(metas[0])) return "the meta x-dns-prefetch-control is not at the start of <head>";
  return null;
}

/** @satisfies {Plugin} */
export const hostLookupsOff = {
  name: "host-lookups-off",
  apply: "build",
  enforce: "post",
  /** @purity non-pure */
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type !== "asset" || !file.fileName.endsWith(".html")) continue;
      const error = hostLookupError(String(file.source));
      if (error) this.error(`${file.fileName}: ${error}`);
    }
  },
};

// Why: the dev server's src/js/lazy/dev.ts imports the dictionary module too.
const devSpellDictionary = { ...spellDictionary(import.meta.dirname).plugin, apply: "serve" };

const onDemand = fastStartup();

/**
 * Spec: INV-20, INV-81.
 * Summary: The function shall make a plugin read the page after its scripts and styles are in it.
 * Why: vite-plugin-singlefile (from 2.3.4 on) puts them into the page in the last round of generateBundle, so a plugin that reads the finished page has to run in that round too, in the order of the list.
 * @template {Plugin} P
 * @param {P} plugin
 * @returns {P}
 * @purity pure
 */
function afterInlining(plugin) {
  const { generateBundle } = plugin;
  if (typeof generateBundle !== "function") throw new Error(`${plugin.name}: no generateBundle function`);
  return { ...plugin, generateBundle: { order: "post", handler: generateBundle } };
}

export default defineConfig({
  root: "src",
  build: {
    outDir: "../docs",
    emptyOutDir: false,
    // Inline all assets (incl. katex woff2 fonts) as data URIs so the output
    // stays a single self-contained file.
    assetsInlineLimit: 100000000,
  },
  css: {
    postcss: {
      plugins: [katexWoff2Only, noHljsThemeCss, ownPartRules],
    },
  },
  plugins: [
    helpFiles(import.meta.dirname),
    buildVersion(),
    devLibraries,
    devSpellDictionary,
    workerSources(import.meta.dirname),
    ownClasses(import.meta.dirname),
    katexStandIn,
    viteSingleFile(),
    afterInlining(onDemand),
    afterInlining(noExternalImports),
    afterInlining(thirdPartyNotices({ moreModules: onDemand.lazyModules })),
    afterInlining(launchSlot),
    afterInlining(hostLookupsOff),
    afterInlining(contentSecurityPolicy),
  ],
  test: {
    environment: "jsdom",
    root: ".",
    execArgv: ["--import", new URL("./tools/mermaidRepairsInNode.mjs", import.meta.url).href], // Why: Node loads mermaid for the tests, so Vite's plugin does not reach it.
    server: { deps: { external: [/\/src\/js\/(?:mermaidRepairs|countingMeasurer|paintLimits|rareScripts)\.ts$/] } }, // Why: Mermaid's files get these modules from Node, and the tests must see the same ones, because they count.
    // Why: Agent worktrees contain copies of this suite, and the installer test uses the Node test runner.
    exclude: [...configDefaults.exclude, ".claude/**", "tools/pluginInstall.test.mjs"],
    // Spec: 1.8.1, 1.8.2. The built-in JUnit reporter writes the XML report to
    // the gitignored output/test-results/ next to the console output; a release
    // test run copies it into test-records/<version>/.
    // Why: A fixed hostname replaces the machine name, and the file leaves out
    // console output and stack traces, which can hold absolute paths.
    reporters: ["default", ["junit", { hostname: "localhost", includeConsoleOutput: false, stackTrace: false }]],
    outputFile: { junit: "output/test-results/vitest-junit.xml" },
  },
});
