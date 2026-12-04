import { describe, expect, it } from 'vitest';
import { RcConfigOption, TEMPLATE_CATEGORIES } from '@app/types';
import {
  getConfigCategories,
  toProfileType,
  toTemplateCategory,
  isProviderReady,
  matchesProviderRule,
  resolveProviderField,
} from './config-metadata.utils';

const field = (name: string, extra: Partial<RcConfigOption> = {}): RcConfigOption => ({
  Name: name,
  FieldName: name,
  Type: 'string',
  Help: '',
  DefaultStr: '',
  ...extra,
});

describe('configuration metadata', () => {
  describe('getConfigCategories', () => {
    it('should return all categories when context is null or undefined', () => {
      expect(getConfigCategories(null)).toEqual(TEMPLATE_CATEGORIES);
      expect(getConfigCategories(undefined)).toEqual(TEMPLATE_CATEGORIES);
    });

    it('should take no template for the remote itself; its options are the runtime remote', () => {
      expect(getConfigCategories('remote')).toEqual([]);
      expect(getConfigCategories('runtimeRemote')).toEqual(['remote']);
    });

    it('should return only shared category for shared profiles', () => {
      expect(getConfigCategories('vfs')).toEqual(['vfs']);
      expect(getConfigCategories('filter')).toEqual(['filter']);
      expect(getConfigCategories('backend')).toEqual(['backend']);
    });

    it('should return operation and linked profiles without vfs for non-vfs operations like sync and copy', () => {
      expect(getConfigCategories('sync')).toEqual(['sync', 'filter', 'backend', 'remote']);
      expect(getConfigCategories('copy')).toEqual(['copy', 'filter', 'backend', 'remote']);
      expect(getConfigCategories('move')).toEqual(['move', 'filter', 'backend', 'remote']);
      expect(getConfigCategories('bisync')).toEqual(['bisync', 'filter', 'backend', 'remote']);
      expect(getConfigCategories('check')).toEqual(['check', 'filter', 'backend', 'remote']);
    });

    it('should return operation with vfs, filter, backend and remote for operations supporting vfs (mount, serve)', () => {
      expect(getConfigCategories('mount')).toEqual(['mount', 'vfs', 'filter', 'backend', 'remote']);
      expect(getConfigCategories('serve')).toEqual(['serve', 'vfs', 'filter', 'backend', 'remote']);
    });
  });

  it('maps the remote section of a template to the runtime remote profile and back', () => {
    expect(toProfileType('remote')).toBe('runtimeRemote');
    expect(toProfileType('mount')).toBe('mount');
    expect(toTemplateCategory('runtimeRemote')).toBe('remote');
    expect(toTemplateCategory('vfs')).toBe('vfs');
  });

  it('selects an explicit provider or the metadata discriminator', () => {
    const explicit = field('provider', { Examples: [{ Value: 'aws', Help: '' }] });
    expect(resolveProviderField([explicit])).toBe(explicit);
    const discriminator = field('vendor', { Examples: [{ Value: 'custom', Help: '' }] });
    expect(resolveProviderField([discriminator, field('token', { Provider: 'custom' })])).toBe(
      discriminator
    );
    expect(
      resolveProviderField([field('region', { Examples: [{ Value: 'eu', Help: '' }] })])
    ).toBeNull();
    expect(resolveProviderField([])).toBeNull();
  });

  it.each([
    [undefined, undefined, true],
    ['aws, other', 'other', true],
    ['aws', undefined, false],
    ['!aws, other', 'custom', true],
    ['!aws, other', 'aws', false],
  ] as const)('matches provider rule %s for %s', (rule, provider, expected) => {
    expect(matchesProviderRule(rule, provider)).toBe(expected);
  });
  it('requires a type and any provider discriminator before rendering fields', () => {
    const provider = field('provider');
    expect(isProviderReady('', null, null)).toBe(false);
    expect(isProviderReady('drive', null, null)).toBe(true);
    expect(isProviderReady('s3', provider, '')).toBe(false);
    expect(isProviderReady('s3', provider, 'aws')).toBe(true);
  });
});
