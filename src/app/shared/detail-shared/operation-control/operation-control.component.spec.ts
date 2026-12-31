import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { JobReportKey, OperationControlConfig, PrimaryActionType } from '@app/types';
import { SystemInfoService } from 'src/app/services/infrastructure/system/system-info.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { OperationControlComponent } from './operation-control.component';

const config = (operationType: PrimaryActionType, extra = {}): OperationControlConfig => ({
  operationType,
  isActive: false,
  isLoading: false,
  tone: 'primary',
  pathConfig: {
    source: 'a:',
    destination: 'b:',
    canOpenSource: false,
    canOpenDestination: false,
  },
  actionLabel: 'start',
  actionIcon: 'play',
  ...extra,
});

describe('OperationControlComponent', () => {
  const getLocalDiskUsage = vi.fn();
  let fixture: ComponentFixture<OperationControlComponent>;

  const show = (
    operationType: PrimaryActionType,
    inputs: { reports?: JobReportKey[]; busy?: boolean; dryRun?: boolean } = {}
  ): HTMLElement => {
    fixture = TestBed.createComponent(OperationControlComponent);
    fixture.componentRef.setInput(
      'config',
      config(operationType, { isActive: inputs.busy ?? false })
    );
    fixture.componentRef.setInput('reports', inputs.reports ?? []);
    fixture.componentRef.setInput('dryRun', inputs.dryRun ?? false);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  };

  afterEach(() => vi.unstubAllGlobals());

  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
    TestBed.configureTestingModule({
      imports: [OperationControlComponent],
      providers: [
        provideTranslateService(),
        { provide: IconService, useValue: {} },
        { provide: BackendService, useValue: { isWindows: (): boolean => false } },
        {
          provide: FileSystemService,
          useValue: { openAction: (): object => ({ icon: 'folder', titleKey: 'open' }) },
        },
        { provide: SystemInfoService, useValue: { getLocalDiskUsage } },
      ],
    });
  });

  it('starts in the operation tone, and stops in warn while the operation runs', () => {
    const run = (el: HTMLElement): HTMLButtonElement =>
      el.querySelector('.control-action') as HTMLButtonElement;
    const started: string[] = [];
    const idle = run(show('sync'));
    fixture.componentInstance.startJob.subscribe(type => started.push(type));
    idle.click();
    expect(idle.dataset['tone']).toBe('primary');
    expect(started).toEqual(['sync']);

    const stopped: string[] = [];
    const busy = run(show('sync', { busy: true }));
    fixture.componentInstance.stopJob.subscribe(type => stopped.push(type));
    busy.click();
    expect(busy.dataset['tone']).toBe('warn');
    expect(stopped).toEqual(['sync']);
  });

  it('asks for the missing paths instead of starting without them', () => {
    show('serve');
    fixture.componentRef.setInput('config', config('serve', { needsSetup: true }));
    fixture.detectChanges();
    const started = vi.fn();
    const configured = vi.fn();
    fixture.componentInstance.startJob.subscribe(started);
    fixture.componentInstance.configure.subscribe(configured);
    fixture.nativeElement.querySelector('.control-action').click();
    expect(configured).toHaveBeenCalledOnce();
    expect(started).not.toHaveBeenCalled();
  });

  it('offers only the options an operation has', () => {
    const options = (type: PrimaryActionType): number =>
      show(type).querySelectorAll('.run-options app-setting-row').length;
    for (const type of ['sync', 'copy', 'move', 'bisync'] as const) expect(options(type)).toBe(2);
    expect(options('check')).toBe(1);
    expect(options('mount')).toBe(0);
  });

  it('says that a dry run changes nothing, and locks the options during a run', () => {
    const el = show('sync', { dryRun: true, busy: true });
    expect(el.querySelector('.run-options')?.textContent).toContain('dryRunHint');
    expect(el.querySelector('[role=switch]')?.getAttribute('aria-checked')).toBe('true');
    const options = Array.from(el.querySelectorAll<HTMLButtonElement>('.run-options button'));
    expect(options.every(option => option.disabled)).toBe(true);
  });

  it('saves the picked reports in rclone order when the menu closes', () => {
    const el = show('sync', { reports: ['combined'] });
    const saved: JobReportKey[][] = [];
    fixture.componentInstance.reportsChange.subscribe(reports => saved.push(reports));
    const items = (): HTMLButtonElement[] =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('.menu-item'));
    const toggleMenu = (): void => {
      el.querySelector<HTMLButtonElement>('.report-button')?.click();
      fixture.detectChanges();
    };

    toggleMenu();
    toggleMenu();
    expect(saved).toEqual([]);

    toggleMenu();
    items()[4].click();
    items()[2].click();
    fixture.detectChanges();
    expect(items()).not.toHaveLength(0);
    toggleMenu();
    expect(saved).toEqual([['combined', 'differ', 'match']]);
  });

  it('shows the size of a mount only while it is mounted', async () => {
    getLocalDiskUsage.mockResolvedValue({ used: 50, total: 100, free: 50 });
    const pathConfig = {
      source: 'a:',
      destination: '/mnt',
      canOpenSource: true,
      canOpenDestination: true,
    };
    show('mount');
    expect(getLocalDiskUsage).not.toHaveBeenCalled();
    fixture.componentRef.setInput('config', config('mount', { isActive: true, pathConfig }));
    await fixture.whenStable();
    expect(getLocalDiskUsage).toHaveBeenCalledExactlyOnceWith('/mnt');
    expect(fixture.nativeElement.querySelector('.disk-usage')?.title).toBe(
      'detailShared.diskUsage.mountHint'
    );
    fixture.componentRef.setInput('config', config('mount', { pathConfig }));
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.disk-usage')).toBeNull();
  });
});
