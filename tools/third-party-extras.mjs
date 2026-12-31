// Why: Each list is checked against the bundle on every build: an unlisted mark, dependency
// or prebuilt dist, or a listed one that no longer applies, fails the build,
// so this file has to follow the dependencies.

/**
 * @typedef {object} TextSource - where a license text is read from, never the network
 * @property {string} [file] - a file in node_modules
 * @property {string} [saved] - a file in tools/third-party-licenses/, in place of file
 * @property {string} [from] - the first line to take
 * @property {string} [to] - the last line to take, itself included
 * @property {string} [until] - the line after the last one to take
 * @property {boolean} [uncomment] - the comment signs are taken off
 * @property {string} [legal] - the start of the legal comment of file to take, in place of its lines
 * @property {string} [pending] - no text yet: a release build fails while one is left
 * @typedef {{paths?: string[], requires?: string[], legal?: string[], contains?: string[]}} Marks
 * @typedef {Marks & {host: string, declared?: string[]}} EmbeddedPlace
 * @typedef {{name: string, versions?: string[], license: string, in: EmbeddedPlace[], texts: TextSource[]}} EmbeddedEntry
 * @typedef {Marks & {host: string, why: string}} IgnoredMark
 * @typedef {{host: string, dependency: string, why: string}} IgnoredDependency
 * @typedef {{published: string|null, license?: string, note?: string, texts?: TextSource[], addTexts?: TextSource[], prefaceTexts?: string[]}} PackageOverride
 * @typedef {{id: string, package: string}} BuildHelper
 */

/**
 * Spec: INV-75, INV-115 (4).
 * Summary: `published` shall be package.json's license field as it must be for the override to apply (null when the package has none), so an upstream license change fails the build.
 * Summary: Without `texts` the build shall use the package's own license files, while `addTexts` are appended, and `prefaceTexts` (plain strings) go before the license texts.
 * @type {Record<string, PackageOverride>}
 */
export const PACKAGE_OVERRIDES = {
  dompurify: {
    published: "(MPL-2.0 OR Apache-2.0)",
    license: "Apache-2.0",
    note: "Apache-2.0 chosen from (MPL-2.0 OR Apache-2.0)",
    // Why: LICENSE is the Apache-2.0 text, so the copyright line is taken from the dist header.
    addTexts: [{ file: "dist/purify.es.mjs", legal: "@license DOMPurify" }],
  },
  rolldown: {
    published: "MIT",
    // Why: THIRD-PARTY-LICENSE starts with rollup's and esbuild's MIT texts, taken
    // in two parts so that the esbuild helper entry shares the second; what follows
    // them is for the WebAssembly build of rolldown, none of which is in the page.
    texts: [
      { file: "LICENSE" },
      { file: "THIRD-PARTY-LICENSE", until: "---" },
      { file: "THIRD-PARTY-LICENSE", from: "Copyright (c) 2020 Evan Wallace", until: "---" },
    ],
  },
  "wordlist-english": {
    published: "MIT",
    license: "MIT",
    note: "word data: SCOWL 2017.08.24 (permissive notices in Copyright)",
    // Spec: INV-115 (3)(4), 5.22.5.
    // Why: The package has no LICENSE file, so its Copyright file, which holds the SCOWL notices, is kept whole.
    texts: [{ file: "Copyright" }],
    prefaceTexts: [
      "The spelling dictionary in this file is a modified version of SCOWL 2017.08.24 (via wordlist-english 1.2.1): possessive forms removed, words limited to the levels 10 to 50 of english, american and british, and packed into stems, suffix flags and front coding.\n" +
        "The dictionary data is under the SCOWL terms below, not under the Apache License 2.0 of GRSMD.",
    ],
  },
  vite: {
    published: "MIT",
    // Why: LICENSE.md goes on with the licenses of Vite's own (Node-side) bundled
    // dependencies, none of which is in the page; only the core part is used.
    texts: [{ file: "LICENSE.md", from: "MIT License", until: "# Licenses of bundled dependencies" }],
  },
};

/**
 * Summary: The list shall hold the code that the bundler adds to the page (virtual modules).
 * @type {BuildHelper[]}
 */
