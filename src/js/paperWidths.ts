// Spec: FS-14.
// Summary: The module shall write the widest column that fits the paper as a CSS length.

/**
 * Summary: The function shall return, as a CSS length, the widest that a column may be for all columns to fit into the room: each narrower column gets its own width, and the others share the rest.
 * Why: The width of the paper is known only when the browser lays it out. With the k narrowest columns whole, the others get (room - their widths) / (their number), and the right k gives the largest of these.
 * @param widths - the width that each column needs for its longest word
 * @purity pure
 */
export function widestColumn(widths: number[], room: string): string {
  const sorted = [...widths].sort((a, b) => a - b);
  let whole = 0;
  /** @purity non-pure */
  const shares = sorted.map((width, k) => {
    const share = `(${room} - ${whole}px) / ${sorted.length - k}`;
    whole += width;
    return share;
  });
  return `max(${shares.join(", ")})`;
}
