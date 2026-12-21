/**
 * The encodings a text file can be read and saved in. The browser decodes all of them
 * (`TextDecoder`) but encodes only UTF-8, so the others are written back through a table made
 * from what the decoder says about each byte or pair of bytes.
 */

/** The encodings that take a byte for a character. */
const SINGLE_BYTE = [
  ['windows-1252', 'Windows-1252'],
  ['windows-1250', 'Windows-1250'],
  ['windows-1251', 'Windows-1251'],
  ['windows-1253', 'Windows-1253'],
  ['windows-1254', 'Windows-1254'],
  ['windows-1255', 'Windows-1255'],
  ['windows-1256', 'Windows-1256'],
  ['windows-1257', 'Windows-1257'],
  ['windows-1258', 'Windows-1258'],
  ['windows-874', 'Windows-874'],
  ['iso-8859-2', 'ISO-8859-2'],
  ['iso-8859-4', 'ISO-8859-4'],
  ['iso-8859-5', 'ISO-8859-5'],
  ['iso-8859-7', 'ISO-8859-7'],
  ['iso-8859-15', 'ISO-8859-15'],
  ['koi8-r', 'KOI8-R'],
  ['koi8-u', 'KOI8-U'],
  ['ibm866', 'IBM866'],
  ['macintosh', 'Macintosh'],
] as const;

/**
 * The encodings in which a character takes more than one byte. Add an encoding here (or to the
 * list above) and the viewer offers it; nothing else needs to know about it. The browser's `gbk`
 * is GB18030, which also has four-byte characters.
 */
const MULTI_BYTE = [
  ['shift_jis', 'Shift_JIS'],
  ['euc-jp', 'EUC-JP'],
  ['gbk', 'GBK'],
  ['big5', 'Big5'],
  ['euc-kr', 'EUC-KR'],
] as const;

export type MultiByteEncodingName = (typeof MULTI_BYTE)[number][0];
export type LegacyEncodingName = (typeof SINGLE_BYTE)[number][0] | MultiByteEncodingName;
export type TextEncodingName = 'utf-8' | 'utf-16le' | 'utf-16be' | LegacyEncodingName;

/** What people look for an encoding under, when the name the browser knows it by is another. */
const HINTS: Partial<Record<LegacyEncodingName, string>> = {
  'windows-1252': 'Latin-1',
  gbk: 'GB18030',
};

/** Every encoding the viewer offers, with the name it shows and what it may also be known as. */
export const TEXT_ENCODINGS: readonly { name: TextEncodingName; label: string; hint?: string }[] = [
  { name: 'utf-8', label: 'UTF-8' },
  { name: 'utf-16le', label: 'UTF-16 LE' },
  { name: 'utf-16be', label: 'UTF-16 BE' },
  ...[...SINGLE_BYTE, ...MULTI_BYTE].map(([name, label]) => ({ name, label, hint: HINTS[name] })),
];

export function encodingLabel(name: TextEncodingName): string {
  return TEXT_ENCODINGS.find(encoding => encoding.name === name)?.label ?? name;
}

export function isLegacyEncoding(name: TextEncodingName): name is LegacyEncodingName {
  return !name.startsWith('utf-');
}

/** A file in such an encoding cannot be cut into pages anywhere: a cut can fall inside a character. */
export function isMultiByteEncoding(name: TextEncodingName): name is MultiByteEncodingName {
  return MULTI_BYTE.some(([multiByte]) => multiByte === name);
}

/** The character that has no byte in the encoding the file is saved in. */
export class UnencodableCharacterError extends Error {
  constructor(
    readonly character: string,
    readonly encoding: TextEncodingName
  ) {
    super(`"${character}" cannot be written in ${encodingLabel(encoding)}`);
  }
}

/**
 * The bytes of every character, found by asking the decoder. A character's bytes are packed into
 * one number, the first byte highest (no character starts with a 0 byte).
 */
interface ReverseTable {
  /** The characters of the basic plane that are one character in the encoding, by code unit; 0 when it has none. */
  bmp: Uint32Array;
  /** The others: characters outside the basic plane, and a few that are two (Big5 has letters with an accent). */
  other: Map<string, number>;
  /** The most bytes one character takes. */
  longest: number;
  /** The first code unit of a two-character entry. */
  pairStarts: Set<number>;
}

const tables = new Map<LegacyEncodingName, ReverseTable>();

