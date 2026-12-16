import type { PillTone, RemoteProvider, RemoteType } from '@app/types';

/** A provider as the type picker lists it. */
export function toRemoteType(provider: RemoteProvider): RemoteType {
  return { value: provider.name, label: provider.description, overview: provider.overview };
}

/** A type's name for a heading: rclone appends S3's whole vendor list to its description. */
export function providerTitle(type: RemoteType): string {
  return type.label.split(' including ')[0] || type.value;
}

const TIER_TONES = {
  'Tier 1': 'primary',
  'Tier 2': 'yellow',
  'Tier 3': 'orange',
  'Tier 4': 'warn',
  'Tier 5': 'warn',
} as const satisfies Record<string, PillTone>;

export function getProviderTier(
  tier: string | null | undefined
): { label: string; tone: PillTone } | undefined {
  if (!tier || !Object.hasOwn(TIER_TONES, tier)) return undefined;
  return { label: tier, tone: TIER_TONES[tier as keyof typeof TIER_TONES] };
}

export const REMOTE_FEATURE_LABEL_KEYS = {
  Copy: 'wizards.remoteConfig.providerOverview.copy',
  Move: 'wizards.remoteConfig.providerOverview.move',
  PublicLink: 'wizards.remoteConfig.providerOverview.publicLink',
  CanHaveEmptyDirectories: 'wizards.remoteConfig.providerOverview.emptyDirectories',
  CaseInsensitive: 'wizards.remoteConfig.providerOverview.caseInsensitive',
  DuplicateFiles: 'wizards.remoteConfig.providerOverview.duplicateFiles',
  ReadMetadata: 'wizards.remoteConfig.providerOverview.readMetadata',
  WriteMetadata: 'wizards.remoteConfig.providerOverview.writeMetadata',
  About: 'fileBrowser.remoteAbout.featureLabels.about',
  BucketBased: 'fileBrowser.remoteAbout.featureLabels.bucketBased',
  BucketBasedRootOK: 'fileBrowser.remoteAbout.featureLabels.bucketRoot',
  Purge: 'fileBrowser.remoteAbout.featureLabels.purge',
  DirMove: 'fileBrowser.remoteAbout.featureLabels.dirMove',
  CleanUp: 'fileBrowser.remoteAbout.featureLabels.cleanUp',
  ListR: 'fileBrowser.remoteAbout.featureLabels.listR',
  ListP: 'fileBrowser.remoteAbout.featureLabels.listP',
  PutStream: 'fileBrowser.remoteAbout.featureLabels.putStream',
  OpenChunkWriter: 'fileBrowser.remoteAbout.featureLabels.openChunkWriter',
  OpenWriterAt: 'fileBrowser.remoteAbout.featureLabels.openWriterAt',
  ReadMimeType: 'fileBrowser.remoteAbout.featureLabels.readMimeType',
  WriteMimeType: 'fileBrowser.remoteAbout.featureLabels.writeMimeType',
  ChangeNotify: 'fileBrowser.remoteAbout.featureLabels.changeNotify',
  SetTier: 'fileBrowser.remoteAbout.featureLabels.setTier',
  GetTier: 'fileBrowser.remoteAbout.featureLabels.getTier',
  Overlay: 'fileBrowser.remoteAbout.featureLabels.overlay',
} as const;

export const PROVIDER_SUMMARY_FEATURES = [
  'Copy',
  'Move',
  'PublicLink',
  'CanHaveEmptyDirectories',
  'CaseInsensitive',
  'DuplicateFiles',
  'ReadMetadata',
  'WriteMetadata',
] as const satisfies readonly (keyof typeof REMOTE_FEATURE_LABEL_KEYS)[];

export function getRemoteFeatureLabelKey(feature: string): string | undefined {
  return Object.hasOwn(REMOTE_FEATURE_LABEL_KEYS, feature)
    ? REMOTE_FEATURE_LABEL_KEYS[feature as keyof typeof REMOTE_FEATURE_LABEL_KEYS]
    : undefined;
}
