import { draftPieceEnd } from "./codeLineGeometry.ts";
import { canHoldHiddenChars, findHiddenRuns } from "./hiddenChars.ts";
import { firstInOrder, forEachCodePoint } from "./ranges.ts";
import { escapeHtml } from "./textTransforms.ts";
import { codePointWidth } from "./textWidth.ts";

const WIDTH_SAMPLE_LIMIT = 64;
const WIDTH_SAMPLE_MARK_LIMIT = 1_024;
const TAB_COLUMNS = draftPieceEnd("\t", 0, 1);
const ESTIMATED_SAMPLE_LIMIT = WIDTH_SAMPLE_LIMIT - (TAB_COLUMNS + 1);
const HAS_NON_ASCII_GLYPHS = /[^\t\x20-\x7e]/;

type HiddenRun = ReturnType<typeof findHiddenRuns>[number];
type WidthSample = { columns: number; text: string; hiddenRunCount: number };

/** @purity pure */
function estimatedColumns(line: string, hiddenRuns: readonly HiddenRun[]): number {
  let columns = 0;
  const runs = hiddenRuns.values();
  let nextRun = runs.next();
  /** @purity non-pure */
  forEachCodePoint(line, (point, index) => {
    if (!nextRun.done && nextRun.value.start === index) {
      // Why: The badge uses smaller glyphs, and its brackets and box also take space.
      columns += (nextRun.value.label.length + 2) * 0.75 + 1;
      nextRun = runs.next();
    }
    columns = point === 9 ? draftPieceEnd("\t", columns, 1) : columns + codePointWidth(point);
  });
  return columns;
}

/**
 * Spec: INV-152 (6).
 * Why: Skipped blocks contribute no intrinsic width. For ASCII, the gutter
 * shifts the first tab stop alike within each tab phase, so the widest row
 * of each phase and the widest untabbed row suffice. Syntax colors do not
 * change glyph styles, so the probe can leave out the token spans.
 * @purity pure
 */
export function codeWidthSamples(text: string): string[] {
  const asciiByTabPhase = new Map<number, WidthSample>();
  const estimates: WidthSample[] = [];

  for (const [index, line] of text.split("\n").entries()) {
    if (!HAS_NON_ASCII_GLYPHS.test(line)) {
      const firstTab = line.indexOf("\t");
      const phase = firstTab < 0 ? -1 : firstTab % TAB_COLUMNS;
      const columns = firstTab < 0 ? line.length : draftPieceEnd(line, 0, 1);
      const widest = asciiByTabPhase.get(phase);
      if (!widest || columns > widest.columns) asciiByTabPhase.set(phase, { columns, text: line, hiddenRunCount: 0 });
      continue;
    }

    const sampleText = index === 0 ? line.replace(/^\ufeff/, "") : line;
    const hiddenRuns = canHoldHiddenChars(sampleText) ? findHiddenRuns(sampleText, { textStart: false }) : [];
    const columns = estimatedColumns(sampleText, hiddenRuns);
    const at = firstInOrder(0, estimates.length, (position) => estimates[position].columns < columns);
    if (at >= ESTIMATED_SAMPLE_LIMIT || estimates.some((sample) => sample.text === sampleText)) continue;
    estimates.splice(at, 0, { columns, text: sampleText, hiddenRunCount: hiddenRuns.length });
    if (estimates.length > ESTIMATED_SAMPLE_LIMIT) estimates.pop();
  }

  const seen = new Set<string>();
  const rows: string[] = [];
  let marksLeft = WIDTH_SAMPLE_MARK_LIMIT;
  for (const sample of [...asciiByTabPhase.values(), ...estimates]) {
    if (seen.has(sample.text)) continue;
    seen.add(sample.text);
    if (sample.hiddenRunCount > marksLeft) {
      rows.push(`<span style="display:inline-block;width:${sample.columns}ch"></span>`);
    } else {
      rows.push(escapeHtml(sample.text));
      marksLeft -= sample.hiddenRunCount;
    }
  }
  return rows;
}
