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

const SECTION = /^\[(.+)\]$/;

/**
 * Reads one `[name]` section of an rclone.conf file: `key = value` lines, `#` and `;` comments.
 * Values stay as written, so obscured passwords and JSON tokens reach rclone unchanged.
 */
export function parseRcloneConfSection(text: string): RcloneConfParseResult {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  // An rclone config encrypted with a password starts with this marker.
  if (lines.some(line => line.trim().startsWith('RCLONE_ENCRYPT_'))) {
    return { ok: false, error: { key: 'encrypted' } };
  }

  let name: string | null = null;
  const options: Record<string, string> = {};
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;

    const section = SECTION.exec(line);
    if (section) {
      if (name !== null) return { ok: false, error: { key: 'multipleSections' } };
      name = section[1].trim();
      continue;
    }

    const separator = line.indexOf('=');
    const key = separator > 0 ? line.slice(0, separator).trim() : '';
    if (!key) return { ok: false, error: { key: 'invalidLine', line: index + 1 } };
    if (name === null) return { ok: false, error: { key: 'noSection' } };
    options[key] = line.slice(separator + 1).trim();
  }

  if (!name) return { ok: false, error: { key: 'noSection' } };
  const { type, ...rest } = options;
  if (!type) return { ok: false, error: { key: 'noType' } };
  return { ok: true, remote: { name, type, options: rest } };
}
