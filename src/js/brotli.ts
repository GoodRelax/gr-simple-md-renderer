// Spec: 5.28.6.
// Summary: The module shall decompress Brotli (RFC 7932) as the WOFF2 fonts of KaTeX hold it.
// Why: A browser reads WOFF2 but gives a page no outlines, and DecompressionStream("brotli") is missing in Chromium 151 and WebKit 26.5 and answers only later, while a diagram is drawn at once.
// Why: It reads only the fonts of the file itself, so what they do not use (nearly all of Brotli's word list, three of its four context modes) is left out and refused; AT-DGM-01 reads all the fonts.

import { forEachIndex, indexRange } from "./ranges.ts";

// Why: The tables are those of RFC 7932; each comment names the section, so that a reader can compare them.

// Why: Section 3.5 says how the lengths of a prefix code are written, and the code for them.
const CODE_LENGTH_ORDER = [1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const CODE_LENGTH_BITS = [2, 2, 2, 3, 2, 2, 2, 4];
const CODE_LENGTH_VALUES = [0, 4, 3, 2, 0, 4, 3, 1, 0, 4, 3, 2, 0, 4, 3, 5];
// Why: Section 3.4 gives the lengths of a code of one to four symbols.
const SIMPLE_LENGTHS = [[0], [1, 1], [1, 2, 2], [2, 2, 2, 2], [1, 2, 3, 3]];
// Why: These are of section 3.5 too.
const REPEAT_LAST = 16; // Why: The symbols 16 and 17 repeat the last length and zero.

// Why: Section 5 says how many literals to insert and how many bytes to copy.
const INSERT_EXTRA = [0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 12, 14, 24];
const COPY_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 24];
const INSERT_CELLS = [0, 0, 0, 0, 8, 8, 0, 16, 8, 16, 16];
const COPY_CELLS = [0, 8, 0, 8, 0, 8, 16, 0, 16, 8, 16];
// Why: Section 6 says how long a block is.
const COUNT_EXTRA = [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 24];
// Why: Section 4 says how far back to copy from.
const LAST_DISTANCES = [4, 11, 15, 16];
const NEAR_STEPS = [-1, 1, -2, 2, -3, 3];
const FAR_CODES = 16; // Why: The codes below it name one of the last distances.
// Why: This is of section 5 too.
const NO_DISTANCE_CELLS = 128; // Why: The commands below it take the last distance and write no code for it.

/** Summary: The map shall hold the words of Brotli's list (section 8 and appendix A) that the fonts use before the end of their widths, by length and number. */
const WORDS = new Map([
  ["8:1016", [1, 0, 0, 0, 2, 0, 0, 0]],
  ["8:1022", [0, 0, 0, 1, 0, 2, 0, 3]],
  ["8:1023", [0, 4, 0, 5, 0, 6, 0, 7]],
  ["8:13311", [0, 4, 0, 5, 0, 6, 0]],
]);

// Why: Section 7.1 says how the two bytes before choose the code of a literal.
const SIGNED_MODE = 3; // Why: This is the one context mode of the four that the fonts use: the size of the two bytes before, read as signed numbers.
const CLASS_STARTS = [1, 16, 64, 128, 192, 240, 255];
const SIZE_CLASSES = indexRange(0, 256).map((byte) => CLASS_STARTS.filter((start) => byte >= start).length);

/**
 * Summary: The function shall return the first value of each code, whose values take 2 ** extra numbers each.
 * @purity pure
 */
function firstValues(first: number, extra: number[]): number[] {
  let next = first;
  return extra.map(/** @purity non-pure */ (bits) => {
    const value = next;
    next += 2 ** bits;
    return value;
  });
}

/** Summary: The type shall be a table of numbers that a code and some bits after it name. */
type NumberTable = { first: number[]; extra: number[] };
const INSERT_LENGTHS: NumberTable = { first: firstValues(0, INSERT_EXTRA), extra: INSERT_EXTRA };
const COPY_LENGTHS: NumberTable = { first: firstValues(2, COPY_EXTRA), extra: COPY_EXTRA };
const BLOCK_LENGTHS: NumberTable = { first: firstValues(1, COUNT_EXTRA), extra: COUNT_EXTRA };

/** Summary: The type shall be a prefix code as a tree: the two branches of each node, where a number below 0 is a symbol (~symbol); a code of one symbol takes no bits. */
type PrefixCode = { only: number | null; branches: number[] };

/** Summary: The type shall hold the running blocks of one of the three kinds of symbols: which type runs, which ran before, and how many symbols are left. */
type Blocks = { typeCount: number; type: number; before: number; left: number; codes: { type: PrefixCode; length: PrefixCode } | null };

