import { inject, Injectable } from '@angular/core';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { FileViewerService } from '../ui/file-viewer.service';
import { Entry, Origin } from '@app/types';

@Injectable({ providedIn: 'root' })
export class DownloadService extends TauriBaseService {
  private readonly fileViewerService = inject(FileViewerService);

  async download(
    remote: string,
    entry: Entry,
    isLocal: boolean,
    origin: Origin = 'filemanager'
  ): Promise<void> {
    const { Path: path, Name: fileName } = entry;
    if (!this.isTauri) {
      try {
        const rawUrl = await this.fileViewerService.generateUrl(entry, remote, isLocal);
        const url = new URL(rawUrl, window.location.origin);
        if (entry.IsDir) {
          url.pathname = `${this.apiClient.getApiBase()}/stream/archive`;
        } else {
          url.searchParams.set('download', 'true');
        }

        const link = document.createElement('a');
        link.href = url.toString();
        link.download = entry.IsDir ? `${fileName}.zip` : fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } catch (err) {
        console.error('Failed to trigger browser download:', err);
        this.notificationService.showError(
          this.translate.instant('fileBrowser.fileViewer.errorDownload')
        );
        throw err;
      }
    } else {
      // Desktop / Tauri mode download: prompt save path and download directly via Tauri Rust
      try {
        const destination = await this.invokeCommand<string | null>('get_save_file_location', {
          defaultName: fileName,
        });

        if (!destination) {
          // User cancelled
          return;
        }

        this.notificationService.showInfo(
          this.translate.instant('fileBrowser.fileViewer.downloading', { name: fileName })
        );

        // A job of the app: its progress shows with the other jobs, where it can be stopped.
        await this.invokeCommand('download_file', {
          remote,
          path,
          destination,
          isLocal,
          origin,
        });

        this.notificationService.showSuccess(
          this.translate.instant('shared.transferActivity.actions.successDownload')
        );
      } catch (err) {
        console.error('Failed to download file:', err);
        this.notificationService.showError(
          this.translate.instant('shared.transferActivity.actions.failDownload') +
            ': ' +
            this.backendTranslation.translateBackendMessage(err)
        );
        throw err;
      }
    }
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
        remote,
        path,
        fileName,
        isLocal,
        origin: 'filemanager',
      });

      // On Android, trigger the Kotlin bridge (FileProvider ACTION_VIEW or ACTION_SEND).
      const bridge = (
        window as Window & {
          __rclone__?: {
            openLocalFile?: (p: string) => void;
            shareFile?: (p: string) => void;
          };
        }
      ).__rclone__;

      if (action === 'open' && bridge?.openLocalFile) {
        bridge.openLocalFile(localPath);
      } else if (action === 'share' && bridge?.shareFile) {
        bridge.shareFile(localPath);
      }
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
