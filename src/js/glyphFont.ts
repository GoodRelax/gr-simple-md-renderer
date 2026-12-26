// Spec: 5.28.6.
// Summary: The module shall read the outlines and the widths of a WOFF2 font (W3C WOFF File Format 2.0).
// Why: A formula drawn as shapes needs no font: a copied diagram shows it in every program, and a print or a picture never waits for one.

import { brotliDecode } from "./brotli.ts";
import { forEachIndex, indexRange } from "./ranges.ts";

/** Why: WOFF2 writes these numbers in place of the names of the tables (4.1 of the WOFF2 specification). */
const TABLES = Object.freeze({ cmap: 0, hhea: 2, hmtx: 3, glyf: 10, loca: 11 });
const NAMED_TABLE = 63; // Why: A table with this number writes its name behind it.
const DIRECTORY_START = 48;
const SEGMENT_MAP = 4; // Why: This is the form of a character table ("cmap" of OpenType, format 4) that all the fonts have.

/** Summary: The type shall be a point of an outline: x and y (up) in thousandths of an em, and whether the line goes through it. */
export type OutlinePoint = readonly [x: number, y: number, isOn: boolean];
/** Summary: The type shall be a letter of a font: how wide it is in thousandths of an em, and its closed lines. */
export type Glyph = { width: number; contours: readonly (readonly OutlinePoint[])[] };

type Contours = Glyph["contours"];

// Section: the characters

/** @purity pure */
function readCharacters(data: Uint8Array, table: number): Map<number, number> {
  const glyphs = new Map<number, number>();
  const head = new ByteReader(data, table + 2);
  forEachIndex(0, head.short(), /** @purity non-pure */ () => {
    head.skip(4);
    const part = table + head.long();
    if (new ByteReader(data, part).short() === SEGMENT_MAP) readSegments(data, part, glyphs);
  });
  return glyphs;
}

// Section: the outlines

/**
 * Summary: The function shall read the outline of each glyph out of the "glyf" table as WOFF2 changes it (5.1 of the WOFF2 specification): one list for each kind of data.
 * @throws {Error} a glyph is made of others, which no font of the file has
 * @purity pure
 */
function readOutlines(data: Uint8Array, table: number): Contours[] {
  const head = new ByteReader(data, table + 4);
  const glyphCount = head.short();
  head.skip(2);
  let next = table + 36;
  const [contourCounts, pointCounts, flags, steps] = indexRange(0, 7).map(/** @purity non-pure */ () => {
    const start = next;
    next += head.long();
    return new ByteReader(data, start);
  }) as [ByteReader, ByteReader, ByteReader, ByteReader];
  /** @purity non-pure */
  const readContours = (count: number): Contours => {
    const lengths = indexRange(0, count).map(() => pointCounts.count());
    let [x, y] = [0, 0];
    /** @purity non-pure */
    const readPoint = (): OutlinePoint => {
      const flag = flags.byte();
      const [dx, dy] = readStep(flag & 127, steps);
      x += dx;
      y += dy;
      return [x, y, flag < 128];
    };
    const contours = lengths.map((length) => indexRange(0, length).map(readPoint));
    if (count > 0) steps.count(); // Why: The program that fits the glyph to a coarse screen stands elsewhere, and only its length is here.
    return contours;
  };
  return indexRange(0, glyphCount).map(/** @purity non-pure */ () => {
    const count = contourCounts.signedShort();
    if (count < 0) throw new Error("a glyph made of others");
    return readContours(count);
  });
}

// Section: the file

/**
 * Summary: The function shall read a WOFF2 font whose em has 1000 units, as the fonts of KaTeX have.
 * @returns the glyph of each character, by its code point
 * @throws {Error} the font is written in a way that no font of the file uses
 * @purity pure
 */
export function readGlyphs(woff2: Uint8Array): Map<number, Glyph> {
  const { places, needed, hasWidthsAlone, dataStart, dataLength } = readDirectory(woff2);
  const data = brotliDecode(woff2.subarray(dataStart, dataStart + dataLength), needed);
  /** @purity pure */
  const placeOf = (table: number) => places.get(table) as number;
  const outlines = readOutlines(data, placeOf(TABLES.glyf));
  const widthCount = new ByteReader(data, placeOf(TABLES.hhea) + 34).short();
  /** @purity pure */
  const widthOf = (glyph: number) => {
    const index = Math.min(glyph, widthCount - 1);
    return new ByteReader(data, placeOf(TABLES.hmtx) + (hasWidthsAlone ? 1 + 2 * index : 4 * index)).short();
  };
  const characters = readCharacters(data, placeOf(TABLES.cmap));
  return new Map([...characters].map(([character, glyph]) => [character, { width: widthOf(glyph), contours: outlines[glyph] }]));
}

/** Summary: The type shall tell where each table starts in the decompressed data, how much of the data is needed, and in which form the widths are. */
type Directory = { places: Map<number, number>; needed: number; hasWidthsAlone: boolean; dataStart: number; dataLength: number };

