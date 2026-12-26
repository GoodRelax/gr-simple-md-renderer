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
const OUTSIDE = "\u5c64\u306e\u5916";
// Why: These limits are GRSMD's own (5.16.13); the upstream standards give none.
const MOST = { lines: 400, methods: 20, fields: 20, exports: 15 };

const baseOf = (path: string) => posix.basename(path, ".ts");
const wordsOf = (name: string) => name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z0-9]+/g) ?? [];

/**
 * Summary: The function shall return a reader that reads a source once and gives the same answer again.
 * Why: Most checks ask for every file of src/js, and reading them all each time took more than the 5 s of a test beside other runs.
 */
function readOnce<T>(readSource: (source: string) => T): (source: string) => T {
  const answers = new Map<string, T>();
  return (source) => {
    const answer = answers.has(source) ? (answers.get(source) as T) : readSource(source);
    answers.set(source, answer);
    return answer;
  };
}

const typedTreeOf = readOnce((source) => parseAst(source, { lang: "ts" }));
const runtimeTreeOf = readOnce(parseRuntimeAst);
const offersOf = readOnce(exportsOf);

function nodesOf(source: string, isWanted: (node: AstNode) => boolean, tree: unknown = runtimeTreeOf(source)): AstNode[] {
  const found: AstNode[] = [];
  const visit = (node: AstNode) => {
    if (isWanted(node)) found.push(node);
    for (const value of Object.values(node)) for (const child of [value].flat()) if (isAstNode(child)) visit(child);
  };
  visit(tree as AstNode);
  return found;
}

/** Summary: The function shall return the words of the list that stand in the name of the file or of a class in it. */
export function wordsNotUsed({ path, source }: Part, words: string[]): string[] {
  const { values, classes } = offersOf(source);
  const named = nodesOf(source, ({ type }) => /^Class/.test(type)).map((node) => (node as { id?: { name: string } | null }).id?.name ?? "");
  const stemOf = (word: string) => word.toLowerCase().replace(/s$/, "");
  const used = new Set([baseOf(path), ...named, ...values, ...classes.map(({ name }) => name)].filter((name) => /^[A-Z]/.test(name) || name === baseOf(path)).flatMap(wordsOf).map(stemOf));
  return words.filter((word) => used.has(stemOf(word)));
}

/** Summary: The function shall tell whether a file holds only the types of ports, or only the tables of a state machine, as its name says. */
function isPortsOrTables({ path, source }: Part): boolean {
  if (/Ports\.ts$/.test(path)) return runtimeTreeOf(source).body.length === 0;
  if (!/Transitions\.ts$/.test(path)) return false;
  type Named = { type: string; id?: { name?: string } | null; init?: { type: string } | null };
  const isCode = ({ type, init }: Named) => /^(?:Function|Class)Declaration$/.test(type) || (type === "VariableDeclarator" && /Function|Class/.test(init?.type ?? ""));
  const functions = nodesOf(source, (node) => isCode(node as unknown as Named)).map((node) => (node as unknown as Named).id?.name ?? "default");
  return offersOf(source).classes.length === 0 && offersOf(source).values.every((name) => !functions.includes(name));
}

/** Summary: The function shall return the first word of the name of a use case when it is no verb of the list. */
export function useCaseWithoutVerb(part: Part, verbs: string[]): string[] {
  if (part.layer !== "Use Case" || isPortsOrTables(part)) return [];
  const [first = ""] = wordsOf(baseOf(part.path));
  return verbs.some((verb) => verb.toLowerCase() === first.toLowerCase()) ? [] : [first];
}

/** Summary: The function shall return what the name of a file of functions alone lacks for its layer: a noun phrase, or in Adapter both the way it works and its part. */
export function nameShapeGaps({ path, layer, source }: Part, waysOfWork: string[], notNouns: string[]): string[] {
  if (layer === "Use Case" || ![...INNER, ...OUTER].includes(layer) || offersOf(source).classes.length > 0) return [];
  const words = wordsOf(baseOf(path)).map((word) => word.toLowerCase());
  const gaps = { noun: !notNouns.includes(words[0]), way: layer !== "Adapter" || words.some((word) => waysOfWork.includes(word)), role: layer !== "Adapter" || words.some((word) => !waysOfWork.includes(word)) };
  return Object.entries(gaps).filter(([, isThere]) => !isThere).map(([gap]) => gap);
}

/** Summary: The function shall count the lines of a source that hold more than a comment. */
export function codeLineCount(source: string): number {
  const masked = maskRanges(source, literalRanges(typedTreeOf(source)));
  const comments = [...masked.matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g)].map((found): [number, number] => [found.index, found.index + found[0].length]);
  const kept = maskRanges(source, comments);
  return kept.split("\n").filter((line) => line.trim() !== "").length;
}