export const BUILD_HELPERS = [
  { id: "\0rolldown/runtime.js", package: "rolldown" },
  { id: "\0vite/modulepreload-polyfill.js", package: "vite" },
  { id: "\0vite/preload-helper.js", package: "vite" },
];

// Summary: The constants shall hold a text of Babel's destructuring helper, as it appears in a dist, and the file in which Mermaid's packages name the code that they carry.
const BABEL_DESTRUCTURE = "Invalid attempt to destructure non-iterable";
const MERMAID_NOTICES = "THIRD_PARTY_NOTICES";

/**
 * Summary: The list shall hold the third-party code inside a bundled package's dist, each entry with its places (`in`: one per host package) and the marks that show it there.
 * Summary: The marks shall be paths / requires / legal (marksOf in tools/notices.mjs), contains (a text in the host's bundled files) and declared (a dependency the host declares that is not a module, because its dist carries it).
 * Summary: For code found through pnpm path comments, `versions` shall be the version(s) they name, and an entry leaves `versions` out when the version is not known.
 * @type {EmbeddedEntry[]}
 */
export const EMBEDDED = [
  // Why: Mermaid's packages hold rewritten code of these projects and name them in their notice file, so each text comes from that file.
  {
    name: "@braintree/sanitize-url (ported)",
    license: "MIT",
    in: [{ host: "@mermaid-js/core", contains: ["of @braintree/sanitize-url (https://github.com/braintree/sanitize-url, MIT"] }],
    texts: [{ file: `@mermaid-js/core/${MERMAID_NOTICES}`, from: "@braintree/sanitize-url", until: "mermaid-ascii" }],
  },
  {
    name: "d3-sankey (ported)",
    versions: ["0.12.3"],
    license: "BSD-3-Clause",
    in: [{ host: "@mermaid-js/diagram-sankey", contains: ["as d3-sankey 0.12.3's `sankey()` does"] }],
    texts: [{ file: `@mermaid-js/diagram-sankey/${MERMAID_NOTICES}`, from: "d3-sankey", until: "d3-array" }],
  },
  {
    name: "d3-array (ported)",
    versions: ["2.12.1"],
    license: "BSD-3-Clause",
    in: [{ host: "@mermaid-js/diagram-sankey", contains: ["d3-array 2's `sum`"] }],
    texts: [{ file: `@mermaid-js/diagram-sankey/${MERMAID_NOTICES}`, from: "d3-array", until: "d3-shape" }],
  },
  {
    name: "d3-shape (ported)",
    versions: ["1.3.7"],
    license: "BSD-3-Clause",
    in: [{ host: "@mermaid-js/diagram-sankey", contains: ["c1: { x: mx, y: link.y0 }"] }],
    texts: [{ file: `@mermaid-js/diagram-sankey/${MERMAID_NOTICES}`, from: "d3-shape" }],
  },
  {
    name: "d3-hierarchy (ported)",
    versions: ["3.1.2"],
    license: "ISC",
    in: [{ host: "@mermaid-js/diagram-treemap", legal: ["d3-hierarchy 3.1.2's"] }],
    texts: [{ file: `@mermaid-js/diagram-treemap/${MERMAID_NOTICES}`, from: "d3-hierarchy", until: "d3-format" }],
  },
  {
    name: "d3-format (ported)",
    versions: ["3.1.2"],
    license: "ISC",
    in: [{ host: "@mermaid-js/diagram-treemap", legal: ["d3-format 3.1.2's"] }],
    texts: [{ file: `@mermaid-js/diagram-treemap/${MERMAID_NOTICES}`, from: "d3-format" }],
  },
  {
    name: "venn.js (ported)",
    versions: ["2.0.0"],
    license: "MIT",
    in: [{ host: "@mermaid-js/diagram-venn", legal: ["Circle geometry for the venn solver", "Normalising and scaling a venn solution", "Where each area of a venn solution is", "The venn solver"] }],
    texts: [{ file: `@mermaid-js/diagram-venn/${MERMAID_NOTICES}`, from: "venn.js", to: "SOFTWARE." }],
  },
  {
    name: "fmin (ported)",
    versions: ["0.0.4"],
    license: "BSD-3-Clause",
    in: [{ host: "@mermaid-js/diagram-venn", legal: ["The optimisers of the venn solver"] }],
    texts: [{ file: `@mermaid-js/diagram-venn/${MERMAID_NOTICES}`, from: "fmin 0.0.4" }],
  },
  {
    name: "ZenUML Core (adapted)",
    license: "MIT",
    in: [{ host: "@mermaid-js/diagram-zenuml", contains: ["Adapted from https://github.com/mermaid-js/zenuml-core (MIT)."] }],
    texts: [{ file: `@mermaid-js/diagram-zenuml/${MERMAID_NOTICES}`, from: "ZenUML Core" }],
  },
  // Why: plantuml-encoder is a browserify bundle that includes pako's deflate, so pako is listed as embedded.
  {
    name: "pako",
    versions: ["1.0.10"],
    license: "(MIT AND Zlib)",
    in: [{ host: "plantuml-encoder", requires: ["pako"] }],
    texts: [
      { saved: "pako-1.0.10/LICENSE" },
      {
        file: "plantuml-encoder/dist/plantuml-encoder.js",
        from: "// (C) 1995-2013 Jean-loup Gailly and Mark Adler",
        to: "// 3. This notice may not be removed",
        uncomment: true,
      },
    ],
  },
  // Why: roughjs's bundled/rough.esm.js (rollup + terser) carries its four
  // dependencies and has no imports; the versions are the installed ones, because the
  // version roughjs bundled is not known (spec A.2).
  { name: "path-data-parser", versions: ["0.1.0"], license: "MIT", in: [{ host: "roughjs", declared: ["path-data-parser"], contains: ["A:7,a:7,C:6"] }], texts: [{ file: "path-data-parser/LICENSE" }] },
  { name: "points-on-curve", versions: ["0.2.0"], license: "MIT", in: [{ host: "roughjs", declared: ["points-on-curve"] }], texts: [{ file: "points-on-curve/LICENSE" }] },
  { name: "points-on-path", versions: ["0.2.1"], license: "MIT", in: [{ host: "roughjs", declared: ["points-on-path"] }], texts: [{ file: "points-on-path/LICENSE" }] },
  { name: "hachure-fill", versions: ["0.5.2"], license: "MIT", in: [{ host: "roughjs", declared: ["hachure-fill"] }], texts: [{ file: "hachure-fill/LICENSE" }] },
  // Why: Other tools put these helpers into a dist (ruling Q2 and Q-C).
  {
    name: "Babel helpers",
    license: "MIT",
    in: [{ host: "dompurify", legal: ["regenerator-runtime -- Copyright"], contains: [BABEL_DESTRUCTURE] }],
    texts: [{ file: "dompurify/dist/purify.es.mjs", legal: "regenerator-runtime" }, { saved: "babel-helpers-7.29.10/LICENSE" }],
  },
  {
    name: "browserify prelude (browser-pack)",
    license: "MIT",
    in: [{ host: "plantuml-encoder", contains: ['"function"==typeof require&&require'] }],
    // Why: browserify ^16.x uses browser-pack ^6.0.1 and the exact version is not
    // known; its LICENSE has no copyright line, so it is shown as published.
    texts: [{ saved: "browser-pack-6.1.0/LICENSE" }],
  },
];

