import { posix } from "node:path";
import { parseAst } from "vite";
import { exportsOf, membersOf } from "../../../tools/partSurfaces.mjs";
import { literalRanges, maskRanges } from "./commentCheck.ts";
import { read } from "./moduleReads.ts";
import { outsideNamesOf, packagesIn } from "./outsideNames.ts";
import { isAstNode, parseRuntimeAst } from "./runtimeAst.ts";
import type { AstNode } from "./runtimeAst.ts";

// Spec: 5.16.13.
// Why: Each check takes a file as text and gives the names that break its rule, so that one check serves the files of src/js and the planted ones, and an exception can name exactly what it allows.

/** Summary: The type shall be a file of src/js by its path there, with its layer in the spec (3.2). */
export type Part = { path: string; layer: string; source: string };

const INNER = ["Entity", "Use Case"];
const OUTER = ["Adapter", "Framework"];
// Why: These limits are GRSMD's own (5.16.13); the upstream standards give none.
const MOST = { lines: 400, methods: 20, fields: 20, exports: 15 };

const baseOf = (path: string) => posix.basename(path, ".ts");
const wordsOf = (name: string) => name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z0-9]+/g) ?? [];

function nodesOf(source: string, isWanted: (node: AstNode) => boolean): AstNode[] {
  const found: AstNode[] = [];
  const visit = (node: AstNode) => {
    if (isWanted(node)) found.push(node);
    for (const value of Object.values(node)) for (const child of [value].flat()) if (isAstNode(child)) visit(child);
  };
  visit(parseRuntimeAst(source) as AstNode);
  return found;
}

/** Summary: The function shall return the words of the list that stand in the name of the file or of a class in it. */
export function wordsNotUsed({ path, source }: Part, words: string[]): string[] {
  const classes = nodesOf(source, ({ type }) => type === "ClassDeclaration").map((node) => (node as { id?: { name: string } | null }).id?.name ?? "");
  const used = new Set([baseOf(path), ...classes].flatMap(wordsOf).map((word) => word.toLowerCase()));
  return words.filter((word) => used.has(word.toLowerCase()));
}

/** Summary: The function shall tell whether a file holds only the types of ports, or only the tables of a state machine, as its name says. */
function isPortsOrTables({ path, source }: Part): boolean {
  if (/Ports\.ts$/.test(path)) return parseRuntimeAst(source).body.length === 0;
  if (!/Transitions\.ts$/.test(path)) return false;
  const functions = nodesOf(source, ({ type }) => /^(?:FunctionDeclaration|ClassDeclaration)$/.test(type)).map((node) => (node as { id?: { name: string } }).id?.name);
  return exportsOf(source).classes.length === 0 && exportsOf(source).values.every((name) => !functions.includes(name));
}

/** Summary: The function shall return the first word of the name of a use case when it is no verb of the list. */
export function useCaseWithoutVerb(part: Part, verbs: string[]): string[] {
  if (part.layer !== "Use Case" || isPortsOrTables(part)) return [];
  const [first = ""] = wordsOf(baseOf(part.path));
  return verbs.some((verb) => verb.toLowerCase() === first.toLowerCase()) ? [] : [first];
}

/** Summary: The function shall count the lines of a source that hold more than a comment. */
export function codeLineCount(source: string): number {
  const masked = maskRanges(source, literalRanges(parseAst(source, { lang: "ts" })));
  const comments = [...masked.matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g)].map((found): [number, number] => [found.index, found.index + found[0].length]);
  const kept = maskRanges(source, comments);
  return kept.split("\n").filter((line) => line.trim() !== "").length;
}

/** Summary: The function shall return which sizes of a file are over their limits: its lines, the public methods or the fields of a class, or its exports besides classes and types. */
export function sizesOverLimit({ source }: Part): string[] {
  const { values, classes } = exportsOf(source);
  const members = classes.map(({ node }) => membersOf(node));
  const most = (counts: number[]) => Math.max(0, ...counts);
  const sizes = { lines: codeLineCount(source), methods: most(members.map(({ methods }) => methods.length)), fields: most(members.map(({ fields }) => fields.length)), exports: values.length };
  return (Object.keys(MOST) as (keyof typeof MOST)[]).filter((size) => sizes[size] > MOST[size]);
}

