import { inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { androidBridge } from '../infrastructure/platform/api-client.service';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';
import { FileViewerService } from '../ui/file-viewer.service';
import { Entry, JOB_STATUS, JobChangeEvent, Origin } from '@app/types';
import * as pathUtils from 'src/app/shared/utils/path.utils';

/** How the app's commands name a file: a local file by its full path, without a remote. */
function source(remote: string, path: string, isLocal: boolean): { remote: string; path: string } {
  return isLocal ? { remote: '', path: pathUtils.joinPath(remote, path) } : { remote, path };
}

@Injectable({ providedIn: 'root' })
export class DownloadService extends TauriBaseService {
  private readonly fileViewerService = inject(FileViewerService);
  private readonly eventListeners = inject(EventListenersService);
  /** The ZIPs the browser is saving, by file name, and how many of each. */
  private readonly browserZips = new Map<string, number>();

  constructor() {
    super();
    if (this.isTauri) return;
    this.eventListeners
      .listenToJobCacheChanged()
      .pipe(takeUntilDestroyed())
      .subscribe(event => this.onBrowserZipEnded(event));
  }

  async download(
    remote: string,
    entry: Entry,
    isLocal: boolean,
    origin: Origin = 'filemanager'
  ): Promise<void> {
    const { Path: path, Name: fileName } = entry;
    if (entry.IsDir) {
      return this.downloadZip(remote, [entry], isLocal);
    }
    if (!this.isTauri) {
      const rawUrl = this.fileViewerService.generateUrl(entry, remote, isLocal);
      const url = new URL(rawUrl, window.location.origin);
      url.searchParams.set('download', 'true');
      this.saveInBrowser(url, fileName);
    } else {
      await this.saveAs(fileName, async destination => {
        this.notificationService.showInfo(
          this.translate.instant('fileBrowser.fileViewer.downloading', { name: fileName })
        );
        // A job of the app: its progress shows with the other jobs, where it can be stopped.
        await this.invokeCommand('download_file', {
          ...source(remote, path, isLocal),
          destination,
          origin,
        });
      });
    }
  }

  /**
   * Writes the items, all of one remote, into one ZIP as a job listed with its progress. The
   * browser saves the ZIP once the server has written it; the app writes it where the user chose.
   */
  async downloadZip(remote: string, entries: Entry[], isLocal: boolean): Promise<void> {
    // Several items are named after their folder, or after the remote at its root.
    const folder = pathUtils.getDirname(entries[0].Path);
    const name =
      entries.length === 1
        ? entries[0].Name
        : pathUtils.getFilename(isLocal ? pathUtils.joinPath(remote, folder) : folder) ||
          (isLocal ? '' : remote);
    const fileName = `${name.replace(/:$/, '') || 'archive'}.zip`;
    const items = entries.map(({ Path, IsDir }) => ({
      path: source(remote, Path, isLocal).path,
      isDir: IsDir,
    }));
    const fs = isLocal ? '' : remote;

    if (!this.isTauri) {
      const params = new URLSearchParams({ name: fileName });
      if (fs) params.set('remote', fs);
      for (const { path, isDir } of items) params.append(isDir ? 'dir' : 'file', path);
      const url = `${this.apiClient.getApiBase()}/stream/archive`;
      this.browserZips.set(fileName, (this.browserZips.get(fileName) ?? 0) + 1);
      this.submitInBrowser(new URL(url, window.location.origin), params);
      return;
    }
    await this.saveAs(fileName, destination =>
      this.invokeCommand<string | null>('download_zip', { remote: fs, items, destination })
    );
  }

  /**
   * When a ZIP job is stopped or fails, the server ends the answer early, but a browser may still
   * keep the file as a finished download (Chromium does about half the time). The end of the job
   * is the only reliable sign, so the user is told there that the saved file is incomplete.
   */
  private onBrowserZipEnded({ job, ended }: JobChangeEvent): void {
    if (!ended || job?.job_type !== 'download' || job.origin !== 'filemanager') return;
    const name = job.destination;
    const pending = this.browserZips.get(name);
    if (!pending) return;
    if (pending > 1) this.browserZips.set(name, pending - 1);
    else this.browserZips.delete(name);

    const error = this.backendTranslation.translateBackendMessage(job.error);
    if (job.status === JOB_STATUS.Stopped) {
      // Only a job the user stopped has no error: one that was cut off ended with the download,
      // which the user cancelled in the browser and the browser dealt with.
      if (error) return;
      this.notificationService.showError(
        this.translate.instant('fileBrowser.fileViewer.zipStopped', { name })
      );
    } else if (job.error?.includes('backendErrors.file.archiveFilesFailed')) {
      // The ZIP is whole; it lacks the files that could not be read.
      this.notificationService.showWarning(error);
    } else if (job.status === JOB_STATUS.Failed) {
      this.notificationService.showError(
        this.translate.instant('fileBrowser.fileViewer.zipFailed', { name, error })
      );
    }
  }

  /**
   * Asks where to save, runs `save` there, and tells the user how it went. A message that
   * `save` returns is a warning: the file was saved, but not everything is in it.
   */
  private async saveAs(
    fileName: string,
    save: (destination: string) => Promise<unknown>
  ): Promise<void> {
    try {
      const destination = await this.invokeCommand<string | null>('get_save_file_location', {
        defaultName: fileName,
      });
      if (!destination) return;
      const warning = await save(destination);
      if (typeof warning === 'string') {
        this.notificationService.showWarning(
          this.backendTranslation.translateBackendMessage(warning)
        );
      } else {
        this.notificationService.showSuccess(
          this.translate.instant('shared.transferActivity.actions.successDownload')
        );
      }
    } catch (err) {
      console.error('Failed to save the download:', err);
      this.notificationService.showError(
        this.translate.instant('shared.transferActivity.actions.failDownload') +
          ': ' +
          this.backendTranslation.translateBackendMessage(err)
      );
      throw err;
    }
  }

  /**
   * Posts `params` as a form to a frame nobody sees: a selection of hundreds of files fits no
   * URL (a proxy takes a few kilobytes of it), and a failed answer stays out of the page.
   */
  private submitInBrowser(url: URL, params: URLSearchParams): void {
    const frameName = 'rclone-manager-download';
    if (!document.querySelector(`iframe[name="${frameName}"]`)) {
      const frame = document.createElement('iframe');
      frame.name = frameName;
      frame.hidden = true;
      frame.tabIndex = -1;
      document.body.appendChild(frame);
    }
    const form = document.createElement('form');
    form.method = 'post';
    form.action = url.toString();
    form.target = frameName;
    form.hidden = true;
    for (const [name, value] of params) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = value;
      form.appendChild(input);
    }
    document.body.appendChild(form);
    form.submit();
    form.remove();
  }

  private saveInBrowser(url: URL, fileName: string): void {
    const link = document.createElement('a');
    link.href = url.toString();
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  /**
   * Opens a remote or local file in the system default native application (e.g. PDF viewer).
   */
  async openFileNatively(
    remote: string,
    path: string,
    fileName: string,
    isLocal: boolean
  ): Promise<void> {
    return this.executeNativeAction('open', remote, path, fileName, isLocal);
  }

  /**
   * Opens the Android native share sheet for a remote or local file.
   */
  async shareFileNatively(
    remote: string,
    path: string,
    fileName: string,
    isLocal: boolean
  ): Promise<void> {
    return this.executeNativeAction('share', remote, path, fileName, isLocal);
  }

  /**
   * Unified helper for native file actions ('open' | 'share').
   * Resolves the local path (or streams remote file to cache), then triggers
   * the appropriate native action (FileProvider intent on Android or open_path on Desktop).
   */
  private async executeNativeAction(
    action: 'open' | 'share',
    remote: string,
    path: string,
    fileName: string,
    isLocal: boolean
  ): Promise<void> {
    try {
      this.notificationService.showInfo(
        this.translate.instant('fileBrowser.fileViewer.openingNative', { name: fileName })
      );

      // Rust resolves the local path (or streams remote file to app cache) and returns the absolute path.
      // A remote file is copied as a job, listed only while it runs or when it fails.
      const localPath = await this.invokeCommand<string>('open_file_natively', {
        ...source(remote, path, isLocal),
        origin: 'filemanager',
      });

      // On Android, trigger the Kotlin bridge (FileProvider ACTION_VIEW or ACTION_SEND).
      if (action === 'open') androidBridge()?.openLocalFile?.(localPath);
      else androidBridge()?.shareFile?.(localPath);
      // On desktop, Rust handles opening directly when action === 'open'.
    } catch (err) {
      console.error(`Failed to execute native ${action} action:`, err);
      this.notificationService.showError(
        this.translate.instant('fileBrowser.fileViewer.errorOpenNative') +
          ': ' +
          this.backendTranslation.translateBackendMessage(err)
      );
      throw err;
    }
  }
}
