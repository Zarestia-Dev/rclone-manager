import { describe, it, expect } from 'vitest';
import {
  TEXT_ENCODINGS,
  UnencodableCharacterError,
  encodeLegacy,
  encodingLabel,
  isLegacyEncoding,
  isMultiByteEncoding,
  type LegacyEncodingName,
} from './text-encodings.util';

const legacy = (text: string, encoding: LegacyEncodingName): number[] =>
  Array.from(encodeLegacy(text, encoding));

describe('text encodings', () => {
  it('names every encoding the viewer offers', () => {
    expect(TEXT_ENCODINGS.map(e => e.name).slice(0, 3)).toEqual(['utf-8', 'utf-16le', 'utf-16be']);
    expect(encodingLabel('windows-1254')).toBe('Windows-1254');
    expect(encodingLabel('shift_jis')).toBe('Shift_JIS');
    expect(isLegacyEncoding('utf-16le')).toBe(false);
    expect(isLegacyEncoding('koi8-r')).toBe(true);
    // Latin-1 files are read as Windows-1252, and GBK as GB18030, as browsers do: the menu says so.
    expect(TEXT_ENCODINGS.find(e => e.name === 'windows-1252')?.hint).toBe('Latin-1');
    expect(TEXT_ENCODINGS.find(e => e.name === 'gbk')?.hint).toBe('GB18030');
    expect(TEXT_ENCODINGS.find(e => e.name === 'utf-8')?.hint).toBeUndefined();
  });

  it('tells the encodings that cannot be cut into pages from the others', () => {
    expect(TEXT_ENCODINGS.filter(e => isMultiByteEncoding(e.name)).map(e => e.name)).toEqual([
      'shift_jis',
      'euc-jp',
      'gbk',
      'big5',
      'euc-kr',
    ]);
    expect(isMultiByteEncoding('utf-8')).toBe(false);
    expect(isMultiByteEncoding('windows-1254')).toBe(false);
  });

  it('writes every byte that has a character back as it was read', () => {
    for (const { name } of TEXT_ENCODINGS) {
      if (!isLegacyEncoding(name) || isMultiByteEncoding(name)) continue;
      // Some encodings leave a few bytes without a character: they are read as U+FFFD.
      const decoder = new TextDecoder(name);
      const bytes = Array.from({ length: 256 }, (_, byte) => byte).filter(
        byte => !decoder.decode(Uint8Array.of(byte)).includes('\uFFFD')
      );
      expect(bytes.length, name).toBeGreaterThan(120);
      const text = decoder.decode(Uint8Array.from(bytes));
      expect(Array.from(encodeLegacy(text, name)), name).toEqual(bytes);
    }
  });

  it('writes the letters of the languages that use them', () => {
    expect(legacy('ğüşıİ', 'windows-1254')).toEqual([0xf0, 0xfc, 0xfe, 0xfd, 0xdd]);
    expect(legacy('Привет', 'windows-1251')).toEqual([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]);
    expect(legacy('€', 'windows-1252')).toEqual([0x80]);
    expect(legacy('a\r\nb', 'iso-8859-2')).toEqual([0x61, 0x0d, 0x0a, 0x62]);
  });

  it('writes the encodings with more than one byte for a character', () => {
    expect(legacy('こん', 'shift_jis')).toEqual([0x82, 0xb1, 0x82, 0xf1]);
    expect(legacy('aｱ', 'shift_jis')).toEqual([0x61, 0xb1]);
    expect(legacy('こ', 'euc-jp')).toEqual([0xa4, 0xb3]);
    // JIS X 0212 follows 0x8F.
    expect(legacy('˘', 'euc-jp')).toEqual([0x8f, 0xa2, 0xaf]);
    expect(legacy('한글', 'euc-kr')).toEqual([0xc7, 0xd1, 0xb1, 0xdb]);
    expect(legacy('中文', 'gbk')).toEqual([0xd6, 0xd0, 0xce, 0xc4]);
    expect(legacy('中文', 'big5')).toEqual([0xa4, 0xa4, 0xa4, 0xe5]);
  });

  it('writes the two characters that Big5 gives one code', () => {
    // The Encoding Standard reads 0x8862 as E with circumflex and a combining macron; an engine
    // that reads it as one character of its own has no pair to write.
    const pair = new TextDecoder('big5').decode(Uint8Array.of(0x88, 0x62));
    if ([...pair].length !== 2) return;
    expect(legacy(`${pair}x`, 'big5')).toEqual([0x88, 0x62, 0x78]);
    expect(legacy(pair[0], 'big5')).toEqual([0x88, 0x66]);
  });

  it('writes the four-byte characters of GB18030, which the browser reads as GBK', () => {
    const decoder = new TextDecoder('gbk');
    // A spread of the basic plane's four-byte characters.
    for (const first of [0x81, 0x82, 0x83]) {
      for (let third = 0x81; third <= 0xfe; third += 13) {
        const bytes = Uint8Array.of(first, 0x30, third, 0x35);
        const text = decoder.decode(bytes);
        expect(text, `${first} ${third}`).not.toContain('\uFFFD');
        expect(decoder.decode(encodeLegacy(text, 'gbk')), `${first} ${third}`).toBe(text);
      }
    }
    expect(legacy('\u0080', 'gbk')).toEqual([0x81, 0x30, 0x81, 0x30]);
  });

  it('writes the characters outside the basic plane as GB18030 does', () => {
    expect(legacy('\u{10000}', 'gbk')).toEqual([0x90, 0x30, 0x81, 0x30]);
    expect(legacy('😀', 'gbk')).toEqual([0x94, 0x39, 0xfc, 0x36]);
    expect(legacy('\u{10ffff}', 'gbk')).toEqual([0xe3, 0x32, 0x9a, 0x35]);
    const decoder = new TextDecoder('gbk');
    for (const point of [0x10000, 0x1f600, 0x20000, 0x2a6df, 0x10ffff]) {
      const character = String.fromCodePoint(point);
      expect(decoder.decode(encodeLegacy(`a${character}b`, 'gbk'))).toBe(`a${character}b`);
    }
  });

  it('reads back what it wrote, however long the text', () => {
    const text = 'Türkçe ğüşıöç İĞÜŞÖÇ '.repeat(5000);
    const bytes = encodeLegacy(text, 'windows-1254');
    expect(bytes.length).toBe(text.length);
    expect(new TextDecoder('windows-1254').decode(bytes)).toBe(text);
  });

  it('refuses a character the encoding does not have, and says which', () => {
    expect(() => encodeLegacy('aşb', 'windows-1252')).toThrow(UnencodableCharacterError);
    try {
      encodeLegacy('aşb', 'windows-1252');
    } catch (error) {
      expect((error as UnencodableCharacterError).character).toBe('ş');
      expect((error as UnencodableCharacterError).encoding).toBe('windows-1252');
    }
    expect(() => encodeLegacy('😀', 'shift_jis')).toThrow(UnencodableCharacterError);
    expect(() => encodeLegacy('\ud800', 'gbk')).toThrow(UnencodableCharacterError);
  });

  it('writes an empty text as nothing', () => {
    expect(legacy('', 'windows-1254')).toEqual([]);
  });

  it('builds the table of a large encoding quickly, once', () => {
    const start = performance.now();
    legacy('中', 'gbk');
    legacy('文', 'gbk');
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
