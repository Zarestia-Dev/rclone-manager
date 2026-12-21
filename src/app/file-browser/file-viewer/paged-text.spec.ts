import type { TextEncodingName } from 'src/app/shared/utils/text-encodings.util';
import {
  PAGE_BYTES,
  TextWindow,
  WINDOW_BYTES,
  decodePage as decode,
  type TextPage,
} from './paged-text';

/** UTF-8 unless a test says otherwise. */
const decodePage = (
  bytes: Uint8Array,
  start: number,
  known: Parameters<typeof decode>[2],
  fileSize: number,
  encoding: TextEncodingName = 'utf-8'
): ReturnType<typeof decode> => decode(bytes, start, known, fileSize, encoding);

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('decodePage', () => {
  const text = 'aé€😀b'; // one to four bytes per character
  const bytes = encode(text);
  const size = bytes.length;

  it('splits a text at every byte without losing or doubling a character', () => {
    for (let cut = 0; cut <= bytes.length; cut++) {
      const first = decodePage(bytes.subarray(0, cut), 0, { start: true, end: false }, size);
      const second = decodePage(
        bytes.subarray(first.page.end),
        first.page.end,
        { start: true, end: true },
        size
      );
      expect(first.text + second.text).toBe(text);
      expect(first.page.end).toBe(second.page.start);
      expect(first.page.length + second.page.length).toBe(text.length);
    }
  });

  it('leaves the end of the file as it is, even when it is cut in a character', () => {
    const { text: decoded, page } = decodePage(
      bytes.subarray(0, 4),
      0,
      { start: true, end: true },
      size
    );
    expect(decoded.endsWith('\ufffd')).toBe(true);
    expect(page.end).toBe(4);
  });

  it('starts at the first whole character of a read that begins inside one', () => {
    const euro = bytes.indexOf(0xe2);
    const { text: decoded, page } = decodePage(
      bytes.subarray(euro + 1),
      euro + 1,
      { start: false, end: true },
      size
    );
    expect(decoded).toBe('😀b');
    expect(page.start).toBe(euro + 3);
    expect(page.end).toBe(bytes.length);
  });

  it('reads plain text and empty input whole', () => {
    expect(decodePage(encode('plain'), 10, { start: false, end: false }, 100)).toEqual({
      page: { start: 10, end: 15, length: 5 },
      text: 'plain',
    });
    expect(decodePage(new Uint8Array(), 7, { start: false, end: false }, 100).page).toEqual({
      start: 7,
      end: 7,
      length: 0,
    });
  });

  it('does not fail on bytes that are no text', () => {
    const noise = new Uint8Array([0x80, 0x80, 0x80, 0x80, 0xff, 0xc3]);
    const { page } = decodePage(noise, 0, { start: false, end: false }, 100);
    expect(page.start).toBe(3);
    expect(page.end).toBe(5);
  });
});

describe('decodePage line breaks', () => {
  it('returns the text as the editor holds it: one \\n for every \\r\\n and lone \\r', () => {
    const bytes = encode('a\r\nb\rc\nd');
    const { text, page } = decodePage(bytes, 0, { start: true, end: true }, bytes.length);
    expect(text).toBe('a\nb\nc\nd');
    expect(page.length).toBe(text.length);
    expect(page.end).toBe(bytes.length);
  });

  it('keeps a line break whole when a page would end between its \\r and \\n', () => {
    const bytes = encode('ab\r\ncd');
    const first = decodePage(bytes.subarray(0, 3), 0, { start: true, end: false }, bytes.length);
    expect(first.text).toBe('ab');
    expect(first.page.end).toBe(2);
    const second = decodePage(bytes.subarray(2), 2, { start: true, end: true }, bytes.length);
    expect(first.text + second.text).toBe('ab\ncd');
    // A page read up to the start of the one after it is cut the same way.
    const before = decodePage(bytes.subarray(0, 3), 0, { start: true, end: true }, bytes.length);
    expect(before.page.end).toBe(2);
  });

  it('leaves a \\r at the very end of the file', () => {
    const bytes = encode('ab\r');
    const { text, page } = decodePage(bytes, 0, { start: true, end: true }, bytes.length);
    expect(text).toBe('ab\n');
    expect(page.end).toBe(3);
  });
});

describe('decodePage in an encoding with a byte for each character', () => {
  it('cuts the bytes anywhere, and keeps a \\r\\n whole', () => {
    // "ğüşı" and a line break in Windows-1254.
    const bytes = Uint8Array.from([0xf0, 0xfc, 0xfe, 0xfd, 0x0d, 0x0a, 0x61]);
    let text = '';
    let start = 0;
    // Three bytes at a time, each read starting where the page before it ended.
    while (start < bytes.length) {
      const piece = bytes.subarray(start, start + 3);
      const read = decodePage(
        piece,
        start,
        { start: start === 0, end: start + piece.length >= bytes.length },
        bytes.length,
        'windows-1254'
      );
      expect(read.page.start).toBe(start);
      start = read.page.end;
      text += read.text;
    }
    expect(text).toBe('ğüşı\na');
    expect(start).toBe(bytes.length);
  });
});

