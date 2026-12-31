// Spec: SC-05.
// Summary: The module shall cut colored HTML into lines.

const LINE_CUT = /<span[^>]*>|<\/span>|\n/g;

/**
 * Spec: INV-86.
 * Summary: The function shall close at each line's end the spans still open and open again those open at its start, so one line can be shown or written alone.
 * @purity pure
 * @returns carried: the tags open at each line's start
 */
export function splitHighlightedLines(html: string): { lines: string[]; carried: string[] } {
  const lines = [];
  const carried = [];
  const open = [];
  let opened = "";
  let line = "";
  let last = 0;
  for (const cut of html.matchAll(LINE_CUT)) {
    line += html.slice(last, cut.index);
    last = cut.index + cut[0].length;
    if (cut[0] === "\n") {
      lines.push(line + "</span>".repeat(open.length));
      carried.push(opened);
      opened = open.join("");
      line = opened;
    } else {
      if (cut[0] === "</span>") open.pop();
      else open.push(cut[0]);
      line += cut[0];
    }
  }
  lines.push(line + html.slice(last) + "</span>".repeat(open.length));
  carried.push(opened);
  return { lines, carried };
}
