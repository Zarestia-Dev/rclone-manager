import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { WizardService } from 'src/app/services/flow/wizard.service';
import {
  DEFAULT_SHARE_PORT,
  isValidSharePort,
  sharesWithLogin,
  WizardNetwork,
  WizardPlan,
} from 'src/app/shared/utils/wizard.util';

/** Wait this long after the last key before the port is tried. */
const TYPING_PAUSE_MS = 500;

/** What other devices need to open a share: its name, its login and its port. */
@Injectable()
export class WizardShare {
  private readonly service = inject(WizardService);

  readonly user = signal('');
  readonly password = signal('');
  readonly port = signal(DEFAULT_SHARE_PORT);
  readonly portValid = computed(() => isValidSharePort(this.port()));
  /** Another program already listens on the port; unknown counts as free. */
  readonly portBusy = signal(false);
  /** A free port to offer when the chosen one is taken. */
  readonly freePort = signal<number | null>(null);
  /** Devices that connect to a WebDAV share can only look, unless this is turned off. */
  readonly readOnly = signal(true);
  readonly name = signal('');
  /** This machine's addresses; null when they are not known. */
  readonly network = signal<WizardNetwork | null>(null);

  private portToken = 0;
  private portTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.portTimer));
  }

  reset(remote: string, plan: WizardPlan): void {
    this.user.set(remote.replace(/[^a-zA-Z0-9_-]/g, '-'));
    this.password.set('');
    this.port.set(DEFAULT_SHARE_PORT);
    this.readOnly.set(true);
    this.name.set(remote);
    this.network.set(null);
    this.forgetPort();
    if (sharesWithLogin(plan.serveType)) this.checkPort(true);
    if (plan.flow === 'share') {
      void this.service.network().then(network => this.network.set(network));
    }
  }

  /** A port is a whole number; anything else keeps the value it had. */
  setPort(value: unknown): void {
    const port = Number(value);
    if (!Number.isFinite(port)) return;
    this.port.set(Math.floor(port));
    this.checkPort();
  }

  useFreePort(): void {
    const port = this.freePort();
    if (port !== null) this.setPort(port);
  }

  private forgetPort(): number {
    clearTimeout(this.portTimer);
    this.portBusy.set(false);
    this.freePort.set(null);
    return ++this.portToken;
  }

  /**
   * Asks whether the port is free once typing pauses. A port the user typed that is taken gets a
   * warning and a free one to pick; the wizard's own default quietly moves to a free port instead.
   */
  private checkPort(automatic = false): void {
    const token = this.forgetPort();
    const port = this.port();
    if (!isValidSharePort(port)) return;
    this.portTimer = setTimeout(
      async () => {
        const free = await this.service.portFree(port);
        if (token !== this.portToken || free !== false) return;
        const next = await this.service.nextFreePort(port + 1);
        if (token !== this.portToken) return;
        if (automatic && next !== null) {
          this.port.set(next);
          return;
        }
        this.portBusy.set(true);
        this.freePort.set(next);
      },
      automatic ? 0 : TYPING_PAUSE_MS
    );
  }
}
