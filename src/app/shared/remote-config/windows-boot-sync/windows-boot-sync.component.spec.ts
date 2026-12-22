import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventListenersService } from 'src/app/services/infrastructure/system/event-listeners.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { WindowsBootSyncService } from 'src/app/services/operations/windows-boot-sync.service';
import { WindowsBootSyncComponent } from './windows-boot-sync.component';

describe(WindowsBootSyncComponent.name, () => {
  const status = vi.fn();
  const prepare = vi.fn();
  const forget = vi.fn();
  const reapprove = vi.fn();
  const selectFile = vi.fn();
  const backendName = signal('Local');
  const service = { status, prepare, forget, reapprove, backendName, canConfigure: true };
  let engineStatus: Subject<{ status: string }>;
  let remoteSettings: Subject<string>;

  beforeEach(() => {
    vi.resetAllMocks();
    backendName.set('Local');
    service.canConfigure = true;
    engineStatus = new Subject();
    remoteSettings = new Subject();
    TestBed.configureTestingModule({
      imports: [WindowsBootSyncComponent],
      providers: [
        provideTranslateService(),
        {
          provide: EventListenersService,
          useValue: {
            listenToEngineStatus: (): Subject<{ status: string }> => engineStatus,
            listenToRemoteSettingsChanged: (): Subject<string> => remoteSettings,
          },
        },
        {
          provide: WindowsBootSyncService,
          useValue: service,
        },
        { provide: FileSystemService, useValue: { selectFile } },
      ],
    });
  });

  async function render(): Promise<ComponentFixture<WindowsBootSyncComponent>> {
    const fixture = TestBed.createComponent(WindowsBootSyncComponent);
    fixture.componentRef.setInput('remote', 'Archive');
    fixture.componentRef.setInput('profile', 'Documents');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('only reads status on open and hides controls on an unsupported backend', async () => {
    status.mockResolvedValue({
      supported: false,
      prepared: false,
      taskPath: null,
      taskResult: null,
    });
    const fixture = await render();
    expect(status).toHaveBeenCalledWith({
      remote: 'Archive',
      profile: 'Documents',
      backend: 'Local',
    });
    expect(fixture.nativeElement.querySelector('button')).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
    expect(forget).not.toHaveBeenCalled();
  });

  it('shows remediation when Windows denies batch logon before the worker starts', async () => {
    status.mockResolvedValue({
      supported: true,
      prepared: true,
      taskPath: 'C:\\Fixture\\task.xml',
      taskResult: -2147023511,
    });
    const fixture = await render();
    const banner: HTMLElement | null = fixture.nativeElement.querySelector('app-alert-banner');
    expect(banner?.getAttribute('role')).toBe('alert');
    expect(banner?.textContent).toContain('wizards.bootSync.lastRun');
    expect(banner?.textContent).toContain('wizards.bootSync.batchLogonDenied');
    expect(prepare).not.toHaveBeenCalled();
  });

  it('displays the expected task values and warns when the registered task differs', async () => {
    status.mockResolvedValue({
      supported: true,
      prepared: true,
      taskPath: 'C:\\Fixture\\task.xml',
      taskState: 'mismatch',
      taskDetails: {
        accountSid: 'S-1-5-21-1-2-3-1000',
        command: 'C:\\Trusted Install\\app.exe',
        arguments: '--run-windows-boot-sync "C:\\Fixture"',
        bootDelaySecs: 60,
      },
    });
    const fixture = await render();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('input')).toBeNull();
    expect(
      Array.from(host.querySelectorAll('.task-value code'), code => code.textContent?.trim())
    ).toEqual([
      'C:\\Fixture\\task.xml',
      'S-1-5-21-1-2-3-1000',
      'C:\\Trusted Install\\app.exe',
      '--run-windows-boot-sync "C:\\Fixture"',
    ]);
    expect(host.querySelector('app-alert-banner[role=alert]')?.textContent).toContain(
      'wizards.bootSync.taskMismatch'
    );
    expect(host.textContent).toContain('wizards.bootSync.taskPolicy');
    expect(host.textContent).not.toContain('wizards.bootSync.reapprove');
  });

  it('keeps the form open after a failed password and clears it after success', async () => {
    status.mockResolvedValue({ supported: true, prepared: false });
    prepare.mockRejectedValueOnce(new Error('Wrong password')).mockResolvedValueOnce('task.xml');
    const fixture = await render();
    const host: HTMLElement = fixture.nativeElement;
    const button = (key: string): HTMLButtonElement => {
      const match = Array.from(host.querySelectorAll('button')).find(node =>
        node.textContent.includes(key)
      );
      if (!match) throw new Error(`Missing setup button ${key}`);
      return match;
    };
    button('wizards.bootSync.configure').click();
    fixture.detectChanges();
    expect(host.textContent).toContain('wizards.bootSync.verifyRemoteTargets');
    const [path, password] = host.querySelectorAll('input');
    for (const [input, value] of [
      [path, 'C:\\Fixture\\rclone.conf'],
      [password, 'test input'],
    ] as const) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    button('wizards.bootSync.approve').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(password.value).toBe('test input');
    button('wizards.bootSync.approve').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.querySelector('input[type=password]')).toBeNull();
    expect(prepare).toHaveBeenCalledTimes(2);
  });

  it('updates current approval on rclone readiness or profile changes while keeping the last result', async () => {
    const result = {
      supported: true,
      prepared: true,
      taskState: 'matching',
      taskResult: 0,
    };
    status
      .mockResolvedValueOnce({ ...result, approvalState: 'current' })
      .mockResolvedValue({ ...result, approvalState: 'reapprovalRequired' });
    const fixture = await render();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('.status-lines')?.textContent).toContain(
      'wizards.bootSync.approvalCurrent'
    );
    remoteSettings.next('Another remote');
    expect(status).toHaveBeenCalledTimes(1);
    engineStatus.next({ status: 'ready' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.querySelector('app-alert-banner')?.textContent).toContain(
      'wizards.bootSync.needsApproval'
    );
    expect(host.textContent).toContain('wizards.bootSync.lastRun');
    expect(host.textContent).toContain('wizards.bootSync.completed');
    remoteSettings.next('Archive');
    expect(status).toHaveBeenCalledTimes(3);
    expect(reapprove).not.toHaveBeenCalled();
  });

  it('handles a failed clear approval without refreshing and re-enables the controls', async () => {
    status.mockResolvedValue({
      supported: true,
      prepared: true,
      approvalState: 'current',
      taskState: 'matching',
    });
    forget.mockRejectedValueOnce(new Error('Clear failed'));
    const fixture = await render();
    const host: HTMLElement = fixture.nativeElement;
    const clear = Array.from(host.querySelectorAll('button')).find(node =>
      node.textContent.includes('wizards.bootSync.clearApproval')
    );
    if (!clear) throw new Error('Missing clear approval button');
    clear.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(forget).toHaveBeenCalledWith({
      remote: 'Archive',
      profile: 'Documents',
      backend: 'Local',
    });
    expect(fixture.componentInstance['pending']()).toBe(false);
    expect(clear.disabled).toBe(false);
    expect(status).toHaveBeenCalledTimes(1);
  });
  it('waits for both fields before it approves', async () => {
    status.mockResolvedValue({ supported: true, prepared: false });
    const fixture = await render();
    const host: HTMLElement = fixture.nativeElement;
    const find = (key: string): HTMLButtonElement | undefined =>
      Array.from(host.querySelectorAll('button')).find(node => node.textContent.includes(key));
    find('wizards.bootSync.configure')?.click();
    fixture.detectChanges();
    expect(find('wizards.bootSync.approve')?.disabled).toBe(true);
    const [path] = host.querySelectorAll('input');
    path.value = 'C:\\Fixture\\rclone.conf';
    path.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(find('wizards.bootSync.approve')?.disabled).toBe(true);
    expect(prepare).not.toHaveBeenCalled();
  });

  it('fills in the configuration chosen in the picker and keeps the path when it is closed', async () => {
    status.mockResolvedValue({ supported: true, prepared: false });
    selectFile
      .mockResolvedValueOnce('C:\\Fixture\\boot.conf')
      .mockRejectedValueOnce(new Error('File selection cancelled'));
    const fixture = await render();
    const host: HTMLElement = fixture.nativeElement;
    const find = (key: string): HTMLButtonElement | undefined =>
      Array.from(host.querySelectorAll('button')).find(
        node => node.textContent.includes(key) || node.getAttribute('title') === key
      );
    find('wizards.bootSync.configure')?.click();
    fixture.detectChanges();
    const [path] = host.querySelectorAll('input');
    for (let pick = 0; pick < 2; pick++) {
      find('common.browse')?.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(path.value).toBe('C:\\Fixture\\boot.conf');
    }
    expect(selectFile).toHaveBeenLastCalledWith('C:\\Fixture\\boot.conf');
  });

  it('asks for HTTPS instead of offering setup over plain HTTP', async () => {
    service.canConfigure = false;
    status.mockResolvedValue({ supported: true, prepared: false });
    const fixture = await render();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.textContent).toContain('wizards.bootSync.title');
    expect(host.textContent).not.toContain('wizards.bootSync.configure');
    expect(host.querySelector('app-alert-banner')?.textContent).toContain(
      'backendErrors.bootSync.secureConnectionRequired'
    );
  });
});
