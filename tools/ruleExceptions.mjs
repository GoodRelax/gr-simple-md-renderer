// Spec: 5.16.13, AT-ARC-10.
// Summary: The module shall read the exceptions from the rules of the parts, and tell which of them a release may not carry any more.
// Why: A test that knew the day would turn red with no change of the code, so only the release (tools/release.mjs) compares the end of an exception with a day.

/** Why: The spec is Japanese and this file stays ASCII; these are the words for "before the first official release". */
export const BEFORE_RELEASE = "\u6b63\u5f0f\u7248\u306e\u524d";

/**
 * @typedef {{rule: string, path: string, names: string[]}} Allowed
 * @typedef {Allowed & {finding: string, bundle: string, ruling: string, end: string}} RuleException  finding: the row of the ledger. bundle: the work that ends it. end: BEFORE_RELEASE or a day.
 */

const EXCEPTION = /^\| (AT-ARC-\d+) \| `([\w./]+)` \| ([^|\n]+) \| ([^|\n]+) \| ([^|\n]+) \| ([^|\n]+) \|$/gm;
const KEPT = /^\| (AT-ARC-\d+) \| `([\w./]+)` \| ([^|\n]+) \| ([^|\n]+) \|$/gm;

/** @purity pure */
const namesIn = (/** @type {string} */ cell) => [...cell.matchAll(/`([^`]+)`/g)].map(([, name]) => name);

/**
 * Summary: The function shall return the exceptions that end, in the order of the spec.
 * @param {string} spec
 * @returns {RuleException[]}
 * @purity pure
 */
export function ruleExceptions(spec) {
  return [...spec.replaceAll("\r\n", "\n").matchAll(EXCEPTION)].map(/** @purity pure */ ([, rule, path, names, ledger, ruling, end]) => {
    const [, finding = "", bundle = ""] = /^(RVF-\d+) \(([KN]\d+)\)$/.exec(ledger) ?? [];
    return { rule, path, names: namesIn(names), finding, bundle, ruling, end };
  });
}

/**
 * Summary: The function shall return what the rules allow for good, each with its reason.
 * @param {string} spec
 * @returns {(Allowed & {reason: string})[]}
 * @purity pure
 */
export function keptParts(spec) {
  return [...spec.replaceAll("\r\n", "\n").matchAll(KEPT)].map(([, rule, path, names, reason]) => ({ rule, path, names: namesIn(names), reason }));
}

/**
 * Summary: The function shall return the exceptions whose end has passed for a release of this day: those before the first official release, and those of an earlier day.
 * @param {RuleException[]} exceptions
 * @param {string} day  yyyy-mm-dd
 * @returns {RuleException[]}
 * @purity pure
 */
export function overdueExceptions(exceptions, day) {
  return exceptions.filter(({ end }) => end === BEFORE_RELEASE || end < day);
}
