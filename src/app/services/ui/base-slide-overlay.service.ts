import { Injectable, inject, effect, signal, Type } from '@angular/core';

import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { VaultService } from '../security/vault.service';
import { isMobile } from '../infrastructure/platform/api-client.service';
import { CoveringOverlay, CoveringOverlayService } from './covering-overlay.service';

@Injectable()
export abstract class BaseSlideOverlayService<T> extends TauriBaseService {
  private readonly vault = inject(VaultService);
  private readonly covering = inject(CoveringOverlayService);

  private overlay: CoveringOverlay<T> | null = null;
  /** Tells an opening that was closed while its component loaded that it is no longer wanted. */
  private request = 0;

  /** True from the moment it is asked for, so the workspace changes before it has loaded. */
  private readonly _isOpen = signal<boolean>(false);
  readonly isOpen = this._isOpen.asReadonly();

  private readonly _isStandaloneWindow = signal<boolean>(false);
  readonly isStandaloneWindow = this._isStandaloneWindow.asReadonly();

  protected abstract loadComponent(): Promise<Type<T>>;
  protected abstract getStandaloneConfig(): {
    url: string;
    label: string;
    title: string;
  };
  protected abstract detectStandaloneWindow(): boolean;

  constructor() {
    super();
    effect(() => {
      if (!this.vault.isAccessible()) this.closeOverlay();
    });
    this._isStandaloneWindow.set(this.detectStandaloneWindow());
  }

  async openOverlay(): Promise<void> {
    if (!this.vault.isAccessible() || this._isOpen()) return;
    this._isOpen.set(true);
    const request = ++this.request;
    try {
      const component = await this.loadComponent();
      if (!this.vault.isAccessible() || request !== this.request) return;
      this.overlay = this.covering.open(component, 'slide-overlay-left');
    } catch (error) {
      if (request === this.request) this._isOpen.set(false);
      throw error;
    }
  }

  closeOverlay(animate = true): void {
    this.request++;
    this._isOpen.set(false);
    if (this.overlay) this.covering.close(this.overlay, animate);
    this.overlay = null;
  }

  async detachToStandaloneWindow(): Promise<void> {
    if (!this.vault.isAccessible()) return;
    const config = this.getStandaloneConfig();
    if (this.isTauri && !isMobile()) {
      try {
        await this.invokeCommand('new_window', {
          opts: {
            label: config.label,
            url: config.url,
            title: config.title,
            width: 1024,
            height: 768,
          },
        });
        this.closeOverlay();
        return;
      } catch (err) {
        console.warn(
          `[${this.constructor.name}] new_window failed, falling back to window.open:`,
          err
        );
      }
    }
    window.open(config.url, '_blank');
    this.closeOverlay();
  }
}
