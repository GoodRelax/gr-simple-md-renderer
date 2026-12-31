// Spec: 5.28.2 (2), INV-135 (2).
// Summary: The module shall put the functions of src/js/mermaidRepairs.ts and src/js/countingMeasurer.ts into the places of mermaid where a long text takes seconds.
// Why: Mermaid has no setting for it, and its plugins get a diagram only after the time is spent.
// Why: Who takes a new version of mermaid: when a text of the table is gone, the build and the unit tests stop here. Look in the new version whether an id of a part still holds the names of the parts around it, and whether every label still goes through layoutLabel(); then write the new text into the table, or take the row out. The times are in AT-MMF-22.

import { registerHooks } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** @typedef {import("vite").Plugin} Plugin */

/** Summary: The function shall return the path of the file that holds a function of the table. */
const fileOf = (/** @type {string} */ name) => join(import.meta.dirname, "../src/js", name === "countingMeasurer" ? "countingMeasurer.ts" : "mermaidRepairs.ts");
const ESCAPED = "(needs.test(name) ? name.replace(all, hex) : name);";
/**
 * Summary: The table shall hold, for each file of mermaid 13.0.0, the function that goes into it, the texts to find (each stands there once), and what comes in their place.
 * @type {{file: string, name: string, texts: [string, string][]}[]}
 */
const REPAIRS = [
  { file: "diagram-treemap/dist/parser/normalise.js", name: "shortId", texts: [["parent ? `${parent.path}/${escaped}` : escaped;", "shortId(parent ? `${parent.path}/${escaped}` : escaped);"]] },
  { file: "diagram-treeview/dist/parser/normalise.js", name: "shortId", texts: [["parent ? `${parent.path}/${escapeName(n.name)}` : escapeName(n.name);", "shortId(parent ? `${parent.path}/${escapeName(n.name)}` : escapeName(n.name));"]] },
  {
    file: "diagram-json/dist/parser/path.js",
    name: "shortId",
    texts: [
      ["return `${base}[${JSON.stringify(key)}]`;", "return shortId(`${base}[${JSON.stringify(key)}]`);"],
      ["return base === '' ? key : `${base}.${key}`;", "return shortId(base === '' ? key : `${base}.${key}`);"],
    ],
  },
  // Why: An index ([0]) in the id of a JSON or YAML value needs no change: mermaid takes 256 levels of JSON (MAX_JSON_DEPTH) and 64 of YAML (MAX_YAML_DEPTH), so indexes alone add some hundred characters. Look at it again when a new version takes more levels.
  // Why: The other kinds make the ids of their parts from names that go through one of these two functions, but for architecture, block and radar diagrams: these keep a long name in the id of one part, and no other part repeats it (0.1 s for a name of 20,000 characters and 2,500 parts, 2026-12-24).
  { file: "shared/dist/parser/support.js", name: "shortId", texts: [[`return (name) => ${ESCAPED}`, `return (name) => shortId${ESCAPED}`]] },
  {
    // Why: One line of a flowchart makes hundreds of edges from one name (a --> b & c & ...). Who writes the id of such an edge in a style writes the long one, so it is looked for in both forms.
    file: "shared/dist/parser/flow-model.js",
    name: "shortId",
    texts: [
      ["edge.id = `L_${start}_${end}_${count === 0 ? 0 : count + 1}`;", "edge.id = shortId(`L_${start}_${end}_${count === 0 ? 0 : count + 1}`);"],
      ["return edgeById.get(id);", "return edgeById.get(id) ?? edgeById.get(shortId(id));"],
    ],
  },
  {
    file: "core/dist/parser-kit/ast.js",
    name: "shortId",
    texts: [
      ["return name.replace(/[%>@#]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);", "return shortId(name.replace(/[%>@#]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`));"],
      ["    }\n    return name;\n}", "    }\n    return shortId(name);\n}"],
    ],
  },
  {
    // Why: Every kind of diagram lays out its labels with this function (layoutLabel), but for the lines of code of an eventmodeling diagram (layoutLiteralLine), whose words are measured and so counted below. Signs that are not drawn (**, <b>) take time too, so the label counts as it is written.
    file: "core/dist/text/label.js",
    name: "countText, startLabel",
    // Why: At each soft hyphen, mermaid joins all that is left of the word: without the count, a label of 4,900 characters took 2.5 s in the rows of a packet diagram (Safari).
    texts: [
      ["    const metrics = measurer.metrics(font);\n", "    font = startLabel(raw, font); const metrics = measurer.metrics(font);\n"],
      ["        const part = parts[p];\n", "        const part = parts[p]; countText(rest, 0.1);\n"],
    ],
  },
  {
    // Why: Every kind gets its measurer here, and some (JSON, railroad, gitGraph) measure texts that never go through layoutLabel.
    file: "mermaid-base/dist/measurer.js",
    name: "countingMeasurer",
    texts: [["    return shared ?? table;\n", "    return countingMeasurer(shared ?? table);\n"]],
  },
];
export const REPAIRED_FILES = REPAIRS.map(({ file }) => `@mermaid-js/${file}`);

