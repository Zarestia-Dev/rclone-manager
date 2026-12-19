/** One remote read from an rclone.conf section, values kept exactly as rclone stores them. */
export interface RcloneConfRemote {
  name: string;
  type: string;
  options: Record<string, string>;
}

export type RcloneConfParseError =
  | { key: 'encrypted' }
  | { key: 'noSection' }
  | { key: 'multipleSections' }
  | { key: 'invalidLine'; line: number }
  | { key: 'noType' };

export type RcloneConfParseResult =
  { ok: true; remote: RcloneConfRemote } | { ok: false; error: RcloneConfParseError };

const SECTION = /^\s*\[(.+)\]\s*$/;

/** The name of the `[section]` a line opens, or null when the line is not one. */
export function sectionName(line: string): string | null {
  return SECTION.exec(line)?.[1].trim() || null;
}

type ConfLine =
  | { number: number; section: string }
  | { number: number; key: string; value: string }
  | { number: number; invalid: true };

/** The lines of an rclone.conf text that mean something: comments (`#`, `;`) and blanks are left out. */
function* confLines(text: string): Generator<ConfLine> {
  for (const [index, raw] of text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const number = index + 1;
    const section = sectionName(line);
    if (section) {
      yield { number, section };
      continue;
    }
    const separator = line.indexOf('=');
    if (separator > 0) {
      yield {
        number,
        key: line.slice(0, separator).trim(),
        value: line.slice(separator + 1).trim(),
      };
    } else {
      yield { number, invalid: true };
    }
  }
}

/**
 * Reads one `[name]` section of an rclone.conf file: `key = value` lines, `#` and `;` comments.
 * Values stay as written, so obscured passwords and JSON tokens reach rclone unchanged.
 */
export function parseRcloneConfSection(text: string): RcloneConfParseResult {
  // An rclone config encrypted with a password starts with this marker.
  if (text.split(/\r?\n/).some(line => line.trim().startsWith('RCLONE_ENCRYPT_'))) {
    return { ok: false, error: { key: 'encrypted' } };
  }

  let name: string | null = null;
  const options: Record<string, string> = {};
  for (const entry of confLines(text)) {
    if ('invalid' in entry) return { ok: false, error: { key: 'invalidLine', line: entry.number } };
    if ('section' in entry) {
      if (name !== null) return { ok: false, error: { key: 'multipleSections' } };
      name = entry.section;
    } else if (name === null) {
      return { ok: false, error: { key: 'noSection' } };
    } else {
      options[entry.key] = entry.value;
    }
  }

  if (!name) return { ok: false, error: { key: 'noSection' } };
  const { type, ...rest } = options;
  if (!type) return { ok: false, error: { key: 'noType' } };
  return { ok: true, remote: { name, type, options: rest } };
}

/**
 * Why a text is not one or more remote sections, or null when it is: a `[name]` line followed by
 * `key = value` lines, with `#` and `;` comments. Nothing else is asked of it, not even a `type`.
 */
export function pasteError(
  text: string
): { key: 'noSection' } | { key: 'invalidLine'; line: number } | null {
  let inSection = false;
  for (const entry of confLines(text)) {
    if ('invalid' in entry) return { key: 'invalidLine', line: entry.number };
    if ('section' in entry) inSection = true;
    else if (!inSection) return { key: 'noSection' };
  }
  return inSection ? null : { key: 'noSection' };
}

/** A remote of a config file: its `[section]` name, its `type` and the line the section starts on. */
export interface ConfSection {
  name: string;
  type: string;
  line: number;
}

/** The remotes a config file holds, in the order of their `[sections]`. */
export function confSections(text: string): ConfSection[] {
  const sections: ConfSection[] = [];
  for (const entry of confLines(text)) {
    if ('section' in entry) {
      sections.push({ name: entry.section, type: '', line: entry.number });
    } else if ('key' in entry && entry.key === 'type') {
      const current = sections.at(-1);
      if (current && !current.type) current.type = entry.value.split(/\s/)[0];
    }
  }
  return sections;
}

/** The first `[name]` section as written in the text, up to the next section, without the blank lines after it. */
export function sectionText(text: string, name: string): string | null {
  const lines = text.split('\n');
  const start = lines.findIndex(line => sectionName(line) === name);
  if (start < 0) return null;
  const next = lines.findIndex((line, index) => index > start && sectionName(line));
  return lines
    .slice(start, next < 0 ? undefined : next)
    .join('\n')
    .trimEnd();
}