/** Summary: The type shall be what stands before the commands of one part of the stream. */
type PartHeader = { literals: Blocks; commands: Blocks; distances: Blocks; postfix: number; direct: number; literalMap: number[]; distanceMap: number[]; literalCodes: PrefixCode[]; commandCodes: PrefixCode[]; distanceCodes: PrefixCode[] };

/**
 * Summary: The function shall make the canonical prefix code of these lengths, by symbol, where 0 is a symbol without a code.
 * @purity pure
 */
function prefixCodeOf(lengths: number[]): PrefixCode {
  const coded = lengths.map((length, symbol) => ({ symbol, length })).filter(({ length }) => length > 0);
  coded.sort((a, b) => a.length - b.length);
  if (coded.length < 2) return { only: coded[0]?.symbol ?? 0, branches: [] };
  const branches = [0, 0];
  let code = 0;
  let lastLength = 0;
  for (const { symbol, length } of coded) {
    code <<= length - lastLength;
    lastLength = length;
    let node = 0;
    for (const depth of indexRange(1, length)) {
      const branch = 2 * node + ((code >> (length - depth)) & 1);
      if (branches[branch] === 0) branches[branch] = branches.push(0, 0) / 2 - 1;
      node = branches[branch];
    }
    branches[2 * node + (code & 1)] = ~symbol;
    code++;
  }
  return { only: null, branches };
}

/**
 * Summary: The class shall read numbers and prefix codes out of the bits of a stream.
 * Why: Behind the end of a cut stream there would be zeros without end, so a read past it throws.
 */
class BitReader {
  declare _data: Uint8Array;
  declare _bit: number;

  /** @purity non-pure */
  constructor(data: Uint8Array) {
    this._data = data;
    this._bit = 0;
  }

  /** @purity non-pure */
  _nextBit(): number {
    const bit = (this._data[this._bit >> 3] >> (this._bit & 7)) & 1;
    this.skip(1);
    return bit;
  }

  /**
   * @param count - 24 at most
   * @purity non-pure
   */
  peek(count: number): number {
    const at = this._bit >> 3;
    const four = this._data[at] | (this._data[at + 1] << 8) | (this._data[at + 2] << 16) | (this._data[at + 3] << 24);
    return (four >>> (this._bit & 7)) & (2 ** count - 1);
  }

  /**
   * @throws {Error} the stream ends before
   * @purity non-pure
   */
  skip(count: number) {
    this._bit += count;
    if (this._bit > 8 * this._data.length) throw new Error("the stream is cut off");
  }

  /** @purity non-pure */
  number(count: number): number {
    const value = this.peek(count);
    this.skip(count);
    return value;
  }

  /** @purity non-pure */
  symbol({ only, branches }: PrefixCode): number {
    return only ?? this._symbolUnder(branches, 0);
  }

  /**
   * Summary: The method shall follow the bits down from a branch to the symbol at its end, which stands there as a negative number.
   * @purity non-pure
   */
  _symbolUnder(branches: ArrayLike<number>, branch: number): number {
    const next = branches[2 * branch + this._nextBit()];
    return next > 0 ? this._symbolUnder(branches, next) : ~next;
  }

  /** @purity non-pure */
  numberOf({ first, extra }: NumberTable, code: number): number {
    return first[code] + this.number(extra[code]);
  }

  /** @purity non-pure */
  count(): number {
    if (this.number(1) === 0) return 1;
    const bits = this.number(3);
    return 2 ** bits + 1 + this.number(bits);
  }

  /**
   * @param symbolCount - how many symbols the code can have
   * @purity non-pure
   */
  prefixCode(symbolCount: number): PrefixCode {
    const skipped = this.number(2);
    return skipped === 1 ? this._simpleCode(symbolCount) : prefixCodeOf(this._codeLengths(symbolCount, skipped));
  }

  /** @purity non-pure */
  _simpleCode(symbolCount: number): PrefixCode {
    const count = this.number(2) + 1;
    const bits = 32 - Math.clz32(symbolCount - 1);
    const symbols = indexRange(0, count).map(() => this.number(bits));
    if (count === 1) return { only: symbols[0], branches: [] };
    const given = SIMPLE_LENGTHS[count === 4 ? 3 + this.number(1) : count - 1];
    const lengths = new Array<number>(symbolCount).fill(0);
    for (const [index, symbol] of symbols.entries()) lengths[symbol] = given[index];
    return prefixCodeOf(lengths);
  }

  /**
   * Summary: The method shall read the code in which the lengths of another code are written.
   * @purity non-pure
   */
  _lengthCode(skipped: number): PrefixCode {
    const lengths = new Array<number>(18).fill(0);
    let room = 32;
    for (const symbol of CODE_LENGTH_ORDER.slice(skipped)) {
      if (room <= 0) break;
      const next = this.peek(4);
      this.skip(CODE_LENGTH_BITS[next & 7]);
      lengths[symbol] = CODE_LENGTH_VALUES[next];
      if (lengths[symbol] > 0) room -= 32 >> lengths[symbol];
    }
    return prefixCodeOf(lengths);
  }