/** @purity pure */
const repairOf = (/** @type {string} */ id) => REPAIRS.find(({ file }) => id.replaceAll("\\", "/").endsWith(`/@mermaid-js/${file}`));

/**
 * Summary: The function shall return the code of a file of mermaid with its repair, or null for a file that needs none.
 * @param {string} code
 * @param {string} id - the path or the URL of the file
 * @param {(path: string) => string} importFrom - returns what the file imports from for the path of a file
 * @throws {Error} a text of the table does not stand in the file once
 * @purity pure
 */
export function repaired(code, id, importFrom) {
  const repair = repairOf(id);
  if (!repair) return null;
  let whole = code.replaceAll("\r\n", "\n");
  for (const [old, next] of repair.texts) {
    if (whole.split(old).length !== 2) throw new Error(`mermaid-repairs: @mermaid-js/${repair.file} does not hold this text once: ${old} (see tools/mermaidRepairs.mjs)`);
    whole = whole.replace(old, () => next);
  }
  return `import { ${repair.name} } from ${JSON.stringify(importFrom(fileOf(repair.name)))}; ${whole}`; // Why: Without a line of its own, the import moves no line of mermaid in an error or a debugger.
}

/**
 * Summary: The function shall make the plugin that repairs mermaid in the build and in the dev server, which builds mermaid in the same way.
 * @returns {Plugin}
 * @purity non-pure
 */
export function mermaidRepairs() {
  /** @type {Set<unknown>} */
  const done = new Set();
  return {
    name: "mermaid-repairs",
    enforce: "pre",
    /** @purity non-pure */
    buildStart: () => done.clear(),
    /** @purity non-pure */
    transform(code, id) {
      const whole = repaired(code, id, (path) => path.replaceAll("\\", "/"));
      if (whole === null) return null;
      done.add(repairOf(id));
      return { code: whole, map: null };
    },
    /** @purity semi-pure-mutable */
    buildEnd(error) {
      const missing = REPAIRS.find((repair) => !done.has(repair));
      if (!error && missing) this.error(`mermaid-repairs: mermaid has no file @mermaid-js/${missing.file} any more (see tools/mermaidRepairs.mjs)`);
    },
  };
}

/**
 * Summary: The function shall repair mermaid in Node, which loads it for the unit tests without Vite.
 * @purity non-pure
 */
export function repairInNode() {
  registerHooks({
    /** @purity non-pure */
    load(url, context, next) {
      const loaded = next(url, context);
      const whole = repairOf(url) ? repaired(String(loaded.source), url, (path) => pathToFileURL(path).href) : null;
      return whole === null ? loaded : { ...loaded, source: whole };
    },
  });
}
