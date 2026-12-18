import { describe, it, expect } from 'vitest';
import {
  applyLegacyDeleteMode,
  findLegacyDefaultProfileKey,
  legacyGroupOptions,
  legacyMountPoint,
  splitLegacyCopyUrlDest,
} from './legacy-config.utils';

describe('legacy-config.utils', () => {
  describe('legacyGroupOptions', () => {
    it('returns the options inside an old option group', () => {
      expect(legacyGroupOptions('mountOpt', { allow_other: true })).toEqual({ allow_other: true });
      expect(legacyGroupOptions('_config', { a: 1 })).toEqual({ a: 1 });
      expect(legacyGroupOptions('_filter', { b: 2 })).toEqual({ b: 2 });
    });

    it('returns nothing for a key that is not an old group', () => {
      expect(legacyGroupOptions('vfs', { a: 1 })).toBeNull();
    });

    it('treats a group that is not an object as empty', () => {
      expect(legacyGroupOptions('mountOpt', null)).toEqual({});
      expect(legacyGroupOptions('mountOpt', ['a'])).toEqual({});
      expect(legacyGroupOptions('mountOpt', 'x')).toEqual({});
    });
  });

  describe('legacyMountPoint', () => {
    it('reads the current and the old spelling, the current one first', () => {
      expect(legacyMountPoint({ mountPoint: '/a', mount_point: '/b' })).toBe('/a');
      expect(legacyMountPoint({ mount_point: '/b' })).toBe('/b');
      expect(legacyMountPoint({})).toBe('');
    });
  });

  describe('splitLegacyCopyUrlDest', () => {
    it('splits the full file path into folder and file name', () => {
      const parent = (path: string): string => path.slice(0, path.lastIndexOf('/'));
      expect(splitLegacyCopyUrlDest('/data/in/file.txt', parent)).toEqual({
        filename: 'file.txt',
        folder: '/data/in',
      });
    });
  });

  describe('findLegacyDefaultProfileKey', () => {
    it('finds the lowercase spelling of the default profile', () => {
      expect(findLegacyDefaultProfileKey({ default: {}, Other: {} }, 'Default')).toBe('default');
    });

    it('ignores other profile names', () => {
      expect(findLegacyDefaultProfileKey({ default: {} }, 'Other')).toBeUndefined();
    });

    it('finds nothing when no spelling of the default exists', () => {
      expect(findLegacyDefaultProfileKey({ Other: {} }, 'Default')).toBeUndefined();
    });
  });

  describe('applyLegacyDeleteMode', () => {
    it.each([
      [{ rmdirs: true }, { deleteMode: 'filesAndEmptyFolders' }],
      [{ rmdirs: true, deleteMode: '' }, { deleteMode: 'filesAndEmptyFolders' }],
      [{ rmdirs: true, deleteMode: 'files' }, { deleteMode: 'files' }],
      [{ rmdirs: true, deleteMode: 'purge' }, { deleteMode: 'purge' }],
      [{ rmdirs: false }, {}],
      [{}, {}],
      [{ deleteMode: 'emptyFolders' }, { deleteMode: 'emptyFolders' }],
    ])('maps %j to %j', (options, expected) => {
      const copy: Record<string, unknown> = { ...options };
      applyLegacyDeleteMode(copy);
      expect(copy).toEqual(expected);
    });
  });
});
