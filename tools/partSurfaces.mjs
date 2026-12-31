// Spec: 3.2, 5.16.13, AT-ARC-03.
// Summary: The tool shall write what each file of src/js offers to the others into the lists of the parts (3.2).
// Why: The list declares the names for the review (R2 component boundaries), and written by hand it would part from the code.
//
//   node tools/partSurfaces.mjs             write the column
//   node tools/partSurfaces.mjs --check     exit 1 when the column is not what the code offers

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAst } from "vite";
import { SPEC_OUTPUT } from "./specTables.mjs";

// Why: The spec is Japanese and this file stays ASCII, so the words of the table are escapes: "none", the outside of the layers, and the head of the column.
export const NOTHING = "\u7121\u3044";
export const OUTSIDE = "\u5c64\u306e\u5916";
const SURFACE_HEAD = "\u516c\u958b\u9762";
const SEPARATOR = "\u30fb";
/** Summary: The expression shall match a row of the two lists: the name, the layer, the responsibility, the surface and the parent IDs. */
const ROW = new RegExp(`^\\| \`([\\w./]+)\` \\| (Entity|Use Case|Adapter|Framework|${OUTSIDE}) \\| ([^|\\n]+) \\| ([^|\\n]*) \\| ([^|\\n]*) \\|$`, "gm");

/**
 * @typedef {{name: string, path: string, layer: string, responsibility: string, surface: string, parents: string}} PartRow
 */

/**
 * Summary: The function shall return the path under src/js that a row of the lists names; a class is named without its folder.
 * @param {string} name
 * @returns {string}
 * @purity pure
 */
const pathOf = (name) => (/[./]/.test(name) ? name : `classes/${name}.ts`);

/**
 * Summary: The function shall return the rows of the two lists of the spec, in their order.
 * @param {string} spec
 * @returns {PartRow[]}
 * @purity pure
 */
export function partRows(spec) {
  return [...spec.matchAll(ROW)].map(([, name, layer, responsibility, surface, parents]) => ({ name, path: pathOf(name), layer, responsibility, surface, parents }));
}

/**
 * @param {any} node  a class
 * @returns {{methods: string[], fields: string[]}} the names of its public methods and accessors, and of all its fields
 * @purity pure
 */
export function membersOf(node) {
  /** @type {any[]} */
  const members = node.body.body;
  /** @purity pure */
  const nameOf = (/** @type {any} */ member) => (member.computed || member.key.type !== "Identifier" ? "" : member.key.name);
  const methods = members.filter((member) => member.type === "MethodDefinition" && member.kind !== "constructor").map(nameOf);
  const fields = members.filter((member) => member.type === "PropertyDefinition").map((member) => (member.key.type === "PrivateIdentifier" ? `#${member.key.name}` : nameOf(member)));
  return { methods: [...new Set(methods)].filter((name) => name !== "" && !name.startsWith("_")), fields };
}

/**
 * @param {any} declaration
 * @returns {string[]}
 * @purity pure
 */
function declaredNames(declaration) {
  if (declaration.type === "VariableDeclaration") return declaration.declarations.flatMap((/** @type {any} */ { id }) => (id.type === "Identifier" ? [id.name] : []));
  return declaration.id ? [declaration.id.name] : [];
}

/**
 * Summary: The function shall return what a source exports, and the classes among it: an export default stands under the name of its class, or under "default".
 * @param {string} source
 * @returns {{values: string[], types: string[], classes: {name: string, node: any}[]}}
 * @purity pure
 */
export function exportsOf(source) {
  const body = /** @type {any[]} */ (/** @type {unknown} */ (parseAst(source, { lang: "ts" }).body));
  /** @type {{values: string[], types: string[], classes: {name: string, node: any}[]}} */
  const found = { values: [], types: [], classes: [] };
  const classes = new Map(body.map((node) => node.declaration ?? node).filter((node) => node?.type === "ClassDeclaration").map((node) => [node.id?.name ?? "default", node]));
  /** @purity non-pure */
  const add = (/** @type {string} */ name, /** @type {boolean} */ isType) => {
    const node = classes.get(name);
    if (node) found.classes.push({ name, node });
    else (isType ? found.types : found.values).push(name);
  };
  for (const node of body) {
    if (node.type === "ExportDefaultDeclaration") add(node.declaration.id?.name ?? node.declaration.name ?? "default", false);
    if (node.type !== "ExportNamedDeclaration") continue;
    const isType = node.exportKind === "type";
    for (const name of node.declaration ? declaredNames(node.declaration) : []) add(name, isType || node.declaration.type.startsWith("TS"));
    for (const specifier of node.specifiers) add(specifier.exported.name, isType || specifier.exportKind === "type");
  }
  return found;
}

/**
 * Summary: The function shall return the names that a file offers: the public methods of its classes, then its other exports.
 * @param {string} source
 * @returns {string[]}
 * @purity pure
 */
export function surfaceOf(source) {
  const { values, types, classes } = exportsOf(source);
  return [...new Set([...classes.flatMap(({ node }) => membersOf(node).methods), ...values, ...types])];
}

/**
 * Summary: The function shall return the spec with the surface of each file in its row.
 * @param {string} spec
 * @param {(path: string) => string} readSource
 * @returns {string}
 * @purity pure
 */
export function withSurfaces(spec, readSource) {
  return spec.replace(ROW, /** @purity pure */ (_row, name, layer, responsibility, _surface, parents) => {
    const surface = surfaceOf(readSource(pathOf(name))).map((offered) => `\`${offered}\``).join(SEPARATOR);
    return `| \`${name}\` | ${layer} | ${responsibility} | ${surface || NOTHING} | ${parents} |`;
  });
}

/** @purity non-pure */
function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const file = resolve(root, SPEC_OUTPUT);
  const raw = readFileSync(file, "utf8");
  const spec = raw.replaceAll("\r\n", "\n");
  if (!spec.includes(`| ${SURFACE_HEAD} |`)) throw new Error(`${SPEC_OUTPUT} has no column for the surfaces`);
  const next = withSurfaces(spec, (path) => readFileSync(resolve(root, "src/js", path), "utf8"));
  if (next === spec) return;
  if (process.argv[2] === "--check") {
    console.error(`${SPEC_OUTPUT}: the lists of the parts (3.2) do not say what the code offers (run node tools/partSurfaces.mjs)`);
    process.exitCode = 1;
    return;
  }
  writeFileSync(file, raw.includes("\r\n") ? next.replaceAll("\n", "\r\n") : next);
  console.log(`written: ${SPEC_OUTPUT}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
