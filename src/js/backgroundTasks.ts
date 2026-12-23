// Spec: INV-127, INV-128, 5.23.
// Why: The worker script (workerScript.ts) and the tests share the work itself, so it sits here apart from the worker's messages.

import { findMatches } from "./textSearch.ts";
import type { HLJSApi } from "highlight.js";
import type { TextMatch } from "./textSearch.ts";

export type ColorTask = { kind: "color"; text: string; language: string };
export type FindTask = { kind: "find"; text: string; source: string; flags: string; limit: number };
/**
 * Summary: The starts shall be the places of the matches to replace, or null for every match when the search did not count them all.
 * Summary: The before shall be the places of the matches to replace that come before the place to keep; starts does not list them again.
 */
export type ReplaceTask = { kind: "replace"; text: string; source: string; flags: string; template: string; starts: number[] | null; before?: number[] };
export type WorkerTask = ColorTask | FindTask | ReplaceTask;

/** Summary: The ms shall be the time highlight.js took, without the start of the worker. */
export type ColorResult = { html: string; ms: number };
/** Summary: The moved shall say how far the replacements in before moved the place to keep. */
export type ReplaceResult = { text: string; count: number; moved: number };
export type ResultOf<T extends WorkerTask> = T extends ColorTask ? ColorResult : T extends FindTask ? TextMatch[] : ReplaceResult;

/** Spec: 11-j. */
export type WorkerMessage = { kind: "started" } | { kind: "answered"; value: unknown } | { kind: "failed" };

/**
 * Spec: INV-128 (2).
 * Summary: The function shall return the expression that also matches at the end of the text, which an engine that went through the text always finds.
 * Why: WebKit ends an expression that takes too long by itself and answers that there is no match, so the matches after that place would be missing from a count that looks complete.
 * Why: The work, not the time, decides when it gives up: 367 ms to 953 ms in 24 expressions, while a complete no match took up to 3,957 ms (measured 2026-12-21), so no time tells the two apart.
 * Why: Its first branch is the expression itself, so an engine that gave up on that gives up here too (0 missed in 272 measured cases).
 * @purity pure
 */
function withEnd(re: RegExp): RegExp {
  return new RegExp(`(?:${re.source})|(?![^])`, re.flags);
}

/** @purity pure */
export function isWebKit(userAgent: string): boolean {
  return /AppleWebKit/.test(userAgent) && !/Chrom/.test(userAgent);
}

/**
 * Summary: The function shall return what runs an expression once and throws when the browser's engine gave up.
 * Why: Only an answer of no match can hide that WebKit gave up, so only then the expression runs once more from the same place with withEnd, which costs one more walk over the rest of the text.
 * Why: RegExp.prototype.exec, so the expression can have this as its own exec (replaceWatched).
 * @purity semi-pure-mutable
 */
function checkedExec(text: string): (re: RegExp) => RegExpExecArray | null {
  if (!isWebKit(navigator.userAgent)) return (re) => re.exec(text);
  /** @purity semi-pure-mutable */
  return (re) => {
    const from = re.lastIndex;
    const match = RegExp.prototype.exec.call(re, text);
    if (match !== null || from > text.length) return match; // Why: After an empty match at the end the place is past it, where nothing is left to walk and the check finds nothing either.
    const check = withEnd(re);
    check.lastIndex = from;
    if (RegExp.prototype.exec.call(check, text) === null) throw new Error("the engine gave up");
    return null;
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
function replaceAt(text: string, pattern: RegExp, template: string, starts: number[]): string {
  const at = new RegExp(pattern.source, `${pattern.flags.replace("g", "")}y`);
  const found = new RegExp(pattern.source, pattern.flags);
  const places = starts.values();
  /** @purity non-pure */
  found.exec = () => {
    const next = places.next();
    if (next.done) return null;
    at.lastIndex = next.value;
    const match = at.exec(text);
    if (!match) throw new Error("a match is not there any more");
    return match;
  };
  return text.replace(found, template);
}

/**
 * Spec: INV-128 (2)(3).
 * Summary: The function shall replace in one walk that throws when the engine gave up.
 * Why: WebKit's own replace tells nobody that it gave up, so a text replaced only up to that place would go into the document with a count that looks complete.
 * @purity semi-pure-mutable
 */
function replaceWatched(text: string, pattern: RegExp, template: string): Omit<ReplaceResult, "moved"> {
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
 * Why: The matches in before and the rest are replaced in two walks and put together, so the new offset of the place to keep is known and the expression still runs once at each match.
 * @purity semi-pure-mutable
 */
function replace({ text, source, flags, template, starts, before = [] }: ReplaceTask): ReplaceResult {
  const pattern = new RegExp(source, flags);
  const head = before.length > 0 ? replaceAt(text, pattern, template, before) : text;
  const moved = head.length - text.length;
  if (starts) {
    const at = starts[0] ?? text.length;
    return { text: head.slice(0, at + moved) + replaceAt(text, pattern, template, starts).slice(at), count: before.length + starts.length, moved };
  }
  if (isWebKit(navigator.userAgent)) return { ...replaceWatched(text, pattern, template), moved };
  return { text: text.replace(pattern, template), count: countMatches(text, pattern), moved };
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