  /** @purity non-pure */
  _codeLengths(symbolCount: number, skipped: number): number[] {
    const code = this._lengthCode(skipped);
    const lengths: number[] = [];
    let last = 8;
    let repeated = { symbol: -1, count: 0 };
    let room = 32768;
    /** @purity semi-pure-mutable */
    const isComplete = () => lengths.length >= symbolCount || room <= 0;
    while (!isComplete()) {
      const symbol = this.symbol(code);
      if (symbol < REPEAT_LAST) {
        lengths.push(symbol);
        repeated = { symbol: -1, count: 0 };
        if (symbol > 0) {
          last = symbol;
          room -= 32768 >> symbol;
        }
        continue;
      }
      // Why: The same repeat again goes on counting where the one before ended.
      const bits = symbol - 14;
      const before = repeated.symbol === symbol ? repeated.count : 0;
      const count = (before > 0 ? (before - 2) << bits : 0) + this.number(bits) + 3;
      const length = symbol === REPEAT_LAST ? last : 0;
      lengths.push(...new Array<number>(count - before).fill(length));
      if (length > 0) room -= (count - before) * (32768 >> length);
      repeated = { symbol, count };
    }
    return lengths;
  }

  /**
   * Summary: The method shall read which of the codes stands for each context.
   * @purity non-pure
   */
  contextMap(size: number, codeCount: number): number[] {
    if (codeCount < 2) return new Array<number>(size).fill(0);
    const longestRun = this.number(1) === 1 ? this.number(4) + 1 : 0;
    const code = this.prefixCode(codeCount + longestRun);
    const map: number[] = [];
    while (map.length < size) {
      const symbol = this.symbol(code);
      if (symbol > longestRun) map.push(symbol - longestRun);
      else map.push(...new Array<number>(2 ** symbol + this.number(symbol)).fill(0));
    }
    if (this.number(1) === 0) return map;
    const recent = indexRange(0, 256);
    return map.map(/** @purity non-pure */ (place) => {
      const [value] = recent.splice(place, 1);
      recent.unshift(value);
      return value;
    });
  }

  /** @purity non-pure */
  blocks(): Blocks {
    const typeCount = this.count();
    if (typeCount < 2) return { typeCount, type: 0, before: 1, left: Infinity, codes: null };
    const codes = { type: this.prefixCode(typeCount + 2), length: this.prefixCode(26) };
    return { typeCount, type: 0, before: 1, left: this.numberOf(BLOCK_LENGTHS, this.symbol(codes.length)), codes };
  }

  /**
   * Summary: The method shall count one symbol of the running block, and start the next block when it is used up.
   * @purity non-pure
   */
  countSymbol(blocks: Blocks) {
    if (blocks.left === 0 && blocks.codes) {
      const symbol = this.symbol(blocks.codes.type);
      const next = [blocks.before, (blocks.type + 1) % blocks.typeCount][symbol] ?? symbol - 2;
      blocks.before = blocks.type;
      blocks.type = next;
      blocks.left = this.numberOf(BLOCK_LENGTHS, this.symbol(blocks.codes.length));
    }
    blocks.left--;
  }
}

/** Summary: The class shall write the decompressed bytes of one stream, up to the wanted size. */
class Decompression {
  declare out: Uint8Array;
  declare _reader: BitReader;
  declare _size: number;
  declare _distances: number[];

  /** @purity non-pure */
  constructor(data: Uint8Array, wanted: number) {
    this.out = new Uint8Array(wanted);
    this._reader = new BitReader(data);
    this._size = 0;
    this._distances = [...LAST_DISTANCES]; // Summary: The list shall hold the last four distances, the last one first.
  }

  /**
   * @throws {Error} the stream uses a part of Brotli that no font of the file uses
   * @purity non-pure
   */
  run() {
    const reader = this._reader;
    // Why: The size of the window only tells which distances name words, and the words stand behind what was written.
    if (reader.number(1) === 1 && reader.number(3) === 0) reader.skip(3);
    let isLast = false;
    while (!isLast && this._size < this.out.length) {
      isLast = reader.number(1) === 1;
      const nibbles = isLast && reader.number(1) === 1 ? 3 : reader.number(2);
      const isStored = !isLast && nibbles < 3;
      if (nibbles === 3) throw new Error("a part without data in Brotli");
      const end = this._size + this._partLength(nibbles);
      if (isStored && reader.number(1) === 1) throw new Error("a stored part in Brotli");
      this._writePart(this._header(), Math.min(end, this.out.length));
    }
  }

