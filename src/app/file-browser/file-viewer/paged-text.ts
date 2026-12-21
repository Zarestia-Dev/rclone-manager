import type { TextEncodingName } from 'src/app/shared/utils/text-encodings.util';

/**
 * Reading a large text file (UTF-8, UTF-16 or an encoding with a byte for each character) through a window of pages: the editor holds a few consecutive
 * pieces of the file, takes the next or the previous one as the reader scrolls, and lets go of
 * the far end.
 */

/** What one request reads. */
export const PAGE_BYTES = 1024 * 1024;

/** The most of the file the window holds; the side the reader left gives way. */
export const WINDOW_BYTES = 16 * PAGE_BYTES;

/** A piece of the file in the editor: its bytes, and how many characters it came to. */
export interface TextPage {
  start: number;
  end: number;
  length: number;
}

/** Where a read ends are known to fall between two characters (a page next to another, or the file's ends). */
export interface KnownEdges {
  start: boolean;
  end: boolean;
}

/** The bytes at the start of a cut that belong to the character before it. */
function characterStart(bytes: Uint8Array, encoding: TextEncodingName): number {
  if (isUtf16(encoding))
    return bytes.length >= 2 && isLowSurrogate(unit(bytes, 0, encoding)) ? 2 : 0;
  if (encoding !== 'utf-8') return 0;
  let skipped = 0;
  while (skipped < 3 && skipped < bytes.length && (bytes[skipped] & 0xc0) === 0x80) skipped++;
  return skipped;
}

/** Where the last whole character of a cut ends: a character the cut splits is left out. */
function characterEnd(bytes: Uint8Array, encoding: TextEncodingName): number {
  if (!isUtf16(encoding) && encoding !== 'utf-8') return bytes.length;
  if (isUtf16(encoding)) {
    const end = bytes.length - (bytes.length % 2);
    return end >= 2 && isHighSurrogate(unit(bytes, end - 2, encoding)) ? end - 2 : end;
  }
  const last = bytes.length - 1;
  for (let back = 0; back < 4 && back <= last; back++) {
    const byte = bytes[last - back];
    if ((byte & 0xc0) === 0x80) continue;
    const length = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    return length > back + 1 ? last - back : bytes.length;
  }
  return bytes.length;
}

/** The UTF-16 code unit at `at`. */
function unit(bytes: Uint8Array, at: number, encoding: TextEncodingName): number {
  return encoding === 'utf-16le'
    ? bytes[at] | (bytes[at + 1] << 8)
    : (bytes[at] << 8) | bytes[at + 1];
}

const isUtf16 = (encoding: TextEncodingName): boolean => encoding.startsWith('utf-16');
const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/** The size of a character's smallest piece: UTF-16 reads must start and end on a multiple of it. */
export function unitSize(encoding: TextEncodingName): number {
  return isUtf16(encoding) ? 2 : 1;
}

/**
 * The text of the bytes read from `start` of a file `fileSize` bytes long, and the page it
 * makes. A cut can split a character at either end; unless that end is known to be a boundary,
 * the split character is left to the page beside it. A UTF-16 read starts at an even offset.
 *
 * The editor turns every `\r\n` and lone `\r` into one `\n`, so the text is returned that way:
 * its length is then what the editor holds. A page does not end between the `\r` and the `\n`
 * of one line break (the break stays whole in the next page), unless the file ends there.
 */
export function decodePage(
  bytes: Uint8Array,
  start: number,
  known: KnownEdges,
  fileSize: number,
  encoding: TextEncodingName
): { page: TextPage; text: string } {
  const from = known.start ? 0 : characterStart(bytes, encoding);
  let to = known.end ? bytes.length : Math.max(from, characterEnd(bytes, encoding));
  const size = unitSize(encoding);
  const endsWithCarriageReturn =
    size === 1 ? bytes[to - 1] === 0x0d : to >= 2 && unit(bytes, to - 2, encoding) === 0x0d;
  if (to - from > size && endsWithCarriageReturn && start + to < fileSize) to -= size;
  const text = new TextDecoder(encoding).decode(bytes.subarray(from, to)).replace(/\r\n?/g, '\n');
  return { page: { start: start + from, end: start + to, length: text.length }, text };
}

/** The consecutive pages the editor holds, of a file `size` bytes long. */
export class TextWindow {
  private pages: TextPage[] = [];

  /** The file's size; a server that ends the file early lowers it. */
  constructor(public size: number) {}

  get start(): number {
    return this.pages[0]?.start ?? 0;
  }

  get end(): number {
    return this.pages.at(-1)?.end ?? 0;
  }

  get atStart(): boolean {
    return this.start === 0;
  }

  get atEnd(): boolean {
    return this.end >= this.size;
  }

  /** Starts again at a page somewhere else in the file. */
  reset(page: TextPage): void {
    this.pages = [page];
  }

  /** Adds the page after the window; returns the characters to cut from the editor's start. */
  append(page: TextPage): number {
    this.pages.push(page);
    return this.trim(() => this.pages.shift());
  }

  /** Adds the page before the window; returns the characters to cut from the editor's end. */
  prepend(page: TextPage): number {
    this.pages.unshift(page);
    return this.trim(() => this.pages.pop());
  }

  private trim(drop: () => TextPage | undefined): number {
    let removed = 0;
    while (this.pages.length > 1 && this.end - this.start > WINDOW_BYTES) {
      removed += drop()?.length ?? 0;
    }
    return removed;
  }
}
