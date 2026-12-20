// Spec: INV-127, INV-128, 5.23.
// Why: The worker script (workerScript.ts) and the tests share the work itself, so it sits here apart from the worker's messages.

import { findMatches } from "./textSearch.ts";
import type { HLJSApi } from "highlight.js";
import type { TextMatch } from "./textSearch.ts";

export type ColorTask = { kind: "color"; text: string; language: string };
export type FindTask = { kind: "find"; text: string; source: string; flags: string; limit: number };
/** Summary: The starts shall be the places of the matches to replace, or null for every match when the search did not count them all. */
export type ReplaceTask = { kind: "replace"; text: string; source: string; flags: string; template: string; starts: number[] | null };
export type WorkerTask = ColorTask | FindTask | ReplaceTask;

/** Summary: The ms shall be the time highlight.js took, without the start of the worker. */
export type ColorResult = { html: string; ms: number };
export type ReplaceResult = { text: string; count: number };
export type ResultOf<T extends WorkerTask> = T extends ColorTask ? ColorResult : T extends FindTask ? TextMatch[] : ReplaceResult;

/** Spec: 11-j. */
export type WorkerMessage = { kind: "started" } | { kind: "answered"; value: unknown } | { kind: "failed" };

/**
 * Spec: INV-128 (2).
 * Why: WebKit ends an expression that takes too long by itself and answers that there is no match, so the matches after that place would be missing from a count that looks complete.
 * Why: The last exec of a complete search takes 21 ms in 5 MB there, and one that gave up about 700 ms (measured 2026-12-20).
 */
const GIVEN_UP_MS = 100;

/** @purity pure */
export function isWebKit(userAgent: string): boolean {
  return /AppleWebKit/.test(userAgent) && !/Chrom/.test(userAgent);
}

/**
 * Summary: The function shall return what runs an expression once and throws when the browser's engine gave up.
 * Why: RegExp.prototype.exec, so the expression can have this as its own exec (replaceWatched).
 * @purity semi-pure-mutable
 */
function checkedExec(text: string): (re: RegExp) => RegExpExecArray | null {
  if (!isWebKit(navigator.userAgent)) return (re) => re.exec(text);
  /** @purity semi-pure-mutable */
  return (re) => {
    const startedAt = performance.now();
    const match = RegExp.prototype.exec.call(re, text);
    if (match === null && performance.now() - startedAt > GIVEN_UP_MS) throw new Error("the engine gave up");
    return match;
  };
}

/** @purity semi-pure-mutable */
function color({ text, language }: ColorTask, hljs: HLJSApi | null): ColorResult {
  if (!hljs) throw new Error("highlight.js is not there");
  const startedAt = performance.now();
  const { value, errorRaised } = hljs.highlight(text, { language });
  if (errorRaised) throw new Error("highlight.js gave up"); // Why: It catches the engine's error (Firefox ends a slow expression with one) and returns the text without colors, as if all were well.
  return { html: value, ms: performance.now() - startedAt };
}

/**
 * Spec: INV-128 (3).
 * Why: The search has found these places already, so the expression runs at them only, and a replace never takes longer than the search before it.
 * Why: String.prototype.replace takes each match from the expression's own exec, so the browser still expands the template.
 * @purity semi-pure-mutable
 */
function replaceAt(text: string, pattern: RegExp, template: string, starts: number[]): ReplaceResult {
  const at = new RegExp(pattern.source, `${pattern.flags.replace("g", "")}y`);
  const found = new RegExp(pattern.source, pattern.flags);
  let next = 0;
  /** @purity non-pure */
  found.exec = () => {
    if (next >= starts.length) return null;
    at.lastIndex = starts[next++];
    const match = at.exec(text);
    if (!match) throw new Error("a match is not there any more");
    return match;
  };
  return { text: text.replace(found, template), count: starts.length };
}

/**
 * Spec: INV-128 (2)(3).
 * Summary: The function shall replace in one walk that throws when the engine gave up.
 * Why: WebKit's own replace tells nobody that it gave up, so a text replaced only up to that place would go into the document with a count that looks complete.
 * @purity semi-pure-mutable
 */
function replaceWatched(text: string, pattern: RegExp, template: string): ReplaceResult {
  const watched = new RegExp(pattern.source, pattern.flags);
  const exec = checkedExec(text);
  let count = 0;
  /** @purity non-pure */
  watched.exec = () => {
    const match = exec(watched);
    if (match) count++;
    return match;
  };
  const replaced = text.replace(watched, template);
  return { text: replaced, count };
}

/**
 * Spec: INV-128 (3).
 * Summary: The function shall count the matches with none of them kept, as there can be millions.
 * Why: An empty match moves the place on by one, as String.prototype.replace does.
 * @purity pure
 */
function countMatches(text: string, pattern: RegExp): number {
  const walk = new RegExp(pattern.source, pattern.flags);
  let count = 0;
  for (let match = walk.exec(text); match !== null; match = walk.exec(text)) {
    count++;
    if (match[0] === "") walk.lastIndex++;
  }
  return count;
}

/**
 * Spec: INV-128 (2)(3).
 * Why: With no places there are 10,000 matches or more, and an own exec makes the replace of Chromium up to three times as slow in millions of them (measured 2026-12-21), so there one walk counts and the browser's replace runs as it is.
 * Why: Only WebKit gives up without an error, so only WebKit needs the slower walk that watches each match.
 * @purity semi-pure-mutable
 */
function replace({ text, source, flags, template, starts }: ReplaceTask): ReplaceResult {
  const pattern = new RegExp(source, flags);
  if (starts) return replaceAt(text, pattern, template, starts);
  if (isWebKit(navigator.userAgent)) return replaceWatched(text, pattern, template);
  return { text: text.replace(pattern, template), count: countMatches(text, pattern) };
}

/**
 * @purity semi-pure-mutable
 * @param hljs - null: the task needs none
 */
export function runTask(task: WorkerTask, hljs: HLJSApi | null): ColorResult | TextMatch[] | ReplaceResult {
  switch (task.kind) {
    case "color":
      return color(task, hljs);
    case "find":
      // Why: A match array of RegExp also holds the whole text as its input, which would be copied back with every match.
      return findMatches(task.text, new RegExp(task.source, task.flags), task.limit, checkedExec(task.text)).map((m) => ({ index: m.index, 0: m[0] }));
    case "replace":
      return replace(task);
  }
}
