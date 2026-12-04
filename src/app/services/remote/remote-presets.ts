import { Injectable, inject } from '@angular/core';
import { BackendService } from '../infrastructure/system/backend.service';

export type StorageFamily = 's3' | 'webdav' | 'generic';

export interface PresetValues {
  vfs?: Record<string, unknown>; // VFS option overrides
  mount?: Record<string, unknown>; // Mount option overrides
  backend?: Record<string, unknown>; // global backend flag overrides (e.g. BufferSize, DisableHTTP2)
  remote?: Record<string, unknown>; // remote-specific config overrides (e.g. disable_checksum)
}

// Remote type → storage family mapping
const REMOTE_FAMILY_MAP: Record<string, StorageFamily> = {
  s3: 's3',
  b2: 's3',
  gcs: 's3',
  googlecloudstorage: 's3',
  webdav: 'webdav',
};

// Base presets (applied to ALL remotes regardless of type)
const BASE_PRESET: PresetValues = {
  vfs: {
    vfs_cache_mode: 'full',
    vfs_cache_max_size: '250G',
    vfs_cache_min_free_space: '10G',
    vfs_cache_max_age: '48h',
    vfs_write_back: '15s',
    vfs_read_chunk_size: '16M',
    vfs_read_chunk_streams: 8,
    vfs_read_ahead: '128M',
    // No vfs_refresh: it walks the whole remote at mount time and every lookup
    // on the mount waits behind that walk, which freezes file managers (#379).
  },
  mount: {
    attr_timeout: '10s',
  },
  backend: {
    buffer_size: '32M',
    max_buffer_memory: '2G',
    log_level: 'INFO',
    transfers: 8,
  },
};

// Family-specific overrides (merged on top of BASE); other remotes get the base alone
const FAMILY_PRESETS: Partial<Record<StorageFamily, PresetValues>> = {
  s3: {
    backend: {
      disable_http2: true,
      use_server_modtime: true,
    },
    vfs: {
      vfs_fast_fingerprint: true,
    },
  },
  webdav: {
    vfs: {
      vfs_write_back: '20s',
    },
  },
};

const OBJECT_STORAGE_REMOTE: PresetValues = {
  remote: {
    disable_checksum: true,
    upload_concurrency: 8,
    chunk_size: '32M',
  },
};

// Provider-specific remote configuration overrides
const PROVIDER_REMOTE_PRESETS: Record<string, PresetValues> = {
  s3: OBJECT_STORAGE_REMOTE,
  b2: OBJECT_STORAGE_REMOTE,
};

const NEXTCLOUD_REMOTE: PresetValues = { remote: { nextcloud_chunk_size: '64M' } };

// Vendor-specific remote presets (provider -> vendor mapping)
const VENDOR_PRESETS: Record<string, Record<string, PresetValues>> = {
  webdav: {
    nextcloud: NEXTCLOUD_REMOTE,
    owncloud: NEXTCLOUD_REMOTE,
  },
};

// OS-specific overrides, in priority order so that 'darwin' is not taken for 'win'; Linux needs none
const OS_PRESET_RULES: { matches: (os: string) => boolean; preset: PresetValues }[] = [
  {
    matches: os => os.includes('android'),
    preset: {
      vfs: {
        vfs_cache_mode: 'full',
        vfs_cache_max_size: '50G',
        vfs_cache_min_free_space: '2G',
        vfs_cache_max_age: '24h',
        vfs_write_back: '10s',
      },
      mount: { mountType: 'saf' },
    },
  },
  {
    matches: os => os.includes('darwin') || os.includes('mac') || os.includes('ios'),
    preset: { mount: { noapplexattr: true, noappledouble: true } },
  },
  {
    matches: os => os.startsWith('win') || os.includes('windows'),
    preset: { mount: { network_mode: true } },
  },
];

/** Provider and vendor names are matched without case or spaces. */
function normalizeName(name: string): string {
  return name.toLowerCase().replace(/\s+/g, '');
}

// Merges each group of options of two presets, the source winning
function mergePresets(target: PresetValues, source: PresetValues): PresetValues {
  return {
    vfs: { ...target.vfs, ...source.vfs },
    mount: { ...target.mount, ...source.mount },
    backend: { ...target.backend, ...source.backend },
    remote: { ...target.remote, ...source.remote },
  };
}

@Injectable({
  providedIn: 'root',
})
export class RemotePresetsService {
  private readonly backendService = inject(BackendService);

  /**
   * Returns the storage family classification for a given remote type.
   */
  getStorageFamily(remoteType: string): StorageFamily {
    if (!remoteType) return 'generic';
    return REMOTE_FAMILY_MAP[normalizeName(remoteType)] || 'generic';
  }

  getTargetPlatform(): string {
    return (
      this.backendService.backends().find(b => b.name === this.backendService.activeBackend())
        ?.os || 'linux'
    ).toLowerCase();
  }

  /** What a new remote gets, per kind of remote, as the template list shows it. */
  getBuiltInTemplates(): { key: string; remoteType?: string; values: PresetValues }[] {
    return [
      { key: 'recommended', values: this.resolvePresets('') },
      { key: 'objectStorage', remoteType: 's3', values: this.resolvePresets('s3') },
      { key: 'webdav', remoteType: 'webdav', values: this.resolvePresets('webdav') },
      {
        key: 'nextcloud',
        remoteType: 'webdav',
        values: this.resolvePresets('webdav', 'nextcloud'),
      },
    ];
  }

  /**
   * Resolves the merged presets based on the remote type and target OS/platform.
   */
  resolvePresets(remoteType: string, vendor?: string): PresetValues {
    let merged = { ...BASE_PRESET };

    const familyPreset = FAMILY_PRESETS[this.getStorageFamily(remoteType)];
    if (familyPreset) merged = mergePresets(merged, familyPreset);

    const type = normalizeName(remoteType);
    const providerPreset = PROVIDER_REMOTE_PRESETS[type];
    if (providerPreset) merged = mergePresets(merged, providerPreset);

    const vendorPreset = vendor ? VENDOR_PRESETS[type]?.[normalizeName(vendor)] : undefined;
    if (vendorPreset) merged = mergePresets(merged, vendorPreset);

    const osPlatform = this.getTargetPlatform();
    const osPreset = OS_PRESET_RULES.find(rule => rule.matches(osPlatform))?.preset;
    if (osPreset) merged = mergePresets(merged, osPreset);

    return merged;
  }
}
