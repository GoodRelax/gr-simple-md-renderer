// Spec: INV-136.
// Summary: The module shall make a pattern take a run of characters at once.

/**
 * Summary: The function shall return the pattern in which each choice that repeats without a limit takes a whole run of the set instead of one character of it.
 * Why: The run ends only where no character of the set follows, so there is one way to split a text into runs, and a text that does not match costs no more than before.
 * @purity pure
 */
export function takeRuns(rule: RegExp, sets: readonly string[]): RegExp {
  let { source } = rule;
  for (const set of sets) {
    const literal = set.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
    const one = new RegExp(String.raw`(\(\?:|\|)${literal}(?=\)[*+]|\|)`, "g");
    source = source.replace(one, (_match, before: string) => `${before}${set}+(?!${set})`);
  }
  return new RegExp(source, rule.flags);
}
