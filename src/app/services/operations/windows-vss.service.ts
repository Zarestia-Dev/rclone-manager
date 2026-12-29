import { Injectable, computed, inject, signal } from '@angular/core';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { BackendService } from '../infrastructure/system/backend.service';

export interface VssHelperStatus {
  ready: boolean;
  busy: boolean;
}

export interface VssProfile {
  remote: string;
  profile: string;
  operation: 'sync' | 'copy';
}

export interface VssReview {
  id: string;
  approved: boolean;
  server: string;
  destination: string;
  sources: string[];
}

interface VssAvailability {
  supported: boolean;
  setupAllowed: boolean;
  helper: VssHelperStatus | null;
}

@Injectable({ providedIn: 'root' })
export class WindowsVssService extends TauriBaseService {
  private readonly backend = inject(BackendService);
  private readonly response = signal<(VssAvailability & { backendName: string }) | null>(null);
  private generation = 0;

  private readonly current = computed(() => {
    const response = this.response();
    return response?.backendName === this.backend.activeBackend() ? response : null;
  });

  readonly supported = computed(() => this.current()?.supported ?? false);
  readonly status = computed(() => this.current()?.helper ?? null);
  readonly pending = signal(false);
  readonly setupAllowed = computed(() => this.current()?.setupAllowed ?? false);
  readonly canEnableFromUi = computed(() => this.isTauri && this.setupAllowed());

  async refresh(): Promise<void> {
    const generation = ++this.generation;
    const backendName = this.backend.activeBackend();
    try {
      const result = await this.invokeCommand<VssAvailability>('get_vss_availability', {
        backendName,
      });
      if (generation === this.generation && backendName === this.backend.activeBackend()) {
        this.response.set({ ...result, backendName });
      }
    } catch {
      if (generation === this.generation) this.response.set(null);
    }
  }

  async review(profile: VssProfile, approval?: string): Promise<VssReview | string | null> {
    if (!this.supported() || this.pending()) return null;
    const backendName = this.backend.activeBackend();
    if (approval) this.pending.set(true);
    try {
      const result = await this.invokeCommand<VssReview>('review_vss_destination', {
        backendName,
        ...profile,
        approval,
      });
      return backendName === this.backend.activeBackend() ? result : null;
    } catch (error) {
      return this.backendTranslation.translateBackendMessage(error);
    } finally {
      if (approval) this.pending.set(false);
    }
  }

  async enable(): Promise<void> {
    if (!this.canEnableFromUi() || !this.supported() || this.pending()) return;
    this.pending.set(true);
    const backendName = this.backend.activeBackend();
    try {
      const helper = await this.invokeWithNotification<VssHelperStatus>(
        'enable_vss_helper',
        { backendName },
        { successKey: 'wizards.appOperation.vssHelperReady' }
      );
      if (backendName === this.backend.activeBackend()) {
        ++this.generation;
        this.response.set({ supported: true, setupAllowed: false, helper, backendName });
      }
    } finally {
      this.pending.set(false);
    }
  }
}
