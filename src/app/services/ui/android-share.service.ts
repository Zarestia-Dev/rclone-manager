import { DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { VaultService } from '../security/vault.service';
import { AppNavigationService } from './app-navigation.service';
import { androidBridge, isMobile } from '../infrastructure/platform/api-client.service';

/**
 * Handles the Android "Share" intent flow:
 *
 * When another app (Gallery, Files, etc.) shares files into RClone Manager,
 * the Kotlin side either queues the files (cold start) or dispatches an
 * `android-share-files` CustomEvent (warm start). This service:
 *   1. Stores the pending paths in a signal.
 *   2. Opens the Nautilus file browser so the user can navigate to the
 *      destination remote/folder, once the app has started and is unlocked.
 *   3. The NautilusComponent reads `pendingSharedPaths` and shows a
 *      confirmation banner; once the user confirms, upload starts.
 */
@Injectable({ providedIn: 'root' })
export class AndroidShareService {
  private readonly destroyRef = inject(DestroyRef);
  private readonly navigation = inject(AppNavigationService);
  private readonly vault = inject(VaultService);

  /** Absolute local paths of files shared into the app from other apps. */
  readonly pendingSharedPaths = signal<string[]>([]);

  readonly uploading = signal(false);

  /** A share or app shortcut asked for the file browser, which may not be able to open yet. */
  private readonly browserRequested = signal(false);

  private initialized = false;
  private activePaths = new Set<string>();

  constructor() {
    effect(() => {
      if (!this.browserRequested() || !this.navigation.ready() || !this.vault.isAccessible()) {
        return;
      }
      this.browserRequested.set(false);
      untracked(() => {
        this.navigation.openWorkspace('nautilus').catch(error => {
          console.error('[AndroidShareService] Failed to open the file browser:', error);
        });
      });
    });
  }

  /** Call once from AppComponent to start listening for share events. */
  initialize(): void {
    if (!isMobile() || this.initialized) return;
    this.initialized = true;

    const onShare = (event: Event): void => {
      const detail = (event as CustomEvent<{ paths: string[] }>).detail;
      const received = this.addPendingPaths(detail?.paths);
      const pending = this.readPendingFiles();
      if (!received && !pending) return;

      this.browserRequested.set(true);
    };

    const onNavigate = (event: Event): void => {
      const detail = (event as CustomEvent<{ route: string }>).detail;
      // Kotlin also queues the route; taking it keeps a later reload from opening it again.
      const queued = this.takePendingRoute();
      if (detail?.route === 'nautilus' || queued === 'nautilus') this.browserRequested.set(true);
    };
    window.addEventListener('android-share-files', onShare);
    window.addEventListener('android-navigate-route', onNavigate);
    this.destroyRef.onDestroy(() => {
      window.removeEventListener('android-share-files', onShare);
      window.removeEventListener('android-navigate-route', onNavigate);
    });

    // Check for pending cold start share files or route queued in Kotlin
    const pendingFiles = this.readPendingFiles();
    const route = this.takePendingRoute();
    if (pendingFiles || route === 'nautilus') this.browserRequested.set(true);
  }

  async uploadPending(upload: (paths: string[]) => Promise<boolean>): Promise<boolean> {
    if (this.uploading() || !this.pendingSharedPaths().length) return false;
    const paths = this.pendingSharedPaths();
    this.pendingSharedPaths.set([]);
    this.activePaths = new Set(paths);
    this.uploading.set(true);
    let success = false;
    try {
      success = await upload(paths);
      if (success) this.clearCachedPaths(paths);
      return success;
    } finally {
      this.activePaths.clear();
      if (!success) this.addPendingPaths(paths);
      this.uploading.set(false);
    }
  }

  /** Discard only the pending files, leaving active uploads intact. */
  cancelPendingShare(): void {
    const paths = this.pendingSharedPaths();
    this.pendingSharedPaths.set([]);
    this.clearCachedPaths(paths);
  }

  private clearCachedPaths(paths: string[]): void {
    if (!paths.length) return;
    try {
      androidBridge()?.clearSharedFiles?.(JSON.stringify(paths));
    } catch (error) {
      console.error('[AndroidShareService] Failed to clean shared files:', error);
    }
  }

  private addPendingPaths(value: unknown): boolean {
    if (!Array.isArray(value)) return false;
    const paths = value.filter(
      (path): path is string => typeof path === 'string' && !!path && !this.activePaths.has(path)
    );
    if (!paths.length) return false;
    this.pendingSharedPaths.update(pending => [...new Set([...pending, ...paths])]);
    return true;
  }

  private readPendingFiles(): boolean {
    try {
      const raw = androidBridge()?.getPendingSharedFiles?.();
      return raw ? this.addPendingPaths(JSON.parse(raw)) : false;
    } catch (error) {
      console.error('[AndroidShareService] Failed to parse pending shared files:', error);
      return false;
    }
  }

  private takePendingRoute(): string | undefined {
    try {
      return androidBridge()?.getPendingRoute?.();
    } catch (error) {
      console.error('[AndroidShareService] Failed to read pending route:', error);
      return undefined;
    }
  }
}