/** Summary: The function shall return which sizes of a file are over their limits: its lines, the public methods or the fields of a class, or its exports besides classes and types. */
export function sizesOverLimit({ source }: Part): string[] {
  const { values } = offersOf(source);
  const classNodes = nodesOf(source, ({ type }) => /^Class(?:Declaration|Expression)$/.test(type), typedTreeOf(source)); // Why: The tree without types has no field that "declare" stands before.
  const arrowFields = (node: AstNode) => (node as unknown as { body: { body: { type: string; key: { name?: string }; value?: { type: string } | null }[] } }).body.body.filter(({ type, key, value }) => type === "PropertyDefinition" && /Function/.test(value?.type ?? "") && !(key.name ?? "_").startsWith("_"));
  const members = classNodes.map((node) => ({ methods: [...membersOf(node).methods, ...arrowFields(node)], fields: membersOf(node).fields }));
  const objects = nodesOf(source, ({ type }) => type === "ObjectExpression").map((node) => (node as unknown as { properties: { value?: { type: string } }[] }).properties.filter(({ value }) => /Function/.test(value?.type ?? "")).length);
  const most = (counts: number[]) => Math.max(0, ...counts);
  const sizes = { lines: codeLineCount(source), methods: most([...members.map(({ methods }) => methods.length), ...objects]), fields: most(members.map(({ fields }) => fields.length)), exports: values.length };
  return (Object.keys(MOST) as (keyof typeof MOST)[]).filter((size) => sizes[size] > MOST[size]);
}

/** Summary: The function shall return the tables of state machines that a file of an outer layer holds: a constant that is named so, or that is made with row() of stateTable.ts; a function that makes rows is none. */
export function outerStateTables({ layer, source }: Part): string[] {
  if (![...OUTER, OUTSIDE].includes(layer)) return [];
  const isRow = ({ type, callee }: { type: string; callee?: { name?: string } }) => type === "CallExpression" && callee?.name === "row";
  const constants = nodesOf(source, ({ type }) => type === "VariableDeclarator") as unknown as { id: { name?: string }; init: { type: string } | null; start: number; end: number }[];
  const rows = nodesOf(source, (node) => isRow(node as never)) as unknown as { start: number }[];
  const importsRow = /import \{[^}]*\brow\b[^}]*\} from "[^"]*stateTable\.ts"/.test(source);
  const isTable = ({ id, init, start, end }: (typeof constants)[number]) => !/Function/.test(init?.type ?? "") && (/StateMachine$/.test(id.name ?? "") || (importsRow && rows.some((row) => row.start > start && row.start < end)));
  const tables = constants.filter(isTable);
  const names = tables.filter((table) => !tables.some((other) => other !== table && other.start < table.start && other.end >= table.end)).map(({ id }) => id.name ?? "");
  // Why: A table can stand in a field, in what a function returns, or be made with row() under another name; the import of row() shows each of them.
  const takesRow = runtimeTreeOf(source).body.some((node) => node.type === "ImportDeclaration" && /stateTable\.ts$/.test(node.source.value) && node.specifiers.some((one) => one.type === "ImportNamespaceSpecifier" || (one.type === "ImportSpecifier" && (one.imported as { name?: string }).name === "row")));
  return names.length === 0 && takesRow ? ["row"] : names;
}

const DIALOGS = ["confirm", "alert", "prompt"];
const WINDOWS = ["window", "globalThis", "self", "top", "parent", "frames", "defaultView", "view"];

/** Summary: The function shall return the dialogs of the browser that a file of an outer layer opens. */
export function browserDialogs({ layer, source }: Part): string[] {
  if (![...OUTER, OUTSIDE].includes(layer)) return [];
  const { names, declared } = read(source);
  type Loose = { type: string; name?: string; value?: unknown; object?: Loose; property?: Loose; id?: Loose; init?: Loose | null; properties?: { key?: Loose }[] };
  const nameOf = (node?: Loose | null): string => String(node?.property ? nameOf(node.property) : (node?.name ?? node?.value ?? ""));
  const holders = nodesOf(source, ({ type }) => type === "VariableDeclarator") as unknown as Loose[];
  const ofWindow = holders.filter(({ init }) => WINDOWS.includes(nameOf(init)));
  const windows = [...WINDOWS, ...ofWindow.map(({ id }) => id?.name ?? "").filter((name) => name !== "")];
  const taken = ofWindow.flatMap(({ id }) => (id?.properties ?? []).map(({ key }) => nameOf(key)));
  const members = (nodesOf(source, ({ type }) => type === "MemberExpression") as unknown as Loose[]).filter(({ object }) => windows.includes(nameOf(object))).map(nameOf);
  const onWindow = [...taken, ...members];
  return DIALOGS.filter((dialog) => onWindow.includes(dialog) || (names.has(dialog) && !declared.has(dialog)));
}

/** Summary: The function shall return the use cases that a file of an outer layer makes with new. */
export function madeUseCases({ path, layer, source }: Part, useCases: string[]): string[] {
  if (!OUTER.includes(layer)) return [];
  // Why: The class of a use case has no other use here than to be made, so an outer layer imports its type only; a function or a constant of a use case has a name of its own.
  type Loose = { source: { value: string } | null; specifiers?: { type: string; local: { name: string }; imported?: { name?: string } }[] };
  const from = nodesOf(source, ({ type }) => /^(?:ImportDeclaration|ImportExpression|ExportNamedDeclaration|ExportAllDeclaration)$/.test(type)) as unknown as Loose[];
  const ofUseCase = from.filter((node) => node.source && useCases.includes(posix.join(posix.dirname(path), String(node.source.value))));
  return ofUseCase.flatMap(({ specifiers }) => (specifiers ? specifiers.filter(({ type, local, imported }) => /Default|Namespace/.test(type) || imported?.name === "default" || local.name === "default").map(({ local }) => local.name) : ["import()"]));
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
