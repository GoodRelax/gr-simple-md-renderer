// Spec: INV-127, INV-128, 5.23.
// Why: The worker script (workerScript.ts) and the tests share the work itself, so it sits here apart from the worker's messages.

import { findMatches, replaceAll } from "./textSearch.ts";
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
 * @purity semi-pure-mutable
 */
function checkedExec(text: string): (re: RegExp) => RegExpExecArray | null {
  const givesUp = isWebKit(navigator.userAgent);
  /** @purity semi-pure-mutable */
  return (re) => {
    const startedAt = performance.now();
    const match = RegExp.prototype.exec.call(re, text);
    if (match === null && givesUp && performance.now() - startedAt > GIVEN_UP_MS) throw new Error("the engine gave up");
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
 * @purity semi-pure-mutable
 */
function execAt(text: string, pattern: RegExp, starts: number[]): () => RegExpExecArray | null {
  const at = new RegExp(pattern.source, `${pattern.flags.replace("g", "")}y`);
  let next = 0;
  /** @purity non-pure */
  return () => {
    if (next >= starts.length) return null;
    at.lastIndex = starts[next++];
    const match = at.exec(text);
    if (!match) throw new Error("a match is not there any more");
    return match;
  };
}

/** @purity semi-pure-mutable */
function replace({ text, source, flags, template, starts }: ReplaceTask): ReplaceResult {
  const pattern = new RegExp(source, flags);
  return replaceAll(text, pattern, template, true, starts ? execAt(text, pattern, starts) : checkedExec(text));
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