/**
 * Summary: The list shall hold the marks that are not third-party code, each with the reason.
 * @type {IgnoredMark[]}
 */
export const IGNORED_MARKS = [
  { host: "marked", legal: ["marked v"], why: "marked's own header (its LICENSE is included)" },
  { host: "dompurify", legal: ["@license DOMPurify"], why: "DOMPurify's own header (included through PACKAGE_OVERRIDES)" },
];

/**
 * Summary: The list shall hold the dependencies that a bundled package declares but that are not modules of the bundle and are not inside its dist either, each with the reason.
 * @type {IgnoredDependency[]}
 */
export const IGNORED_DEPENDENCIES = [
  { host: "katex", dependency: "commander", why: "the katex command line tool only" },
];

/**
 * Summary: The record shall hold what each prebuilt dist in the bundle holds besides its own code, by package@version, as read by a person (2026-10-25; Mermaid 13: 2026-12-24): the names of its EMBEDDED entries, or [] for none.
 * Why: A new version needs a new record, so each update of such a package means reading its dist again.
 * @type {Record<string, string[]>}
 */
export const DIST_RECORDS = {
  "@mermaid-js/core@13.0.0": ["@braintree/sanitize-url (ported)"],
  "@mermaid-js/diagram-agentflow@13.0.0": [],
  "@mermaid-js/diagram-architecture@13.0.0": [],
  "@mermaid-js/diagram-block@13.0.0": [],
  "@mermaid-js/diagram-c4@13.0.0": [],
  "@mermaid-js/diagram-class@13.0.0": [],
  "@mermaid-js/diagram-cynefin@13.0.0": [],
  "@mermaid-js/diagram-er@13.0.0": [],
  "@mermaid-js/diagram-eventmodeling@13.0.0": [],
  "@mermaid-js/diagram-flowchart@13.0.0": [],
  "@mermaid-js/diagram-gantt@13.0.0": [],
  "@mermaid-js/diagram-gitgraph@13.0.0": [],
  "@mermaid-js/diagram-info@13.0.0": [],
  "@mermaid-js/diagram-ishikawa@13.0.0": [],
  "@mermaid-js/diagram-journey@13.0.0": [],
  "@mermaid-js/diagram-json@13.0.0": [],
  "@mermaid-js/diagram-kanban@13.0.0": [],
  "@mermaid-js/diagram-mindmap@13.0.0": [],
  "@mermaid-js/diagram-packet@13.0.0": [],
  "@mermaid-js/diagram-pie@13.0.0": [],
  "@mermaid-js/diagram-quadrant@13.0.0": [],
  "@mermaid-js/diagram-radar@13.0.0": [],
  "@mermaid-js/diagram-railroad@13.0.0": [],
  "@mermaid-js/diagram-requirement@13.0.0": [],
  "@mermaid-js/diagram-sankey@13.0.0": ["d3-sankey (ported)", "d3-array (ported)", "d3-shape (ported)"],
  "@mermaid-js/diagram-sequence@13.0.0": [],
  "@mermaid-js/diagram-state@13.0.0": [],
  "@mermaid-js/diagram-timeline@13.0.0": [],
  "@mermaid-js/diagram-treemap@13.0.0": ["d3-hierarchy (ported)", "d3-format (ported)"],
  "@mermaid-js/diagram-treeview@13.0.0": [],
  "@mermaid-js/diagram-usecase@13.0.0": [],
  "@mermaid-js/diagram-venn@13.0.0": ["venn.js (ported)", "fmin (ported)"],
  "@mermaid-js/diagram-wardley@13.0.0": [],
  "@mermaid-js/diagram-xychart@13.0.0": [],
  "@mermaid-js/diagram-zenuml@13.0.0": ["ZenUML Core (adapted)"],
  "@mermaid-js/mermaid-base@13.0.0": [],
  "@mermaid-js/plugin-hand-drawn@13.0.0": [],
  "@mermaid-js/shared@13.0.0": [],
  "dompurify@3.5.1": ["Babel helpers"],
  "highlight.js@11.13.0": [],
  "katex@0.19.1": [],
  "marked-katex-extension@5.1.13": [],
  "marked@18.4.4": [],
  "mermaid@13.0.0": [],
  "plantuml-encoder@1.4.0": ["pako", "browserify prelude (browser-pack)"],
  "roughjs@4.6.6": ["path-data-parser", "points-on-curve", "points-on-path", "hachure-fill"],
};

/**
 * Summary: The source shall give the SIL Open Font License 1.1 text for the KaTeX fonts: the license part of a font package's LICENSE (nothing of that font is bundled).
 */
export const OFL_TEXT = { saved: "fontsource-inter-5.3.0/LICENSE", from: "SIL OPEN FONT LICENSE Version 1.1" };
