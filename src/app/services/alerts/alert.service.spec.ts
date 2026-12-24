import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AlertAction, AlertRule, SettingsChangeEvent } from '@app/types';
import { ApiClientService } from '../infrastructure/platform/api-client.service';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';
import { AlertService } from './alert.service';

describe('AlertService loading', () => {
  let service: AlertService;
  let cacheChanged: Subject<string>;
  let settingsChanged: Subject<SettingsChangeEvent>;
  let rules: AlertRule[];
  let invoke: ReturnType<typeof vi.fn>;

  const rule = (id: string, name: string): AlertRule => ({
    id,
    name,
    enabled: true,
    event_filter: [],
    stage_filter: ['failed', 'notice'],
    severity_min: 'info',
    remote_filter: [],
    backend_filter: [],
    profile_filter: [],
    origin_filter: [],
    workflow_filter: [],
    action_ids: ['default-os-toast'],
    cooldown_secs: 0,
    created_at: '2026-11-30T00:00:00Z',
    fire_count: 0,
    auto_acknowledge: true,
  });

  /** Answers like the backend: the rules are whatever its cache holds when asked. */
  const answer = (command: string): unknown =>
    ({
      get_alert_rules: rules,
      get_alert_actions: [] as AlertAction[],
      get_alert_history: { items: [], unacknowledged: 0 },
    })[command];

  beforeEach(() => {
    cacheChanged = new Subject();
    settingsChanged = new Subject();
    // The cache is still empty when the interface opens right after a vault unlock.
    rules = [];
    invoke = vi.fn((command: string) => Promise.resolve(answer(command)));
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        { provide: ApiClientService, useValue: { invoke } },
        {
          provide: EventListenersService,
          useValue: {
            listenToAlertFired: (): Subject<never> => new Subject(),
            listenToAlertsCacheChanged: (): Subject<string> => cacheChanged,
            listenToSystemSettingsChanged: (): Subject<SettingsChangeEvent> => settingsChanged,
          },
        },
      ],
    });
    service = TestBed.inject(AlertService);
  });

  afterEach(() => vi.restoreAllMocks());

  it('shows the rules the backend loads after the interface asked for them', async () => {
    await vi.waitFor(() => expect(service.isLoading()).toBe(false));
    expect(service.rules()).toEqual([]);

    rules = [rule('ğüş-旅行', 'Ärger "quoted"'), rule('default-rule', 'Problems & Updates')];
    cacheChanged.next('cache_updated');

    await vi.waitFor(() => expect(service.rules()).toEqual(rules));
  });

  it('keeps the rules in the same order whatever order the backend sends them in', async () => {
    const [a, b, twin] = [rule('2', 'Backup'), rule('1', 'Sync'), rule('3', 'Backup')];

    for (const sent of [
      [b, twin, a],
      [a, b, twin],
      [twin, a, b],
    ]) {
      rules = sent;
      cacheChanged.next('cache_updated');
      await vi.waitFor(() => expect(service.rules()).toEqual([a, twin, b]));
    }
  });
});
