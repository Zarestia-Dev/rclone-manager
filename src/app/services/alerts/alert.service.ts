import { Injectable, signal, computed, inject, DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AlertAction,
  AlertActionKind,
  AlertHistoryFilter,
  AlertHistoryPage,
  AlertRecord,
  AlertRule,
  SettingsChangeEvent,
} from '@app/types';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';

/** The backend keeps rules and actions in a map, so their order differs on every load. */
const byName = (a: AlertRule | AlertAction, b: AlertRule | AlertAction): number =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

@Injectable({ providedIn: 'root' })
export class AlertService extends TauriBaseService {
  private readonly destroyRef = inject(DestroyRef);
  private readonly eventListeners = inject(EventListenersService);

  // ── State ────────────────────────────────────────────────────────────────
  private readonly _history = signal<AlertRecord[]>([]);
  private readonly _rules = signal<AlertRule[]>([]);
  private readonly _actions = signal<AlertAction[]>([]);

  readonly history = this._history.asReadonly();
  readonly rules = computed(() => [...this._rules()].sort(byName));
  readonly actions = computed(() => [...this._actions()].sort(byName));
  readonly actionsMap = computed(() => new Map(this._actions().map(a => [a.id, a])));
  readonly unacknowledged = signal(0);
  readonly isLoading = signal(false);
  readonly filter = signal<AlertHistoryFilter>({ limit: 100 });
  readonly testingActionIds = signal<Set<string>>(new Set());

  // ────────────────────────────────────────────────────────────────────────

  constructor() {
    super();
    this.loadInitialData();
    this.initRealtime();
  }

  // ── Data Loading ────────────────────────────────────────────────────────

  private async loadInitialData(): Promise<void> {
    this.isLoading.set(true);

    try {
      const [rules, actions] = await Promise.all([
        this.invokeCommand<AlertRule[]>('get_alert_rules'),
        this.invokeCommand<AlertAction[]>('get_alert_actions'),
        this.fetchHistory(),
      ]);

      this._rules.set(rules);
      this._actions.set(actions);
    } finally {
      this.isLoading.set(false);
    }
  }

  public async fetchHistory(): Promise<void> {
    const page = await this.invokeCommand<AlertHistoryPage>('get_alert_history', {
      filter: this.filter(),
    });
    this._history.set(page.items);
    this.unacknowledged.set(page.unacknowledged);
  }

  private initRealtime(): void {
    this.eventListeners
      .listenToAlertFired()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(newAlert => {
        const severity = this.filter().severity;
        if (!severity || severity === newAlert.severity) {
          this._history.update(h => [newAlert, ...h].slice(0, this.filter().limit));
        }

        this._rules.update(rules =>
          rules.map(r =>
            r.id === newAlert.rule_id
              ? { ...r, fire_count: (r.fire_count || 0) + 1, last_fired: newAlert.timestamp }
              : r
          )
        );

        if (!newAlert.acknowledged) this.unacknowledged.update(n => n + 1);
      });

    // The backend loads the rules after the interface has asked for them when the vault was
    // locked at start, and says so with this event.
    this.eventListeners
      .listenToAlertsCacheChanged()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadInitialData());

    this.eventListeners
      .listenToSystemSettingsChanged()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((payload: SettingsChangeEvent) => {
        if (
          (payload.category === '*' && payload.key === '*') ||
          payload.category.startsWith('alerts')
        ) {
          this.loadInitialData();
        }
      });
  }

  // ── Rules ──────────────────────────────────────────────────────────────

  async saveAlertRule(rule: AlertRule): Promise<AlertRule> {
    const savedRule = await this.invokeCommand<AlertRule>('save_alert_rule', { rule });
    this._rules.update(rules => {
      const idx = rules.findIndex(r => r.id === savedRule.id);
      if (idx > -1) {
        const next = [...rules];
        next[idx] = savedRule;
        return next;
      }
      return [...rules, savedRule];
    });
    return savedRule;
  }

  async deleteAlertRule(id: string): Promise<void> {
    await this.invokeCommand<void>('delete_alert_rule', { id });
    this._rules.update(rules => rules.filter(r => r.id !== id));
  }

  async toggleAlertRule(id: string, enabled: boolean): Promise<AlertRule> {
    const updated = await this.invokeCommand<AlertRule>('toggle_alert_rule', { id, enabled });
    this._rules.update(rules => rules.map(r => (r.id === updated.id ? updated : r)));
    return updated;
  }

  // ── Actions ────────────────────────────────────────────────────────────

  async saveAlertAction(action: AlertAction): Promise<AlertAction> {
    const savedAction = await this.invokeCommand<AlertAction>('save_alert_action', { action });
    this._actions.update(actions => {
      const idx = actions.findIndex(a => a.id === savedAction.id);
      if (idx > -1) {
        const next = [...actions];
        next[idx] = savedAction;
        return next;
      }
      return [...actions, savedAction];
    });
    return savedAction;
  }

  async deleteAlertAction(id: string): Promise<void> {
    await this.invokeCommand<void>('delete_alert_action', { id });
    this._actions.update(actions => actions.filter(a => a.id !== id));
  }

  async testAlertAction(id: string): Promise<void> {
    this.testingActionIds.update(set => new Set(set).add(id));
    try {
      await this.invokeCommand<boolean>('test_alert_action', { id });
    } finally {
      this.testingActionIds.update(set => {
        const next = new Set(set);
        next.delete(id);
        return next;
      });
    }
  }

  // ── History ────────────────────────────────────────────────────────────

  async acknowledgeAlert(id: string): Promise<void> {
    await this.invokeCommand<void>('acknowledge_alert', { id });
    this._history.update(h => h.map(a => (a.id === id ? { ...a, acknowledged: true } : a)));
    this.unacknowledged.update(n => Math.max(0, n - 1));
  }

  async acknowledgeAllAlerts(): Promise<void> {
    await this.invokeCommand<void>('acknowledge_all_alerts');
    this._history.update(h => h.map(a => ({ ...a, acknowledged: true })));
    this.unacknowledged.set(0);
  }

  async clearAlertHistory(): Promise<void> {
    await this.invokeCommand<void>('clear_alert_history');
    this._history.set([]);
    this.unacknowledged.set(0);
  }

  async getTemplateKeys(): Promise<string[]> {
    return this.invokeCommand<string[]>('get_alert_template_keys');
  }

  // ── Helpers ────────────────────────────────────────────────────────────

  getActionIcon(kind: AlertActionKind): string {
    switch (kind) {
      case 'os_toast':
        return 'desktop';
      case 'webhook':
        return 'link';
      case 'script':
        return 'terminal';
      case 'telegram':
        return 'telegram';
      case 'whatsapp':
        return 'whatsapp';
      case 'mqtt':
        return 'message';
      case 'email':
        return 'envelope';
      default:
        return 'bolt';
    }
  }
}