describe('decodePage in UTF-16', () => {
  const text = 'aé€😀b\r\nc'; // the emoji is a surrogate pair
  const encode16 = (value: string, encoding: TextEncodingName): Uint8Array => {
    const bytes = new Uint8Array(value.length * 2);
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      bytes[i * 2] = encoding === 'utf-16le' ? code & 0xff : code >> 8;
      bytes[i * 2 + 1] = encoding === 'utf-16le' ? code >> 8 : code & 0xff;
    }
    return bytes;
  };

  for (const encoding of ['utf-16le', 'utf-16be'] as const) {
    describe(encoding, () => {
      const bytes = encode16(text, encoding);
      const expected = text.replace('\r\n', '\n');

      it('splits a text at every byte without losing or doubling a character', () => {
        for (let cut = 0; cut <= bytes.length; cut++) {
          const first = decodePage(
            bytes.subarray(0, cut),
            0,
            { start: true, end: false },
            bytes.length,
            encoding
          );
          expect(first.page.end % 2).toBe(0);
          const second = decodePage(
            bytes.subarray(first.page.end),
            first.page.end,
            { start: true, end: true },
            bytes.length,
            encoding
          );
          expect(first.text + second.text).toBe(expected);
          expect(first.page.end).toBe(second.page.start);
          expect(first.page.length + second.page.length).toBe(expected.length);
        }
      });

      it('starts after the half of a pair that the read begins with', () => {
        const low = text.indexOf('😀') * 2 + 2;
        const { text: decoded, page } = decodePage(
          bytes.subarray(low),
          low,
          { start: false, end: true },
          bytes.length,
          encoding
        );
        expect(decoded).toBe('b\nc');
        expect(page.start).toBe(low + 2);
      });

      it('keeps a line break whole between pages', () => {
        const cr = text.indexOf('\r') * 2;
        const first = decodePage(
          bytes.subarray(0, cr + 2),
          0,
          { start: true, end: false },
          bytes.length,
          encoding
        );
        expect(first.page.end).toBe(cr);
        expect(first.text.endsWith('b')).toBe(true);
      });
    });
  }
});

describe('TextWindow', () => {
  const page = (start: number, bytes = PAGE_BYTES, length = bytes): TextPage => ({
    start,
    end: start + bytes,
    length,
  });

  it('knows where it is in the file', () => {
    const window = new TextWindow(3 * PAGE_BYTES);
    window.reset(page(0));
    expect(window.atStart).toBe(true);
    expect(window.atEnd).toBe(false);
    window.reset(page(2 * PAGE_BYTES));
    expect(window.atStart).toBe(false);
    expect(window.atEnd).toBe(true);
    expect(window.start).toBe(2 * PAGE_BYTES);
  });

  it('keeps every page while the window fits its budget', () => {
    const window = new TextWindow(100 * PAGE_BYTES);
    window.reset(page(0));
    for (let n = 1; n < WINDOW_BYTES / PAGE_BYTES; n++) {
      expect(window.append(page(n * PAGE_BYTES))).toBe(0);
    }
    expect(window.start).toBe(0);
    expect(window.end).toBe(WINDOW_BYTES);
  });

  it('lets go of the first page when appending past the budget, and says how much text it was', () => {
    const window = new TextWindow(100 * PAGE_BYTES);
    window.reset(page(0, PAGE_BYTES, 900));
    for (let n = 1; n < WINDOW_BYTES / PAGE_BYTES; n++) window.append(page(n * PAGE_BYTES));
    expect(window.append(page(WINDOW_BYTES))).toBe(900);
    expect(window.start).toBe(PAGE_BYTES);
    expect(window.end).toBe(WINDOW_BYTES + PAGE_BYTES);
  });

  it('lets go of the last page when prepending past the budget', () => {
    const window = new TextWindow(100 * PAGE_BYTES);
    const first = 40 * PAGE_BYTES;
    window.reset(page(first));
    for (let n = 1; n < WINDOW_BYTES / PAGE_BYTES; n++) window.append(page(first + n * PAGE_BYTES));
    const last = window.end;
    expect(window.prepend(page(first - PAGE_BYTES, PAGE_BYTES, 7))).toBe(PAGE_BYTES);
    expect(window.start).toBe(first - PAGE_BYTES);
    expect(window.end).toBe(last - PAGE_BYTES);
  });

  it('never lets go of its only page', () => {
    const window = new TextWindow(100 * PAGE_BYTES);
    window.reset(page(0, 2 * WINDOW_BYTES));
    expect(window.append(page(2 * WINDOW_BYTES, PAGE_BYTES, 5))).toBe(2 * WINDOW_BYTES);
    expect(window.start).toBe(2 * WINDOW_BYTES);
  });
});
