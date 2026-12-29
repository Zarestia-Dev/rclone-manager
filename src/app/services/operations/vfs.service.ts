import { Injectable } from '@angular/core';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';

export interface VfsStats {
  diskCache?: {
    bytesUsed: number;
    erroredFiles: number;
    files: number;
    hashType: number;
    outOfSpace: boolean;
    path: string;
    pathMeta: string;
    uploadsInProgress: number;
    uploadsQueued: number;
  };
  fs: string;
  inUse: number;
  metadataCache: { dirs: number; files: number };
  opt: Record<string, unknown>;
}

export interface VfsList {
  vfses: string[];
}

export interface VfsQueueItem {
  name: string;
  size: number;
  id: number;
  expiry: number;
  tries: number;
  delay: number;
  uploading: boolean;
}

/** An upload and the VFS it waits in. */
type WaitingUpload = VfsQueueItem & { readonly vfs: string };

export interface VfsQueueResponse {
  /** Missing while the VFS has no cache. */
  queue?: VfsQueueItem[];
}

export interface VfsPollIntervalResponse {
  enabled: boolean;
  interval: { raw: number; seconds: number; string: string };
  supported: boolean;
  timeout?: boolean;
}

/** The outcome of each folder: `OK` or an error text. */
export interface VfsRefreshResponse {
  result: Record<string, string>;
}

export interface VfsForgetResponse {
  forgotten: string[];
}

/** An upload is asked about this often, and given up on when nothing changed for this long. */
const UPLOAD_POLL_MS = 1_000;
const UPLOAD_STALLED_MS = 60_000;

/** Sooner than any other upload that waits for its delay to pass. */
const UPLOAD_NOW = -1;

@Injectable({ providedIn: 'root' })
export class VfsService extends TauriBaseService {
  async listVfs(): Promise<VfsList> {
    return this.invokeCommand<VfsList>('vfs_list');
  }

  async forget(fs: string, file?: string): Promise<VfsForgetResponse> {
    return this.invokeCommand<VfsForgetResponse>('vfs_forget', { fs, file });
  }

  async refresh(fs: string, dir?: string, recursive = false): Promise<VfsRefreshResponse> {
    return this.invokeCommand<VfsRefreshResponse>('vfs_refresh', { fs, dir, recursive });
  }

  async getStats(fs: string): Promise<VfsStats> {
    return this.invokeCommand<VfsStats>('vfs_stats', { fs });
  }

  async getQueue(fs: string): Promise<VfsQueueResponse> {
    return this.invokeCommand<VfsQueueResponse>('vfs_queue', { fs });
  }

  async setPollInterval(fs: string, interval: string): Promise<VfsPollIntervalResponse> {
    return this.invokeCommand<VfsPollIntervalResponse>('vfs_poll_interval', { fs, interval });
  }

  async getPollInterval(fs: string): Promise<VfsPollIntervalResponse> {
    return this.invokeCommand<VfsPollIntervalResponse>('vfs_poll_interval', { fs });
  }

  async setQueueExpiry(fs: string, id: number, expiry: number, relative: boolean): Promise<void> {
    return this.invokeCommand('vfs_queue_set_expiry', { fs, id, expiry, relative });
  }

  /**
   * Uploads what is still waiting in the cache, because unmounting leaves it there. False when
   * something was waiting and it is not known to have arrived. A mount that cannot say what waits,
   * for example one without a cache, counts as having nothing.
   */
  async finishUploads(fs: string): Promise<boolean> {
    let last = '[]';
    let changedAt = Date.now();
    while (true) {
      let waiting: WaitingUpload[];
      try {
        waiting = await this.waitingUploads(fs);
      } catch (error) {
        console.debug('[VfsService] The upload queue cannot be read:', error);
        return last === '[]';
      }
      if (!waiting.length) return true;

      const state = JSON.stringify(waiting.map(({ vfs, id, uploading }) => [vfs, id, uploading]));
      if (state !== last) {
        last = state;
        changedAt = Date.now();
        await Promise.allSettled(
          waiting
            .filter(({ uploading, tries }) => !uploading && !tries)
            .map(({ vfs, id }) => this.setQueueExpiry(vfs, id, UPLOAD_NOW, false))
        );
      } else if (Date.now() - changedAt >= UPLOAD_STALLED_MS) {
        return false;
      }
      await new Promise(resolve => setTimeout(resolve, UPLOAD_POLL_MS));
    }
  }

  private async waitingUploads(fs: string): Promise<WaitingUpload[]> {
    try {
      return await this.queueOf(fs);
    } catch (error) {
      // Several mounts of one folder are told apart by a number, `drive:[0]`, and their folder may
      // go by another name (an alias), so then every numbered one is asked.
      const numbered = ((await this.listVfs()).vfses ?? []).filter(name => /\[\d+\]$/.test(name));
      const same = numbered.filter(name => name.replace(/\[\d+\]$/, '') === fs);
      const names = same.length ? same : numbered;
      if (!names.length) throw error;
      return (await Promise.all(names.map(name => this.queueOf(name)))).flat();
    }
  }

  private async queueOf(vfs: string): Promise<WaitingUpload[]> {
    // In a steady order: rclone lists by the time that is left, which changes on every call.
    const queue = (await this.getQueue(vfs)).queue ?? [];
    return queue.map(item => ({ ...item, vfs })).sort((a, b) => a.id - b.id);
  }
}
