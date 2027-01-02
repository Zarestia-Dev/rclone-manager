import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { Clipboard } from '@angular/cdk/clipboard';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconRegistry } from '@angular/material/icon';
import { provideTranslateService } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { LoggingService } from '../../../../services/infrastructure/platform/logging.service';
import { DebugService } from '../../../../services/infrastructure/system/debug.service';
import { BackendService } from '../../../../services/infrastructure/system/backend.service';
import { FileSystemService } from '../../../../services/operations/file-system.service';
import { NotificationService } from '../../../../services/ui/notification.service';
import { OpenAction, RemoteLogEntry } from '@app/types';
import { LogsModalComponent } from './logs-modal.component';

describe('LogsModalComponent', () => {
  let fixture: ComponentFixture<LogsModalComponent>;
  const copy = vi.fn(() => true);
  const openInFiles = vi.fn();
  const getRemoteLogs = vi.fn();
  const clearRemoteLogs = vi.fn();
  const confirmModal = vi.fn();
  const data: { remoteName: string; jobid?: number; executeId?: string } = { remoteName: 'crypt' };
  let local: boolean;

  beforeEach(async () => {
    copy.mockClear();
    openInFiles.mockReset().mockResolvedValue(undefined);
    getRemoteLogs.mockReset().mockResolvedValue([]);
    clearRemoteLogs.mockReset().mockResolvedValue(undefined);
    confirmModal.mockReset().mockResolvedValue(true);
    delete data.jobid;
    delete data.executeId;
    local = true;
    await TestBed.configureTestingModule({
      imports: [LogsModalComponent],
      providers: [
        provideTranslateService(),
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: { close: vi.fn() } },
        { provide: LoggingService, useValue: { getRemoteLogs, clearRemoteLogs } },
        { provide: Clipboard, useValue: { copy } },
        {
          provide: DebugService,
          useValue: { getDebugInfo: vi.fn().mockResolvedValue({ logsDir: '/cache/logs' }) },
        },
        { provide: BackendService, useValue: { isLocalBackend: (): boolean => local } },
        {
          provide: FileSystemService,
          useValue: {
            openInFiles,
            openAction: (): OpenAction => ({ icon: 'folder', titleKey: 'manager' }),
          },
        },
        {
          provide: NotificationService,
          useValue: { showSuccess: vi.fn(), showError: vi.fn(), confirmModal },
        },
        {
          provide: MatIconRegistry,
          useValue: {
            getNamedSvgIcon: (): Observable<SVGElement> =>
              of(document.createElementNS('http://www.w3.org/2000/svg', 'svg')),
          },
        },
      ],
    }).compileComponents();
    await open();
  });

  async function open(): Promise<void> {
    fixture = TestBed.createComponent(LogsModalComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const element = (): HTMLElement => fixture.nativeElement;
  const messages = (): (string | undefined)[] =>
    [...element().querySelectorAll('.message')].map(e => e.textContent?.trim());

  async function show(...logs: Partial<RemoteLogEntry>[]): Promise<void> {
    getRemoteLogs.mockResolvedValue(
      logs.map((log, i) => ({
        timestamp: `2026-10-20T07:28:39.00${i}+03:00`,
        level: 'info',
        message: 'Job finished',
        ...log,
      }))
    );
    await open();
  }

  async function openFirst(context: RemoteLogEntry['context']): Promise<void> {
    await show({ context });
    element().querySelector<HTMLButtonElement>('.log-header')?.click();
    fixture.detectChanges();
  }

  it('shows only the entries of one job until all are asked for', async () => {
    data.jobid = 42;
    await show(
      { message: 'sync Job 42 started', context: { jobid: 42 } },
      { message: 'sync Job 421 started', context: { jobid: 421 } }
    );
    expect(messages()).toEqual(['sync Job 42 started']);

    const focus = vi.spyOn(element().querySelector('input') as HTMLInputElement, 'focus');
    const jobPill = (): HTMLButtonElement | null =>
      element().querySelector('.filters [appPill][tone="accent"]');
    jobPill()?.click();
    fixture.detectChanges();
    expect(messages()).toHaveLength(2);
    // The button is gone, so focus moves on instead of falling back to the page.
    expect(focus).toHaveBeenCalledOnce();
    expect(jobPill()).toBeNull();
  });

  it('draws the newest entries first and the older ones on the way up', async () => {
    await show(...Array.from({ length: 450 }, (_, i) => ({ message: `entry ${i}` })));
    expect(messages().length).toBe(200);
    expect(messages().at(-1)).toBe('entry 449');

    const scroller = element().querySelector('.log-scroller');
    for (const count of [400, 450, 450]) {
      scroller?.dispatchEvent(new Event('scroll'));
      fixture.detectChanges();
      expect(messages().length).toBe(count);
    }
    expect(messages()[0]).toBe('entry 0');
  });

  it('leaves out a job of an earlier engine run that had the same number', async () => {
    data.jobid = 42;
    data.executeId = 'new';
    await show(
      { message: 'old run', context: { jobid: 42, executeId: 'old' } },
      { message: 'new run', context: { jobid: 42, executeId: 'new' } },
      { message: 'own job', context: { jobid: 42 } }
    );
    expect(messages()).toEqual(['new run', 'own job']);
  });

  it('filters by errors and by the text on screen, details included', async () => {
    await show(
      { message: 'copied' },
      { message: 'failed', level: 'error', context: { path: 'Invoices' } }
    );
    fixture.componentInstance.errorsOnly.set(true);
    fixture.detectChanges();
    expect(messages()).toEqual(['failed']);

    fixture.componentInstance.errorsOnly.set(false);
    fixture.componentInstance.searchText.set('invoices');
    fixture.detectChanges();
    expect(messages()).toEqual(['failed']);

    fixture.componentInstance.searchText.set('nowhere');
    fixture.detectChanges();
    expect(element().querySelector('.empty-state')?.textContent).toContain('noLogsFound');
  });

  it('counts the errors among the entries the search leaves', async () => {
    const count = (): string | undefined =>
      element().querySelector('.filters .count')?.textContent?.trim();
    await show(
      { message: 'a failed', level: 'error' },
      { message: 'b failed', level: 'error' },
      {}
    );
    expect(count()).toBe('2');
    fixture.componentInstance.searchText.set('a failed');
    fixture.detectChanges();
    expect(count()).toBe('1');
    fixture.componentInstance.searchText.set('finished');
    fixture.detectChanges();
    expect(count()).toBeUndefined();
  });

  it('names a day where it starts, but not when everything is from today', async () => {
    const days = (): number => element().querySelectorAll('.day').length;
    const today = new Date().toISOString();
    await show({ timestamp: today }, { timestamp: today, message: 'next' });
    expect(days()).toBe(0);
    await show({}, { message: 'same day' }, { timestamp: today });
    expect(days()).toBe(2);
  });

  it('offers the way to the end only to someone further up', async () => {
    const button = (): HTMLButtonElement | null => element().querySelector('.to-end');
    await show({});
    expect(button()).toBeNull();
    const area = element().querySelector('.log-scroller') as HTMLElement;
    Object.defineProperty(area, 'scrollHeight', { value: 500 });
    area.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    expect(button()).not.toBeNull();
  });

  it('keeps the log when clearing is not confirmed', async () => {
    confirmModal.mockResolvedValue(false);
    await show({});
    await fixture.componentInstance.clearLogs();
    expect(clearRemoteLogs).not.toHaveBeenCalled();
    expect(messages()).toHaveLength(1);
  });

  it('tells an empty log from a filter that matches nothing', async () => {
    expect(element().querySelector('.empty-state')?.textContent).toContain('modals.logs.empty');
    await show({});
    element().querySelector<HTMLButtonElement>('.warn-btn')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(clearRemoteLogs).toHaveBeenCalledExactlyOnceWith('crypt');
    expect(element().querySelector('.empty-state')?.textContent).toContain('modals.logs.empty');
  });

  it('keeps the list and its open entry through a refresh', async () => {
    await openFirst({ jobid: 1 });
    const row = element().querySelector('app-log-entry');
    const refreshing = fixture.componentInstance.loadLogs();
    fixture.detectChanges();
    expect(element().querySelector('app-log-entry')).toBe(row);
    await refreshing;
    fixture.detectChanges();
    expect(element().querySelector('app-log-entry')).toBe(row);
    expect(element().querySelector('.log-body')).not.toBeNull();
  });

  it('opens the logs folder, but not for a remote engine, whose log is elsewhere', async () => {
    const button = (): HTMLButtonElement | null =>
      fixture.nativeElement.querySelector('[title$="/cache/logs"]');
    button()?.click();
    expect(openInFiles).toHaveBeenCalledExactlyOnceWith('/cache/logs');

    local = false;
    await open();
    expect(button()).toBeNull();
  });

  it('shows multiline command output above the raw details', async () => {
    const text = 'INFO: Checking\n\nNOTICE: local path is not a crypt remote\n';
    await openFirst({
      status: { success: true, error: '', output: { error: true, result: text } },
    });
    expect(element().querySelector('.code-block')?.textContent).toBe(text);
    expect(element().querySelector('details')?.open).toBe(false);
    expect(element().querySelector('details pre')?.textContent).toContain('"success": true');
    element().querySelector<HTMLButtonElement>('.detail-block button')?.click();
    expect(copy).toHaveBeenCalledWith(text);
  });

  it('escapes output markup while preserving terminal text', async () => {
    const text = '<img src=x onerror=alert(1)>\nOK';
    await openFirst({ status: { output: { result: text } } });
    expect(element().querySelector('.code-block img')).toBeNull();
    expect(element().querySelector('.code-block')?.textContent).toBe(text);
  });

  it('opens the details when there is no command output', async () => {
    await openFirst({ jobid: 2387, arguments: { command: 'cryptcheck' } });
    expect(element().querySelector('details')?.open).toBe(true);
    expect(element().querySelector('details pre')?.textContent).toContain('cryptcheck');
    expect(element().querySelector('.detail-block button')).toBeNull();
  });

  it('copies an entry with its details and without colour codes', async () => {
    await show({
      level: 'error',
      message: 'failed',
      context: { status: { output: { result: '\u001b[1;31mERROR\u001b[0m: no' } } },
    });
    element().querySelector<HTMLButtonElement>('.log-line > .action-button')?.click();
    expect(copy).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^\[2026-.*\] \[ERROR\] failed\n\nOutput:\nERROR: no\n\nDetails:/)
    );
  });
});
