import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { describe, expect, it } from 'vitest';
import { AlertAction, AlertRule } from '@app/types';
import { AlertService } from 'src/app/services/alerts/alert.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { AlertRulesComponent } from './alert-rules.component';

describe('AlertRulesComponent', () => {
  function pillsOf(column: 'filters' | 'triggers', fields: Partial<AlertRule>): string[] {
    const rule: AlertRule = {
      id: 'r',
      name: 'Rule',
      enabled: true,
      severity_min: 'info',
      event_filter: [],
      stage_filter: [],
      remote_filter: [],
      backend_filter: [],
      profile_filter: [],
      workflow_filter: [],
      origin_filter: [],
      action_ids: [],
      cooldown_secs: 0,
      created_at: '2026-12-24T07:00:00Z',
      fire_count: 0,
      auto_acknowledge: false,
      ...fields,
    };
    const actions = [
      { id: '1', name: 'Phone', kind: 'webhook' },
      { id: '2', name: 'Office', kind: 'webhook' },
    ] as AlertAction[];
    TestBed.configureTestingModule({
      imports: [AlertRulesComponent, MatIconTestingModule],
      providers: [
        provideTranslateService(),
        {
          provide: AlertService,
          useValue: {
            rules: signal([rule]),
            isLoading: signal(false),
            actionsMap: signal(new Map(actions.map(action => [action.id, action]))),
            getActionIcon: (): string => 'link',
          },
        },
        { provide: NotificationService, useValue: {} },
        { provide: MatDialog, useValue: {} },
      ],
    });
    const fixture = TestBed.createComponent(AlertRulesComponent);
    fixture.detectChanges();
    // The severity and the filters, an arrow, and then the actions.
    const parts = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.pills > *')];
    const arrow = parts.findIndex(e => e.matches('mat-icon'));
    return (column === 'filters' ? parts.slice(1, arrow) : parts.slice(arrow + 1)).map(
      e => e.textContent?.trim() ?? ''
    );
  }

  it('shows each filter, and how many workflows it is limited to', () => {
    expect(
      pillsOf('filters', {
        event_filter: ['mount'],
        stage_filter: ['failed'],
        origin_filter: ['automation'],
        remote_filter: ['gdrive'],
        workflow_filter: ['a', 'b'],
      })
    ).toEqual([
      'alerts.events.mount',
      'alerts.stages.failed',
      'alerts.origins.automation',
      '2',
      'gdrive',
    ]);
  });

  it('says that a rule without filters takes every event', () => {
    expect(pillsOf('filters', {})).toEqual(['alerts.rule.allEvents']);
  });

  it('says so when every action of a rule was deleted', () => {
    expect(pillsOf('triggers', { action_ids: ['deleted'] })).toEqual([
      'alerts.rule.actionRequired',
    ]);
  });

  it('names the actions, so that two of one kind can be told apart', () => {
    expect(pillsOf('triggers', { action_ids: ['1', '2', 'deleted'] })).toEqual(['Phone', 'Office']);
  });
});