  /** @purity non-pure */
  _partLength(nibbles: number): number {
    return this._reader.number(16) + this._reader.number(4 * nibbles) * 65536 + 1;
  }

  /** @purity non-pure */
  _header(): PartHeader {
    const reader = this._reader;
    const [literals, commands, distances] = [reader.blocks(), reader.blocks(), reader.blocks()];
    const postfix = reader.number(2);
    const direct = reader.number(4) << postfix;
    const modes = indexRange(0, literals.typeCount).map(() => reader.number(2));
    if (modes.some((mode) => mode !== SIGNED_MODE)) throw new Error("another context mode in Brotli");
    const literalCount = reader.count();
    const literalMap = reader.contextMap(64 * literals.typeCount, literalCount);
    const distanceCount = reader.count();
    const distanceMap = reader.contextMap(4 * distances.typeCount, distanceCount);
    /** @purity non-pure */
    const codes = (count: number, symbolCount: number) => indexRange(0, count).map(() => reader.prefixCode(symbolCount));
    return {
      literals,
      commands,
      distances,
      postfix,
      direct,
      literalMap,
      distanceMap,
      literalCodes: codes(literalCount, 256),
      commandCodes: codes(commands.typeCount, 704),
      distanceCodes: codes(distanceCount, FAR_CODES + direct + (48 << postfix)),
    };
  }

  /** @purity non-pure */
  _writePart(header: PartHeader, end: number) {
    const reader = this._reader;
    while (this._size < end) {
      reader.countSymbol(header.commands);
      const command = reader.symbol(header.commandCodes[header.commands.type]);
      const cell = command >> 6;
      const literalCount = reader.numberOf(INSERT_LENGTHS, INSERT_CELLS[cell] + ((command >> 3) & 7));
      const copied = reader.numberOf(COPY_LENGTHS, COPY_CELLS[cell] + (command & 7));
      forEachIndex(0, literalCount, () => this._writeLiteral(header));
      if (this._size < end) this._copy(copied, command < NO_DISTANCE_CELLS ? 0 : this._distanceCode(header, copied), header);
    }
  }

  /** @purity semi-pure-mutable */
  _before(distance: number): number {
    return this.out[this._size - distance] ?? 0;
  }

  /**
   * Why: A byte behind the wanted size is dropped by the array itself.
   * @purity non-pure
   */
  _write(byte: number) {
    this.out[this._size] = byte;
    this._size++;
  }

  /** @purity non-pure */
  _writeLiteral({ literals, literalMap, literalCodes }: PartHeader) {
    this._reader.countSymbol(literals);
    const context = 8 * SIZE_CLASSES[this._before(1)] + SIZE_CLASSES[this._before(2)];
    this._write(this._reader.symbol(literalCodes[literalMap[64 * literals.type + context]]));
  }

  /** @purity non-pure */
  _distanceCode({ distances, distanceMap, distanceCodes }: PartHeader, copied: number): number {
    this._reader.countSymbol(distances);
    return this._reader.symbol(distanceCodes[distanceMap[4 * distances.type + Math.min(copied, 5) - 2]]);
  }

  /** @purity non-pure */
  _distanceOf(code: number, { postfix, direct }: PartHeader): number {
    if (code < 4) return this._distances[code];
    if (code < FAR_CODES) return this._distances[code < 10 ? 0 : 1] + NEAR_STEPS[(code - 4) % 6];
    const rest = code - FAR_CODES - direct;
    if (rest < 0) return code - 15;
    const bits = 1 + (rest >> (postfix + 1));
    const offset = (2 + ((rest >> postfix) & 1)) * 2 ** bits - 4;
    return (offset + this._reader.number(bits)) * 2 ** postfix + (rest & (2 ** postfix - 1)) + direct + 1;
  }

  /** @purity non-pure */
  _copy(count: number, code: number, header: PartHeader) {
    const distance = this._distanceOf(code, header);
    if (distance > this._size) {
      const word = WORDS.get(`${count}:${distance - this._size - 1}`);
      if (!word) throw new Error("another word of Brotli's list");
      for (const byte of word) this._write(byte);
      return;
    }
    if (code > 0) this._distances = [distance, ...this._distances.slice(0, 3)];
    forEachIndex(0, count, () => this._write(this._before(distance)));
  }
}

/**
 * @param size - how many bytes to decompress from the start
 * @throws {Error} the stream uses a part of Brotli that no font of the file uses
 * @purity pure
 */
export function brotliDecode(data: Uint8Array, size: number): Uint8Array {
  const decompression = new Decompression(data, size);
  decompression.run();
  return decompression.out;
}
