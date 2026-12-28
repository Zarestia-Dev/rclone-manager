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

describe('LogsModalComponent command output', () => {
  let fixture: ComponentFixture<LogsModalComponent>;
  const copy = vi.fn(() => true);
  const openInFiles = vi.fn();
  const data: { remoteName: string; jobid?: number } = { remoteName: 'crypt' };
  let local: boolean;

  beforeEach(async () => {
    copy.mockClear();
    openInFiles.mockReset().mockResolvedValue(undefined);
    delete data.jobid;
    local = true;
    await TestBed.configureTestingModule({
      imports: [LogsModalComponent],
      providers: [
        provideTranslateService(),
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: { close: vi.fn() } },
        { provide: LoggingService, useValue: { getRemoteLogs: vi.fn().mockResolvedValue([]) } },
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
        { provide: NotificationService, useValue: { showSuccess: vi.fn(), showError: vi.fn() } },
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
    vi.spyOn(fixture.componentInstance, 'scrollToBottom').mockImplementation(() => undefined);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function show(context: RemoteLogEntry['context']): HTMLElement {
    const log: RemoteLogEntry = {
      timestamp: '2026-10-20T07:28:39+03:00',
      level: 'info',
      message: 'Job finished',
      context,
    };
    fixture.componentInstance.logs.set([log]);
    fixture.componentInstance.toggleDetails(log);
    fixture.detectChanges();
    return fixture.nativeElement;
  }

  it('shows only the entries of one job until all are asked for', async () => {
    data.jobid = 42;
    await open();
    const entry = (jobid: number, timestamp: string): RemoteLogEntry => ({
      timestamp,
      level: 'info',
      message: `sync started with ID ${jobid}`,
      context: { jobid },
    });
    fixture.componentInstance.logs.set([
      entry(42, '2026-10-20T07:28:39+03:00'),
      entry(421, '2026-10-20T07:28:40+03:00'),
    ]);
    fixture.detectChanges();
    const messages = (): (string | undefined)[] =>
      [...fixture.nativeElement.querySelectorAll('.log-entry .message')].map(e =>
        e.textContent?.trim()
      );
    expect(messages()).toEqual(['sync started with ID 42']);

    const focus = vi.spyOn(fixture.nativeElement.querySelector('input'), 'focus');
    fixture.nativeElement.querySelector('.action-controls [appPill]').click();
    fixture.detectChanges();
    expect(messages()).toHaveLength(2);
    // The button is gone, so focus moves on instead of falling back to the page.
    expect(focus).toHaveBeenCalledOnce();
    expect(fixture.nativeElement.querySelector('.action-controls [appPill]')).toBeNull();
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

  it('renders command failure and multiline output independently of RC success', () => {
    const text = 'INFO: Checking\n\nNOTICE: local path is not a crypt remote\n';
    const element = show({
      status: { success: true, error: '', output: { error: true, result: text } },
    });
    expect(element.querySelector('[appPill][data-tone="warn"]')).not.toBeNull();
    expect(element.querySelector('.code-block')?.textContent).toBe(text);
    expect(element.querySelector('details')?.open).toBe(false);
    expect(element.querySelector('details pre')?.textContent).toContain('"success": true');
    element.querySelector<HTMLButtonElement>('.detail-block button')?.click();
    expect(copy).toHaveBeenCalledWith(text);
  });

  it('escapes output markup while preserving terminal text', () => {
    const element = show({ output: { result: '<img src=x onerror=alert(1)>\nOK', error: false } });
    expect(element.querySelector('.code-block img')).toBeNull();
    expect(element.querySelector('.code-block')?.textContent).toBe(
      '<img src=x onerror=alert(1)>\nOK'
    );
    expect(element.querySelector('[appPill][data-tone="warn"]')).toBeNull();
  });

  it('keeps ordinary log context visible when there is no command output', () => {
    const element = show({ job_id: 2387, arguments: { command: 'cryptcheck' } });
    expect(element.querySelector('details')?.open).toBe(true);
    expect(element.querySelector('details pre')?.textContent).toContain('cryptcheck');
    expect(element.querySelector('.detail-block button')).toBeNull();
  });
});
