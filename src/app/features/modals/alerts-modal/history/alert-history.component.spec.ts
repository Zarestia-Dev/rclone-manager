import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { describe, expect, it } from 'vitest';
import { AlertRecord, AlertSeverity } from '@app/types';
import { AlertService } from 'src/app/services/alerts/alert.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { AlertHistoryComponent } from './alert-history.component';

describe('AlertHistoryComponent', () => {
  const record = (fields: Partial<AlertRecord>): AlertRecord => ({
    id: 'a',
    rule_id: 'r',
    rule_name: 'Failures',
    event_kind: 'job',
    severity: 'high',
    title: 'Copy failed',
    body: 'No space left',
    origin: 'dashboard',
    timestamp: '2026-12-24T07:00:00Z',
    action_results: [],
    acknowledged: false,
    ...fields,
  });

  function render(record?: AlertRecord, severity?: AlertSeverity): HTMLElement {
    TestBed.configureTestingModule({
      imports: [AlertHistoryComponent, MatIconTestingModule],
      providers: [
        provideTranslateService(),
        {
          provide: AlertService,
          useValue: {
            history: signal(record ? [record] : []),
            filter: signal({ limit: 100, severity }),
            isLoading: signal(false),
            unacknowledged: signal(1),
          },
        },
        {
          provide: BackendTranslationService,
          useValue: { translateBackendMessage: (text: string): string => `<${text}>` },
        },
        { provide: NotificationService, useValue: {} },
      ],
    });
    const fixture = TestBed.createComponent(AlertHistoryComponent);
    fixture.detectChanges();
    return fixture.nativeElement;
  }

  /** The pills under an alert; the first one names the event. */
  const pillsOf = (element: HTMLElement): HTMLElement[] => [
    ...element.querySelectorAll<HTMLElement>('.pills > .app-pill'),
  ];
  const contextOf = (element: HTMLElement): (string | undefined)[] =>
    pillsOf(element)
      .slice(1)
      .map(e => e.textContent?.trim());

  it('says which actions delivered the alert, and which could not and why', () => {
    const element = render(
      record({
        action_results: [
          { action_id: '1', action_name: 'Phone', action_kind: 'webhook', success: true },
          { action_id: '2', action_name: 'Mail', action_kind: 'email', success: false, error: 'E' },
        ].map(result => ({ ...result, duration_ms: 1 })) as AlertRecord['action_results'],
      })
    );
    const errors = [...element.querySelectorAll('.error-entry')].map(e => e.textContent?.trim());
    expect(errors).toEqual(['Mail: <E>']);
    expect(contextOf(element)).toEqual(['Failures', 'Phone']);
  });

  it('lists what the alert is about, without empty entries', () => {
    const element = render(
      record({ remote: 'gdrive', backend: 'Local', workflow: { id: 'w', name: 'Nightly' } })
    );
    expect(contextOf(element)).toEqual(['Failures', 'gdrive', 'Local', 'Nightly']);
  });

  it('says that nothing matches the chosen severity, not that there is no history', () => {
    expect(render().textContent).toContain('alerts.noHistory');
    TestBed.resetTestingModule();
    const filtered = render(undefined, 'critical').textContent;
    expect(filtered).toContain('shared.search.title');
    expect(filtered).not.toContain('alerts.noHistory');
  });

  it('offers to acknowledge only an alert that is not acknowledged yet', () => {
    const button = '.card-row-item button';
    expect(render(record({})).querySelector(button)).not.toBeNull();
    TestBed.resetTestingModule();
    expect(render(record({ acknowledged: true })).querySelector(button)).toBeNull();
  });

  it.each([
    ['job', 'copyurl', 'notification.jobTypes.copyurl', 'accent'],
    ['job', 'mkdir', 'notification.jobTypes.mkdir', 'dim'],
    ['automation', 'Bisync', 'notification.jobTypes.bisync', 'purple'],
    ['serve', 'webdav', 'webdav', 'dim'],
  ] as const)('names the operation of a %s event: %s', (event_kind, operation, name, tone) => {
    const [pill] = pillsOf(render(record({ event_kind, operation })));
    expect(pill?.textContent?.trim()).toBe(name);
    expect(pill?.getAttribute('data-tone')).toBe(tone);
  });
});
