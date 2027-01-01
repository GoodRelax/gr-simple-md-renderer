// Spec: INV-128, 5.23.4.
// Why: The rules of a search and a replace are in textSearch.ts; this file holds only what a browser asks for that ends an expression by itself.

import { findInParts, replaceFound, replaceInParts } from "./textSearch.ts";
import type { FindTask, ReplaceResult, ReplaceTask, RunExpression, TextMatch } from "./textSearch.ts";

/**
 * Spec: INV-128 (2).
 * Summary: The function shall return the expression that also matches at the end of the text, which an engine that went through the text always finds.
 * Why: WebKit ends an expression that takes too long by itself and answers that there is no match, so the matches after that place would be missing from a count that looks complete.
 * Why: The work, not the time, decides when it gives up: 367 ms to 953 ms in 24 expressions, while a complete no match took up to 3,957 ms (measured 2026-12-21), so no time tells the two apart.
 * Why: Its first branch is the expression itself, so an engine that gave up on that gives up here too (0 missed in 272 measured cases).
 * @purity pure
 */
function withEndMatch(re: RegExp): RegExp {
  return new RegExp(`(?:${re.source})|(?![^])`, re.flags);
}

/** @purity pure */
function isWebKit(userAgent: string): boolean {
  return /AppleWebKit/.test(userAgent) && !/Chrom/.test(userAgent);
}

/**
 * Summary: The function shall return what runs an expression once and throws when the browser's engine gave up, or null for a browser whose engine never gives up in silence.
 * Why: Only WebKit gives up without an error, so only WebKit needs the slower walk that watches each match.
 * Why: Only an answer of no match can hide that WebKit gave up, so only then the expression runs once more from the same place with withEndMatch, which costs one more walk over the rest of the text.
 * Why: RegExp.prototype.exec, so the expression can have this as its own exec (replaceFound).
 * @purity semi-pure-mutable
 */
function chooseWatchedExec(text: string): RunExpression | null {
  if (!isWebKit(navigator.userAgent)) return null;
  /** @purity semi-pure-mutable */
  return (re) => {
    const from = re.lastIndex;
    const match = RegExp.prototype.exec.call(re, text);
    if (match !== null || from > text.length) return match; // Why: After an empty match at the end the place is past it, where nothing is left to walk and the check finds nothing either.
    const check = withEndMatch(re);
    check.lastIndex = from;
    if (RegExp.prototype.exec.call(check, text) === null) throw new Error("the engine gave up");
    return null;
  };
}

/** @purity semi-pure-mutable */
export function runFindTask({ text, source, flags, limit, parts }: FindTask): TextMatch[] {
  return findInParts(parts ?? [{ start: 0, text }], new RegExp(source, flags), limit, chooseWatchedExec);
}

/** @purity semi-pure-mutable */
export function runReplaceTask(task: ReplaceTask): ReplaceResult {
  if (!task.parts) return replaceFound(task, chooseWatchedExec(task.text));
  return replaceInParts(task.parts, task.starts, task.before ?? [], (text, starts, before) =>
    replaceFound({ ...task, text, starts, before }, chooseWatchedExec(text)));
}