/** @purity pure */
function readDirectory(woff2: Uint8Array): Directory {
  const tableCount = new ByteReader(woff2, 12).short();
  const dataLength = new ByteReader(woff2, 20).long();
  const reader = new CountingReader(woff2, DIRECTORY_START);
  const directory: Directory = { places: new Map(), needed: 0, hasWidthsAlone: false, dataStart: 0, dataLength };
  let size = 0;
  forEachIndex(0, tableCount, /** @purity non-pure */ () => {
    const flags = reader.byte();
    const table = flags & NAMED_TABLE;
    if (table === NAMED_TABLE) reader.skip(4);
    const length = reader.base128();
    const isOutline = table === TABLES.glyf || table === TABLES.loca;
    const isChanged = isOutline ? flags >> 6 === 0 : flags >> 6 > 0;
    directory.places.set(table, size);
    size += isChanged ? reader.base128() : length;
    if (table === TABLES.hmtx) Object.assign(directory, { needed: size, hasWidthsAlone: isChanged });
  });
  directory.dataStart = reader.position();
  return directory;
}

// Section: non-pure

/** Summary: The class shall read numbers one after the other. */
class ByteReader {
  declare _data: Uint8Array;
  declare _at: number;

  /** @purity non-pure */
  constructor(data: Uint8Array, at = 0) {
    this._data = data;
    this._at = at;
  }

  /** @purity non-pure */
  skip(count: number) {
    this._at += count;
  }

  /** @purity non-pure */
  byte(): number {
    const byte = this._data[this._at];
    this._at++;
    return byte;
  }

  /** @purity non-pure */
  short(): number {
    return this.byte() * 256 + this.byte();
  }

  /** @purity non-pure */
  signedShort(): number {
    return (this.short() << 16) >> 16;
  }

  /** @purity non-pure */
  long(): number {
    return this.short() * 65536 + this.short();
  }

  /**
   * Summary: The method shall read a number of bytes of 7 bits, the last of which is below 128 (UIntBase128, 4.1 of the WOFF2 specification).
   * @purity non-pure
   */
  base128(): number {
    const byte = this.byte();
    return byte < 128 ? byte : this._base128After(byte - 128);
  }

  /**
   * Summary: The method shall read a number that WOFF2 writes in one byte up to 252 and in two or three above (255UInt16, 4.1 of the WOFF2 specification).
   * @purity non-pure
   */
  count(): number {
    const byte = this.byte();
    if (byte < 253) return byte;
    if (byte === 253) return this.short();
    return (byte === 254 ? 506 : 253) + this.byte();
  }

  /** @purity non-pure */
  _base128After(value: number): number {
    const byte = this.byte();
    return byte < 128 ? value * 128 + byte : this._base128After(value * 128 + byte - 128);
  }
}

// Section: non-pure: the characters

/**
 * Summary: The function shall read the glyph of each character out of one part of the "cmap" table, in the form with segments.
 * @purity non-pure
 */
function readSegments(data: Uint8Array, table: number, glyphs: Map<number, number>) {
  const segmentCount = new ByteReader(data, table + 6).short() / 2;
  /** @purity pure */
  const column = (start: number) => {
    const reader = new ByteReader(data, start);
    return indexRange(0, segmentCount).map(() => reader.short());
  };
  const lasts = column(table + 14);
  const [firsts, deltas, offsets] = [1, 2, 3].map((index) => column(table + 16 + 2 * index * segmentCount)) as [number[], number[], number[]];
  for (const [segment, last] of lasts.entries()) {
    const [first, delta, offset] = [firsts[segment], deltas[segment], offsets[segment]];
    const place = table + 16 + 2 * (3 * segmentCount + segment) + offset;
    forEachIndex(first, Math.min(last + 1, 0xffff), /** @purity non-pure */ (character) => {
      const listed = offset === 0 ? character : new ByteReader(data, place + 2 * (character - first)).short();
      if (listed > 0) glyphs.set(character, (listed + delta) & 0xffff);
    });
  }
}

// Section: non-pure: the outlines

/** @purity pure */
const signedBy = (flag: number, size: number) => ((flag & 1) === 1 ? size : -size);

/**
 * Summary: The function shall read the step from one point to the next, whose code tells how many bytes it takes (5.2 of the WOFF2 specification).
 * @purity non-pure
 */
function readStep(code: number, bytes: ByteReader): [number, number] {
  if (code < 10) return [0, signedBy(code, ((code & 14) << 7) + bytes.byte())];
  if (code < 20) return [signedBy(code, (((code - 10) & 14) << 7) + bytes.byte()), 0];
  const upCode = code >> 1;
  if (code < 84) {
    const base = code - 20;
    const byte = bytes.byte();
    return [signedBy(code, 1 + (base & 48) + (byte >> 4)), signedBy(upCode, 1 + ((base & 12) << 2) + (byte & 15))];
  }
  if (code < 120) {
    const base = code - 84;
    const x = 1 + (Math.floor(base / 12) << 8) + bytes.byte();
    return [signedBy(code, x), signedBy(upCode, 1 + (((base % 12) >> 2) << 8) + bytes.byte())];
  }
  if (code < 124) {
    const [first, middle, last] = [bytes.byte(), bytes.byte(), bytes.byte()];
    return [signedBy(code, (first << 4) + (middle >> 4)), signedBy(upCode, ((middle & 15) << 8) + last)];
  }
  const x = bytes.short();
  return [signedBy(code, x), signedBy(upCode, bytes.short())];
}

// Section: non-pure: the file

/** Summary: The class shall also tell where it has come to. */
class CountingReader extends ByteReader {
  /** @purity semi-pure-mutable */
  position(): number {
    return this._at;
  }
}