/** Asks the decoder for the character of every byte, and of every pair or run of bytes that can make one. */
function reverseTable(encoding: LegacyEncodingName): ReverseTable {
  const cached = tables.get(encoding);
  if (cached) return cached;
  const decoder = new TextDecoder(encoding);
  const bmp = new Uint32Array(0x10000);
  const other = new Map<string, number>();
  const pairStarts = new Set<number>();
  const input = new Uint8Array(4);
  let longest = 1;
  /** Whether the first `length` bytes of `input` are a character. */
  const add = (length: number): boolean => {
    const text = decoder.decode(input.subarray(0, length));
    if (!text || text.includes('\uFFFD')) return false;
    let packed = 0;
    for (let i = 0; i < length; i++) packed = packed * 256 + input[i];
    // The first sequence that gives a character is the one that is written for it.
    if (text.length === 1) {
      if (!bmp[text.charCodeAt(0)]) bmp[text.charCodeAt(0)] = packed;
    } else if (!other.has(text)) {
      other.set(text, packed);
      if ((text.codePointAt(0) ?? 0) <= 0xffff) pairStarts.add(text.charCodeAt(0));
    } else {
      return true;
    }
    longest = Math.max(longest, length);
    return true;
  };

  const leads: number[] = [];
  for (let first = 0; first < 256; first++) {
    input[0] = first;
    if (!add(1) && first >= 0x80) leads.push(first);
  }
  if (isMultiByteEncoding(encoding)) {
    for (const lead of leads) {
      input[0] = lead;
      for (let trail = 0x40; trail < 0xff; trail++) {
        input[1] = trail;
        add(2);
      }
    }
    if (encoding === 'euc-jp') {
      // JIS X 0212 follows 0x8F.
      input[0] = 0x8f;
      for (let high = 0xa1; high < 0xff; high++) {
        for (let low = 0xa1; low < 0xff; low++) {
          input[1] = high;
          input[2] = low;
          add(3);
        }
      }
    }
    if (encoding === 'gbk') {
      // The four-byte characters of the basic plane all have a first byte from 0x81 to 0x84.
      for (let first = 0x81; first <= 0x84; first++) {
        input[0] = first;
        for (let second = 0x30; second <= 0x39; second++) {
          input[1] = second;
          for (let third = 0x81; third <= 0xfe; third++) {
            input[2] = third;
            for (let fourth = 0x30; fourth <= 0x39; fourth++) {
              input[3] = fourth;
              add(4);
            }
          }
        }
      }
    }
  }
  const table = { bmp, other, longest, pairStarts };
  tables.set(encoding, table);
  return table;
}

/** GB18030 writes the characters outside the basic plane as four bytes, counted on from 0x90308130. */
function gb18030Supplementary(point: number): number {
  let pointer = point - 0x10000 + 189000;
  const first = Math.floor(pointer / 12600) + 0x81;
  pointer %= 12600;
  const second = Math.floor(pointer / 1260) + 0x30;
  pointer %= 1260;
  const third = Math.floor(pointer / 10) + 0x81;
  return ((first * 256 + second) * 256 + third) * 256 + (pointer % 10) + 0x30;
}

/** The bytes of `text` in `encoding`; a character that the encoding lacks fails. */
export function encodeLegacy(text: string, encoding: LegacyEncodingName): Uint8Array {
  const { bmp, other, longest, pairStarts } = reverseTable(encoding);
  const out = new Uint8Array(text.length * longest);
  let length = 0;
  for (let index = 0; index < text.length;) {
    const code = text.charCodeAt(index);
    // Every encoding offered keeps ASCII as it is.
    if (code < 0x80) {
      out[length++] = code;
      index++;
      continue;
    }
    let packed: number | undefined;
    let units = 1;
    if (code >= 0xd800 && code <= 0xdbff) {
      const point = text.codePointAt(index) ?? 0;
      if (point > 0xffff) {
        units = 2;
        packed =
          other.get(text.slice(index, index + 2)) ??
          (encoding === 'gbk' ? gb18030Supplementary(point) : undefined);
      }
    } else {
      if (pairStarts.has(code)) {
        packed = other.get(text.slice(index, index + 2));
        if (packed !== undefined) units = 2;
      }
      packed ??= bmp[code] || undefined;
    }
    if (packed === undefined) {
      throw new UnencodableCharacterError(
        String.fromCodePoint(text.codePointAt(index) ?? 0),
        encoding
      );
    }
    if (packed > 0xffffff) out[length++] = packed >>> 24;
    if (packed > 0xffff) out[length++] = (packed >>> 16) & 0xff;
    if (packed > 0xff) out[length++] = (packed >>> 8) & 0xff;
    out[length++] = packed & 0xff;
    index += units;
  }
  return out.slice(0, length);
}
