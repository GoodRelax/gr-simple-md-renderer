import { firstIndexIn, occurrences, walkWhile } from "./ranges.ts";
import { trailingRunLength } from "./textTransforms.ts";
import type { DocumentToken } from "./documentTokens.ts";
import type { SearchPart } from "./textSearch.ts";

const PNG_HEADER = Object.freeze([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
export const PNG_SIZE_HEADER_BYTES = 24;

/** Spec: INV-151 (2). @purity pure */
export function pngHeaderStatus(header: Uint8Array, maxPixels: number): "valid" | "invalid" | "tooLarge" {
  const hasPngHeader = header.length >= PNG_SIZE_HEADER_BYTES && PNG_HEADER.every((byte, index) => header[index] === byte);
  if (!hasPngHeader) return "invalid";
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (width === 0 || height === 0) return "invalid";
  return width <= Math.floor(maxPixels / height) ? "valid" : "tooLarge";
}

/** Spec: INV-151 (3). @purity pure */
export function pictureLabel(body: string, draft: string, definedLabels: readonly string[]): string {
  const used = new Set(definedLabels.map((label) => label.toLowerCase()));
  for (const source of [body, draft]) {
    for (const match of source.matchAll(/\[(image-[0-9]+)\]/gi)) used.add(match[1].toLowerCase());
  }
  const number = firstIndexIn(1, used.size + 2, (index) => !used.has(`image-${index}`));
  return `image-${number}`;
}

export type PictureRange = Readonly<{ start: number; end: number }>;

const PNG_DESTINATION_PREFIX = "data:image/png;base64,";

/** Spec: INV-151. @purity pure */
function isPictureDefinition(token: DocumentToken): boolean {
  return token.type === "def" && token.href?.slice(0, PNG_DESTINATION_PREFIX.length).toLowerCase() === PNG_DESTINATION_PREFIX;
}

/** @purity pure */
function containerTokens(token: DocumentToken): readonly DocumentToken[] | null {
  if (token.type === "list") return token.items ?? null;
  if (token.type === "list_item" || token.type === "blockquote") return token.tokens ?? null;
  return null;
}

/** @purity pure */
function hasPictureDefinition(token: DocumentToken): boolean {
  return isPictureDefinition(token) || (containerTokens(token)?.some(hasPictureDefinition) ?? false);
}

/**
 * Why: Marked removes quote marks and list indentation from the inner raw, while its line breaks still refer to the original lines.
 * @purity pure
 */
function nestedTokenEnd(source: string, start: number, end: number, raw: string): number {
  if (source.startsWith(raw, start)) return Math.min(end, start + raw.length);
  let after = start;
  for (const _ of occurrences(raw, "\n")) {
    const newline = source.indexOf("\n", after);
    if (newline < 0 || newline >= end) return end;
    after = newline + 1;
  }
  if (raw.endsWith("\n")) return after;
  const newline = source.indexOf("\n", after);
  return newline < 0 ? end : Math.min(end, newline);
}

const NESTED_LINE_PREFIX = /^(?:[ \t>]|(?:[-+*]|\d{1,9}[.)])(?=[ \t]))*/;

/** Spec: INV-151. @purity pure */
function nestedDefinitionRange(source: string, start: number, end: number, raw: string): PictureRange {
  const definition = /^[ \t]*(\[(?:\\.|[^\[\]\\])+\]:)\s*<?\S{1,40}/.exec(raw);
  if (!definition) return { start, end };
  const [prefix, label] = definition;
  const lines = prefix.split("\n").map((line) => line.trimStart());
  const [firstLabelLine] = label.split("\n", 1);
  const nextLine = (at: number) => Math.min(end, firstIndexIn(at, end, (index) => source[index] === "\n") + 1);
  let labelStart: number | null = null;
  /** @purity non-pure */
  const found = walkWhile(start, end, (at) => {
    const next = nextLine(at);
    if (!source.slice(at, next).replace(NESTED_LINE_PREFIX, "").startsWith(firstLabelLine)) return next;
    labelStart ??= at;
    let lineStart = at;
    /** @purity non-pure */
    const isDefinition = lines.every((line, index) => {
      const lineEnd = nextLine(lineStart);
      const content = source.slice(lineStart, lineEnd).replace(NESTED_LINE_PREFIX, "");
      lineStart = lineEnd;
      return index === lines.length - 1 ? content.startsWith(line) : content === line + "\n";
    });
    return isDefinition ? at : next;
  });
  return found < end ? { start: found, end: nestedTokenEnd(source, found, end, raw) } : { start: labelStart ?? start, end };
}

/** Spec: INV-151. @purity pure */
function nestedPictureRanges(token: DocumentToken, source: string, start: number, end: number): PictureRange[] {
  const ranges: PictureRange[] = [];
  let at = start;
  for (const child of containerTokens(token) ?? []) {
    if (at >= end) break;
    const pictureRange = isPictureDefinition(child) ? nestedDefinitionRange(source, at, end, child.raw) : null;
    const next = pictureRange?.end ?? nestedTokenEnd(source, at, end, child.raw);
    if (pictureRange) ranges.push(pictureRange);
    else if (containerTokens(child)) {
      for (const range of nestedPictureRanges(child, source, at, next)) ranges.push(range);
    }
    at = next;
  }
  return ranges;
}

/** Spec: INV-151. @purity pure */
export function pictureDefinitionRanges(tokens: readonly DocumentToken[]): readonly PictureRange[] {
  if (!tokens.some(hasPictureDefinition)) return [];
  const ranges: PictureRange[] = [];
  let end = 0;
  let previousContent: DocumentToken | null = null;
  let previousContentEnd = 0;
  let tailStart: number | null = null;
  for (const token of tokens) {
    const start = end;
    end += token.raw.length;
    if (isPictureDefinition(token)) {
      ranges.push({ start, end });
      tailStart ??= previousContentEnd - trailingRunLength(previousContent?.raw ?? "", "\n");
    } else if (token.type !== "space") {
      tailStart = null;
      previousContent = token;
      previousContentEnd = end;
      const nested = containerTokens(token)?.some(hasPictureDefinition) ? nestedPictureRanges(token, token.raw, 0, token.raw.length) : [];
      for (const range of nested) ranges.push({ start: start + range.start, end: start + range.end });
    }
  }
  if (tailStart === null) return ranges;
  const start = tailStart;
  const first = ranges.findIndex((range) => range.end > start);
  ranges.splice(first, ranges.length, { start: Math.min(start, ranges[first].start), end });
  return ranges;
}

/** Spec: INV-80, INV-151. @purity pure */
export function pictureTailStart(ranges: readonly PictureRange[], bodyLength: number): number {
  const last = ranges.at(-1);
  return last && last.end === bodyLength ? last.start : bodyLength;
}

/** Spec: INV-80, INV-151. @purity pure */
export function textOutsidePictures(text: string, ranges: readonly PictureRange[], offset = 0): SearchPart[] {
  const parts: SearchPart[] = [];
  let start = 0;
  for (const range of ranges) {
    if (range.end <= offset) continue;
    const end = Math.min(text.length, range.start - offset);
    if (start < end) parts.push({ start, text: text.slice(start, end) });
    start = range.end - offset;
    if (start >= text.length) break;
  }
  if (start < text.length) parts.push({ start, text: text.slice(start) });
  return parts;
}

/** Spec: INV-151. @purity pure */
export function protectedSearchRanges(ranges: readonly PictureRange[] | null, text: string): readonly PictureRange[] | null {
  if (!ranges?.length) return null;
  return text === "" || ranges[0].start < text.length ? ranges : null;
}
