import { describe, expect, it } from 'vitest';
import {
  getProviderTier,
  getRemoteFeatureLabelKey,
  providerTitle,
  toRemoteType,
} from './provider-metadata.utils';
import type { RemoteProvider } from '@app/types';

describe('provider metadata', () => {
  it.each([
    ['Tier 1', 'primary'],
    ['Tier 2', 'yellow'],
    ['Tier 3', 'orange'],
    ['Tier 4', 'warn'],
    ['Tier 5', 'warn'],
  ])('resolves %s to its shared presentation', (label, tone) => {
    expect(getProviderTier(label)).toEqual({ label, tone });
  });

  it.each([
    undefined,
    null,
    '',
    'Tier 0',
    'Tier 6',
    'tier 1',
    'Tier 1 ',
    'constructor',
    '__proto__',
  ])('ignores missing or unrecognised tier %s', tier =>
    expect(getProviderTier(tier)).toBeUndefined()
  );

  it('shares feature labels between provider summaries and live remote information', () => {
    expect(getRemoteFeatureLabelKey('Copy')).toBe('wizards.remoteConfig.providerOverview.copy');
    expect(getRemoteFeatureLabelKey('WriteMetadata')).toBe(
      'wizards.remoteConfig.providerOverview.writeMetadata'
    );
    expect(getRemoteFeatureLabelKey('About')).toBe('fileBrowser.remoteAbout.featureLabels.about');
  });

  it.each(['', 'FutureFeature', 'constructor', '__proto__', 'toString'])(
    'leaves unknown feature %s available for the original-name fallback',
    feature => expect(getRemoteFeatureLabelKey(feature)).toBeUndefined()
  );

  it('shows a provider as a remote type', () => {
    const provider = { name: 's3', description: 'Amazon S3', overview: null } as RemoteProvider;
    expect(toRemoteType(provider)).toEqual({
      value: 's3',
      label: 'Amazon S3',
      overview: null,
    });
  });

  it('titles a type without the vendor list rclone appends to S3', () => {
    expect(
      providerTitle({
        value: 's3',
        label: 'Amazon S3 Compliant Storage Providers including AWS, Minio',
      })
    ).toBe('Amazon S3 Compliant Storage Providers');
    expect(providerTitle({ value: 'drive', label: 'Google Drive' })).toBe('Google Drive');
    expect(providerTitle({ value: 'x', label: '' })).toBe('x');
  });
});
