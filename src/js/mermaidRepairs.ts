// Spec: 5.28.2 (2), INV-135 (2).
// Summary: The module shall hold what the build puts into mermaid, so that a long name that many parts repeat takes no seconds (tools/mermaidRepairs.mjs names the places).

const LONGEST_ID = 1000;
const HEAD = 850;
const TAIL = 100;
const HALF_LEFT = /[\ud800-\udbff]$/; // Why: A character of two units must not be cut in two, because no picture may hold a half.
const HALF_RIGHT = /^[\udc00-\udfff]/;

// Summary: The object shall keep the last long id and its short one, because mermaid asks for the name of a class again for each of its members.
const last = { id: "", short: "" };

/**
 * Summary: The function shall return 53 bits that nearly always differ for two texts (the hash "cyrb53", in the public domain).
 * @purity pure
 */
function digestOf(text: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (const character of text) {
    const code = character.codePointAt(0) as number;
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/**
 * Summary: The function shall return an id of a part as it is, or for a long one its two ends with its length and a digest of all of it between them.
 * Why: The id of each part holds the names of all parts around it, so a name of 20,000 characters over 2,000 parts gives ids of 40 million characters. From 16,384 characters on, V8 (Chrome, Node) puts all texts of one length into the same place of a table, so the time grows with the square of their number.
 * Why: The same id always gives the same one again, so the second drawing of a text is as the first one, and a style finds the part that it names. The ids of the parts inside begin with this one, so they stay short too.
 * @purity pure
 */
export function shortId(id: string): string {
  if (id.length <= LONGEST_ID) return id;
  if (id !== last.id) {
    const parts = [id.slice(0, HEAD).replace(HALF_LEFT, ""), id.length.toString(36), digestOf(id), id.slice(-TAIL).replace(HALF_RIGHT, "")];
    Object.assign(last, { id, short: parts.join("~") });
  }
  return last.short;
}

/** Summary: The type shall be what mermaid lays out for one row of a field of a packet diagram. */
type FittedLabel = { text: { lines: readonly (readonly { kind?: string }[])[] } };

const keptLabels = new WeakMap<object, Map<number, FittedLabel>>();

/**
 * Summary: The function shall lay out the label of a field of a packet diagram once for each width, and not again in each row.
 * Why: A label with a formula is laid out in each row, because the formulas of a drawing are counted there (DiagramMath).
 * @param source - the label of one field of one drawing
 * @purity non-pure
 */
export function keptLabel<S extends object, L extends FittedLabel>(fit: (source: S, width: number) => L, source: S, width: number): L {
  const known = keptLabels.get(source) ?? new Map<number, FittedLabel>();
  keptLabels.set(source, known);
  const before = known.get(width);
  if (before) return before as L;
  const label = fit(source, width);
  const hasBox = label.text.lines.some((line) => line.some(({ kind }) => kind === "box"));
  if (!hasBox) known.set(width, label);
  return label;
}
