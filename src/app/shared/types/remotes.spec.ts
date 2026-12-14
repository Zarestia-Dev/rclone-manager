import { describe, it, expect } from 'vitest';
import {
  createDefaultRemoteStatus,
  createDefaultRemoteOperationState,
  createDefaultRemoteFeatures,
  isEnvironmentRemote,
  sharedClientIdNotice,
} from './remotes';
import { OPERATION_REGISTRY } from './operation-registry';

describe('Remote Factory Functions', () => {
  describe('createDefaultRemoteOperationState', () => {
    it('creates an inactive operation state', () => {
      const state = createDefaultRemoteOperationState();
      expect(state).toEqual({ active: false });
    });
  });

  describe('createDefaultRemoteStatus', () => {
    it('creates complete remote status with all operation states initialized', () => {
      const status = createDefaultRemoteStatus();

      expect(status.diskUsage).toEqual({});
      expect(status.mount).toEqual({ active: false });
      expect(status.sync).toEqual({ active: false });
      expect(status.copy).toEqual({ active: false });
      expect(status.bisync).toEqual({ active: false });
      expect(status.move).toEqual({ active: false });
      expect(status.check).toEqual({ active: false });
      expect(status.delete).toEqual({ active: false });
      expect(status.copyurl).toEqual({ active: false });
      expect(status.archivecreate).toEqual({ active: false });
      expect(status.cryptcheck).toEqual({ active: false });
      expect(status.index).toEqual({ active: false });
      expect(status.serve).toEqual({ active: false, count: 0, serves: [] });
    });

    it('has an entry for every operation of the registry and nothing else', () => {
      const keys = Object.keys(createDefaultRemoteStatus()).filter(key => key !== 'diskUsage');
      expect(keys.sort()).toEqual(OPERATION_REGISTRY.map(op => op.key).sort());
    });
  });

  describe('createDefaultRemoteFeatures', () => {
    it('creates remote features with default values', () => {
      const features = createDefaultRemoteFeatures(false, false);
      expect(features.IsLocal).toBe(false);
      expect(features.loading).toBe(false);
      expect(features.About).toBe(false);
      expect(features.BucketBased).toBe(false);
      expect(features.Hashes).toEqual([]);
    });

    it('respects isLocal and loading flags', () => {
      const features = createDefaultRemoteFeatures(true, true);
      expect(features.IsLocal).toBe(true);
      expect(features.loading).toBe(true);
    });
  });
});

describe('isEnvironmentRemote', () => {
  it('is true only for a remote rclone reports as defined by environment variables', () => {
    expect(isEnvironmentRemote({ name: 'a', type: 's3', source: 'environment' })).toBe(true);
    expect(isEnvironmentRemote({ name: 'a', type: 's3', source: 'file' })).toBe(false);
    expect(isEnvironmentRemote({ name: 'a', type: 's3' })).toBe(false);
    expect(isEnvironmentRemote(null)).toBe(false);
    expect(isEnvironmentRemote(undefined)).toBe(false);
  });
});

describe('sharedClientIdNotice', () => {
  it('warns about a Google Drive remote without its own client ID', () => {
    const notice = sharedClientIdNotice({ name: 'a', type: 'drive' });
    expect(notice?.severity).toBe('warning');
    expect(notice?.docsUrl).toContain('rclone.org/drive');
  });

  it('only recommends an own client ID where rclone does not retire the shared one', () => {
    expect(sharedClientIdNotice({ name: 'a', type: 'onedrive' })?.severity).toBe('info');
    expect(sharedClientIdNotice({ name: 'a', type: 'google cloud storage' })?.severity).toBe(
      'info'
    );
  });

  it('is silent once the remote has a client ID', () => {
    expect(sharedClientIdNotice({ name: 'a', type: 'drive', client_id: 'x.apps' })).toBeUndefined();
  });

  it('is silent for a type without a notice, a missing config and an empty type', () => {
    expect(sharedClientIdNotice({ name: 'a', type: 's3' })).toBeUndefined();
    expect(sharedClientIdNotice(null)).toBeUndefined();
    expect(sharedClientIdNotice(undefined)).toBeUndefined();
    expect(sharedClientIdNotice({ name: 'a', type: '' })).toBeUndefined();
  });

  it('is silent when the remote signs in without OAuth', () => {
    const drive = { name: 'a', type: 'drive' };
    expect(sharedClientIdNotice({ ...drive, service_account_file: '/k.json' })).toBeUndefined();
    expect(sharedClientIdNotice({ ...drive, service_account_credentials: '{}' })).toBeUndefined();
    expect(sharedClientIdNotice({ ...drive, env_auth: 'true' })).toBeUndefined();
    expect(sharedClientIdNotice({ ...drive, env_auth: true })).toBeUndefined();
    expect(sharedClientIdNotice({ ...drive, env_auth: 'false' })?.severity).toBe('warning');
    expect(sharedClientIdNotice({ ...drive, env_auth: false })?.severity).toBe('warning');
    expect(
      sharedClientIdNotice({ name: 'a', type: 'google cloud storage', anonymous: 'true' })
    ).toBeUndefined();
  });

  it('is silent for a remote defined by environment variables', () => {
    expect(
      sharedClientIdNotice({ name: 'a', type: 'drive', source: 'environment' })
    ).toBeUndefined();
  });
});
