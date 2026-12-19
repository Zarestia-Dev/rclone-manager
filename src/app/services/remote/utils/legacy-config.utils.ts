/**
 * Readers for profiles that older releases stored. Everything that exists only for those
 * formats lives here: when they stop being supported, delete this file and its imports.
 */
import { DEFAULT_PROFILE_NAME } from '@app/types';
import { getFilename } from 'src/app/shared/utils/path.utils';

/** Option groups of the old format; their keys are options of the profile itself. */
const FLATTENED_GROUP_KEYS: ReadonlySet<string> = new Set(['_config', 'mountOpt', '_filter']);

/** The options inside an old option group, or null when the key is not one. */
export function legacyGroupOptions(key: string, value: unknown): Record<string, unknown> | null {
  if (!FLATTENED_GROUP_KEYS.has(key)) return null;
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** The mount point of a mount profile; old releases named it `mount_point`. */
export function legacyMountPoint(rcloneConfig: Record<string, unknown>): string {
  return String(rcloneConfig['mountPoint'] ?? rcloneConfig['mount_point'] ?? '');
}

/** Old copyurl profiles stored the destination as the full path of the file. */
export function splitLegacyCopyUrlDest(
  destPath: string,
  getParentPath: (path: string) => string
): { filename: string; folder: string } {
  return { filename: getFilename(destPath), folder: getParentPath(destPath) };
}

/** The key of the default profile in a map; releases up to 0.3.3 stored it in lowercase. */
export function findLegacyDefaultProfileKey(
  profiles: Record<string, unknown>,
  name: string
): string | undefined {
  const legacy = DEFAULT_PROFILE_NAME.toLowerCase();
  if (name.toLowerCase() !== legacy) return undefined;
  return Object.keys(profiles).find(key => key.toLowerCase() === legacy);
}

/**
 * Releases up to 0.3.8 saved "remove empty directories" on a delete profile as `rmdirs: true`;
 * now that is the `filesAndEmptyFolders` delete mode. A saved `deleteMode` wins. The old key is
 * dropped from the options either way, so saving the profile again keeps only `deleteMode`.
 */
export function applyLegacyDeleteMode(options: Record<string, unknown>): void {
  if (!('rmdirs' in options)) return;
  if (!options['deleteMode'] && options['rmdirs'] === true) {
    options['deleteMode'] = 'filesAndEmptyFolders';
  }
  delete options['rmdirs'];
}
