import { describe, expect, it } from 'vitest';
import { TransferFile } from '@app/types';
import { VfsQueueItem } from 'src/app/services/operations/vfs.service';
import {
  bytesLeft,
  HOLD_EXPIRY,
  isIndexedVfs,
  queueRows,
  UPLOAD_NOW_EXPIRY,
  vfsNames,
} from './vfs.util';

const item = (extra: Partial<VfsQueueItem> = {}): VfsQueueItem => ({
  id: 1,
  name: 'a.txt',
  size: 100,
  expiry: 5,
  tries: 0,
  delay: 5,
  uploading: false,
  ...extra,
});
const transfer = (extra: Partial<TransferFile>): TransferFile =>
  ({ name: 'a.txt', dstFs: 'drive:', bytes: 40, ...extra }) as TransferFile;

describe('vfs.util', () => {
  it('finds the VFSes of a path, also with an options hash or an index in the name', () => {
    expect(vfsNames(['drive:'], ['drive:', 'drive:sub', 'other:'])).toEqual(['drive:']);
    expect(vfsNames(['drive:a'], ['drive{12rtk}:a'])).toEqual(['drive{12rtk}:a']);
    expect(vfsNames(['drive:a'], ['drive:a[0]', 'drive:a[1]'])).toEqual([
      'drive:a[0]',
      'drive:a[1]',
    ]);
  });

  it('asks for an alias by its own name, and for a path mounted and served only once', () => {
    expect(vfsNames(['alias:'], ['/srv/files'])).toEqual(['alias:']);
    expect(vfsNames(['drive:', 'drive:'], ['drive:'])).toEqual(['drive:']);
    expect(vfsNames([], ['drive:'])).toEqual([]);
  });

  it('recognises the names rclone does not answer for', () => {
    expect(isIndexedVfs('drive:[0]')).toBe(true);
    expect(isIndexedVfs('drive:folder[12]')).toBe(true);
    expect(isIndexedVfs('drive:[a]')).toBe(false);
  });

  it.each([
    [{ uploading: true, expiry: -30, tries: 1 }, 'uploading'],
    [{ expiry: -30 }, 'due'],
    [{ expiry: UPLOAD_NOW_EXPIRY }, 'due'],
    [{ expiry: 5 }, 'scheduled'],
    [{ expiry: 20, tries: 2 }, 'retrying'],
    [{ expiry: HOLD_EXPIRY - 500 }, 'held'],
  ] as const)('reads %j as %s', (extra, state) => {
    expect(queueRows([item(extra)], [], 'drive:')[0].state).toBe(state);
  });

  it('takes the progress of an upload from the transfer to the same place', () => {
    const queue = [item({ uploading: true }), item({ id: 2, name: 'b.txt', uploading: true })];
    const rows = queueRows(
      queue,
      [transfer({}), transfer({ name: 'b.txt', dstFs: 'other:' })],
      'drive:'
    );
    expect(rows.map(row => row.transfer?.bytes)).toEqual([40, undefined]);
    expect(bytesLeft(rows)).toBe(160);
    expect(bytesLeft([])).toBe(0);
  });
});
