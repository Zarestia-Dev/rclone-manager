import { describe, expect, it } from 'vitest';
import { deleteModeTakesFilters, staticFlagDefinitions } from './flag-definitions';

const kebab = (name: string): string => name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);

describe('staticFlagDefinitions', () => {
  it('offers cryptcheck only the options `rclone cryptcheck` has', () => {
    // rclone cryptcheck takes the report flags of `check`, but not --download or the checkfile ones.
    const cli = [
      'one-way',
      'combined',
      'missing-on-src',
      'missing-on-dst',
      'match',
      'differ',
      'error',
    ];
    const offered = staticFlagDefinitions['cryptcheck'].map(option => kebab(option.FieldName));
    expect(offered.filter(name => !cli.includes(name))).toEqual([]);
    expect(offered).toContain('one-way');
  });
  it('offers the four delete modes the backend knows, files first as the default', () => {
    const [mode, ...others] = staticFlagDefinitions['delete'];
    expect(others).toEqual([]);
    expect(mode.Name).toBe('deleteMode');
    expect(mode.Exclusive).toBe(true);
    expect(mode.Default).toBe('files');
    expect(mode.Examples?.map(example => example.Value)).toEqual([
      'files',
      'filesAndEmptyFolders',
      'purge',
      'emptyFolders',
    ]);
    for (const example of mode.Examples ?? []) {
      expect(example.Help).toBe(`wizards.appOperation.deleteMode.${example.Value}.title`);
      expect(example.Description).toBe(
        `wizards.appOperation.deleteMode.${example.Value}.description`
      );
    }
  });
});

describe('deleteModeTakesFilters', () => {
  it('is false only for the modes whose calls ignore or fail on filters', () => {
    expect(deleteModeTakesFilters('purge')).toBe(false);
    expect(deleteModeTakesFilters('emptyFolders')).toBe(false);
    for (const mode of ['files', 'filesAndEmptyFolders', '', null, undefined, 'unknown']) {
      expect(deleteModeTakesFilters(mode), String(mode)).toBe(true);
    }
  });
});
