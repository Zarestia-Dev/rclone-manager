import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { signal, WritableSignal } from '@angular/core';
import { AutomationsOverviewPanelComponent } from './automations-overview-panel.component';
import { Automation } from '@app/types';
import { AutomationService } from 'src/app/services/operations/automation.service';
import { OriginFilterService } from 'src/app/services/ui/state/origin-filter.service';
import { NavigationDispatcherService } from 'src/app/services/ui/navigation-dispatcher.service';

describe('AutomationsOverviewPanelComponent', () => {
  let component: AutomationsOverviewPanelComponent;
  let fixture: ComponentFixture<AutomationsOverviewPanelComponent>;
  const navigateToAutomation = vi.fn();

  // The chips choose the filter, and only while they are shown.
  const chooseFilter = (filter: string): void => {
    fixture.componentRef.setInput('showFilterChips', true);
    TestBed.inject(OriginFilterService).set('automations', filter);
  };

  const mockAutomations = [
    {
      id: 'auto-1',
      profileName: 'Flow Sync',
      remoteName: 'drive:',
      automationType: 'sync',
      status: 'enabled',
      args: { source: 'workflow', srcPaths: [], dstPaths: [] },
    },
    {
      id: 'auto-2',
      profileName: 'Quick Run Backup',
      remoteName: 's3:',
      automationType: 'backup',
      status: 'enabled',
      args: { source: 'quickrun', srcPaths: [], dstPaths: [] },
    },
    {
      id: 'auto-3',
      profileName: 'Dashboard Auto',
      remoteName: 'dropbox:',
      automationType: 'copy',
      status: 'disabled',
      args: { srcPaths: [], dstPaths: [] },
    },
  ] as unknown as Automation[];

  beforeEach(async () => {
    localStorage.removeItem('rcman.overview.originFilters');
    const mockAutomationService = {
      automations: signal(mockAutomations),
    };

    await TestBed.configureTestingModule({
      imports: [AutomationsOverviewPanelComponent],
      providers: [
        provideTranslateService(),
        { provide: AutomationService, useValue: mockAutomationService },
        { provide: NavigationDispatcherService, useValue: { navigateToAutomation } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AutomationsOverviewPanelComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('opens the owner of the automation whose card is clicked', () => {
    fixture.componentRef.setInput('expanded', true);
    fixture.detectChanges();
    const cards = fixture.nativeElement.querySelectorAll('app-automation-card');
    cards[1].click();
    expect(navigateToAutomation).toHaveBeenCalledWith(mockAutomations[1]);
  });

  it('counts everything in the header when a chip hides all of it, and says so', () => {
    chooseFilter('update');
    fixture.detectChanges();
    expect(component.totalCount()).toBeGreaterThan(0);
    expect(component.hiddenCount()).toBe(component.totalCount());
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('mat-panel-description')?.textContent).not.toContain('noScheduled');
    expect(el.querySelector('.empty-state')?.textContent).toContain(
      'generalOverview.originFilter.empty'
    );
  });

  it('filters automations by workflow origin correctly', () => {
    expect(component.allAutomations().length).toBe(3);

    chooseFilter('workflow');
    fixture.detectChanges();
    expect(component.allAutomations().length).toBe(1);
    expect(component.allAutomations()[0].id).toBe('auto-1');
  });

  it('filters automations by quickrun origin correctly', () => {
    chooseFilter('quickrun');
    fixture.detectChanges();
    expect(component.allAutomations().length).toBe(1);
    expect(component.allAutomations()[0].id).toBe('auto-2');
  });

  it('filters automations by dashboard origin correctly', () => {
    chooseFilter('dashboard');
    fixture.detectChanges();
    expect(component.allAutomations().length).toBe(1);
    expect(component.allAutomations()[0].id).toBe('auto-3');
  });

  it('only offers filters represented by automations', () => {
    fixture.componentRef.setInput('showFilterChips', true);
    fixture.detectChanges();
    expect(component.availableOrigins()).toEqual(['workflow', 'quickrun', 'dashboard']);

    const automations = TestBed.inject(AutomationService).automations as WritableSignal<
      Automation[]
    >;
    automations.set([mockAutomations[0]]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-origin-filter-bar')).toBeNull();
    expect(component.selectedOriginFilter()).toBe('all');
  });

  it('counts as active everything that is turned on', () => {
    const automations = TestBed.inject(AutomationService).automations as WritableSignal<
      Automation[]
    >;
    const make = (id: string, status: Automation['status'], autoStart = false): Automation => ({
      ...mockAutomations[0],
      id,
      status,
      autoStart,
    });
    automations.set([
      make('schedule', 'enabled'),
      // Started with the app and done: it is on, and starts again the next time.
      make('started', 'enabled', true),
      make('running', 'running'),
      // A failed run does not turn the automation off.
      make('failed', 'failed'),
      make('off', 'disabled'),
      make('turning-off', 'stopping'),
    ]);
    expect(component.activeCount()).toBe(4);
    expect(component.totalCount()).toBe(6);
  });
});
