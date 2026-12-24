import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { describe, expect, it, vi } from 'vitest';
import { AlertService } from 'src/app/services/alerts/alert.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { AlertActionsComponent } from './alert-actions.component';

describe('AlertActionsComponent', () => {
  const action = { id: 'phone', name: 'My phone', kind: 'webhook', enabled: true };

  it('says when an action is used by no rule, and leads to the rules', () => {
    const actions = signal([{ ...action, id: 'os', kind: 'os_toast' }, action]);
    const rules = signal([{ action_ids: ['os'] }]);
    const seen = signal<ReadonlySet<string>>(new Set());
    const markSeen = (id: string): void => seen.update(ids => new Set(ids).add(id));
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        { provide: TiaTipsService, useValue: { seen, markSeen } },
        {
          provide: AlertService,
          useValue: {
            actions,
            rules,
            isLoading: signal(false),
            testingActionIds: signal(new Set()),
            getActionIcon: (): string => 'bolt',
          },
        },
        { provide: AppSettingsService, useValue: { isMascotShown: signal(false) } },
        { provide: NotificationService, useValue: {} },
        { provide: MatDialog, useValue: {} },
      ],
    });
    const fixture = TestBed.createComponent(AlertActionsComponent);
    const openRules = vi.fn();
    fixture.componentInstance.openRules.subscribe(openRules);
    fixture.detectChanges();
    const hint = (): HTMLElement | null => fixture.nativeElement.querySelector('app-tia-says');
    expect(fixture.componentInstance.unusedAction()?.id).toBe('phone');
    hint()?.querySelector('button')?.click();
    expect(openRules).toHaveBeenCalledOnce();

    actions.update(([os, phone]) => [os, { ...phone, enabled: false }]);
    fixture.detectChanges();
    expect(hint()).toBeNull();

    actions.set([action]);
    rules.set([{ action_ids: ['phone'] }]);
    fixture.detectChanges();
    expect(hint()).toBeNull();

    // Closed, it stays away for this action but not for another one.
    rules.set([]);
    fixture.detectChanges();
    hint()?.querySelectorAll('button')[1].click();
    fixture.detectChanges();
    expect(hint()).toBeNull();
    actions.update(all => [...all, { ...action, id: 'tablet' }]);
    fixture.detectChanges();
    expect(fixture.componentInstance.unusedAction()?.id).toBe('tablet');
    expect(hint()).not.toBeNull();
  });
});