/** Summary: The function shall return the tables of state machines that a file of an outer layer holds: a constant that is named so, or that is made with row() of stateTable.ts; a function that makes rows is none. */
export function outerStateTables({ layer, source }: Part): string[] {
  if (!OUTER.includes(layer)) return [];
  const isRow = ({ type, callee }: { type: string; callee?: { name?: string } }) => type === "CallExpression" && callee?.name === "row";
  const constants = nodesOf(source, ({ type }) => type === "VariableDeclarator") as unknown as { id: { name?: string }; init: { type: string } | null; start: number; end: number }[];
  const rows = nodesOf(source, (node) => isRow(node as never)) as unknown as { start: number }[];
  const importsRow = /import \{[^}]*\brow\b[^}]*\} from "[^"]*stateTable\.ts"/.test(source);
  const isTable = ({ id, init, start, end }: (typeof constants)[number]) => !/Function/.test(init?.type ?? "") && (/StateMachine$/.test(id.name ?? "") || (importsRow && rows.some((row) => row.start > start && row.start < end)));
  const tables = constants.filter(isTable);
  return tables.filter((table) => !tables.some((other) => other !== table && other.start < table.start && other.end >= table.end)).map(({ id }) => id.name ?? "");
}

const DIALOGS = ["confirm", "alert"];
const WINDOWS = ["window", "globalThis", "self"];

/** Summary: The function shall return the dialogs of the browser that a file of an outer layer opens. */
export function browserDialogs({ layer, source }: Part): string[] {
  if (!OUTER.includes(layer)) return [];
  const { names, declared } = read(source);
  const onWindow = nodesOf(source, ({ type }) => type === "MemberExpression").flatMap((node) => {
    const { object, property } = node as unknown as { object: { name?: string }; property: { name?: string } };
    return WINDOWS.includes(object.name ?? "") ? [property.name] : [];
  });
  return DIALOGS.filter((dialog) => onWindow.includes(dialog) || (names.has(dialog) && !declared.has(dialog)));
}

/** Summary: The function shall return the use cases that a file of an outer layer makes with new. */
export function madeUseCases({ path, layer, source }: Part, useCases: string[]): string[] {
  if (!OUTER.includes(layer)) return [];
  const made = new Set(nodesOf(source, ({ type }) => type === "NewExpression").map((node) => (node as { callee: { name?: string } }).callee.name));
  const imports = parseRuntimeAst(source).body.filter((node) => node.type === "ImportDeclaration") as unknown as { source: { value: string }; specifiers: { local: { name: string } }[] }[];
  return imports.filter(({ source: from }) => useCases.includes(posix.join(posix.dirname(path), from.value))).flatMap(({ specifiers }) => specifiers.map(({ local }) => local.name)).filter((name) => made.has(name));
}

const FILE_CALLS = ["createWritable", "queryPermission", "requestPermission", "showDirectoryPicker", "showOpenFilePicker", "showSaveFilePicker"];

/** Summary: The function shall return the calls of the browser's API for files on the disk; getFile() with an argument is the one of the port. */
export function fileApiCalls({ source }: Part): string[] {
  const calls = nodesOf(source, ({ type }) => type === "CallExpression") as unknown as { arguments: unknown[]; callee: { name?: string; property?: { name?: string } } }[];
  const names = calls.map(({ callee, arguments: given }) => ({ name: callee.property?.name ?? callee.name ?? "", isBare: given.length === 0 }));
  return [...new Set(names.filter(({ name, isBare }) => FILE_CALLS.includes(name) || (name === "getFile" && isBare)).map(({ name }) => name))].sort();
}

const HOST_NAMES = ["File", "FileSystemFileHandle", "performance"];

/** Summary: The function shall return the names of the browser that a file of an inner layer uses for files, the clock and errors; an error of the browser is known by its name as a text. */
export function hostNamesInside({ layer, source }: Part): string[] {
  if (!INNER.includes(layer)) return [];
  const outside = outsideNamesOf(source);
  const errors = nodesOf(source, ({ type }) => type === "Literal").map((node) => String((node as { value: unknown }).value)).filter((text) => /^[A-Z]\w*Error$/.test(text) && !(text in globalThis));
  return [...HOST_NAMES.filter((name) => outside.includes(name)), ...outside.filter((name) => /(?:Error|Exception)$/.test(name)), ...new Set(errors)].sort();
}

/** Summary: The function shall tell, as one name, that a file of an outer layer uses nothing from outside: then a calculation may stand in the wrong layer. */
export function nothingFromOutside({ layer, source }: Part): string[] {
  return OUTER.includes(layer) && outsideNamesOf(source).length === 0 && packagesIn(source).length === 0 ? ["none"] : [];
}
