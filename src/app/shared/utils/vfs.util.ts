import { TransferFile } from '@app/types';
import { VfsQueueItem } from 'src/app/services/operations/vfs.service';

/** Makes rclone upload a file as soon as it has a free slot. */
export const UPLOAD_NOW_EXPIRY = -1_000_000_000;
/** Decades from now: the file stays in the queue until someone uploads it. */
export const HOLD_EXPIRY = 999_999_999;
const HELD_FROM = HOLD_EXPIRY / 2;

/** rclone numbers the VFSes of one name (`drive:[0]`) and then answers for none of them. */
const INDEX_SUFFIX = /\[\d+\]$/;
/** Options given with the remote become a hash in its name: `drive{12rtk}:path`. */
const OPTIONS_HASH = /\{[^{}]*\}(?=:)/;

export function isIndexedVfs(name: string): boolean {
  return INDEX_SUFFIX.test(name);
}

/**
 * The names to ask rclone about for the paths a remote is mounted or served from. A path that is
 * not in rclone's list is asked for as it is: an alias is listed under its target, and rclone
 * still knows it by the name it was started with.
 */
export function vfsNames(paths: readonly string[], listed: readonly string[]): string[] {
  const names = paths.flatMap(path => {
    const found = listed.filter(
      name => name.replace(INDEX_SUFFIX, '').replace(OPTIONS_HASH, '') === path
    );
    return found.length > 0 ? found : [path];
  });
  return [...new Set(names)];
}

export type QueueState = 'uploading' | 'due' | 'scheduled' | 'retrying' | 'held';

export interface QueueRow extends VfsQueueItem {
  state: QueueState;
  /** The upload as rclone reports it; missing until it has sent something. */
  transfer?: TransferFile;
}

function queueState(item: VfsQueueItem): QueueState {
  if (item.uploading) return 'uploading';
  if (item.expiry > HELD_FROM) return 'held';
  // The time is up, but all of rclone's transfer slots are taken.
  if (item.expiry <= 0) return 'due';
  return item.tries > 0 ? 'retrying' : 'scheduled';
}

/** The queue with the live progress of its uploads. `fs` is the VFS's own name for its remote. */
export function queueRows(
  queue: readonly VfsQueueItem[],
  transfers: readonly TransferFile[],
  fs: string
): QueueRow[] {
  const uploads = new Map(transfers.filter(t => t.dstFs === fs).map(t => [t.name, t]));
  return queue.map(item => ({
    ...item,
    state: queueState(item),
    transfer: item.uploading ? uploads.get(item.name) : undefined,
  }));
}

export function bytesLeft(rows: readonly QueueRow[]): number {
  return rows.reduce((sum, row) => sum + Math.max(0, row.size - (row.transfer?.bytes ?? 0)), 0);
}
