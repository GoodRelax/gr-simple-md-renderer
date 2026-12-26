import { runInNewContext } from "node:vm";
import { read } from "./moduleReads.ts";

// Spec: 5.16.7, 5.16.13.
// Why: A list of what belongs to the language finds also a name from outside that nobody thought of (fetch, Worker, location, ...).

// Why: eval and Function run a text as code, which can reach the page without naming it.
const LANGUAGE_NAMES = (runInNewContext("Object.getOwnPropertyNames(globalThis)") as string[]).filter((name) => !["eval", "Function", "globalThis"].includes(name));
export const TYPE_NAMES = ["ArrayBufferLike", "ArrayLike", "Generator", "NonNullable", "Partial", "Pick", "Readonly", "ReadonlyArray", "ReadonlySet", "Record", "RegExpExecArray", "ReturnType"];
const LANGUAGE = new Set([...LANGUAGE_NAMES, ...TYPE_NAMES]);

/** Summary: The function shall return the names that a source takes from outside of the language and of itself. */
export function outsideNamesOf(source: string): string[] {
  const { names, declared } = read(source);
  return [...names].filter((name) => !declared.has(name) && !LANGUAGE.has(name));
}

/** Summary: The function shall return the packages that a source imports, types included. */
export const packagesIn = (source: string): string[] => [...new Set(read(source).imports)].filter((specifier) => !specifier.startsWith("."));
