import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventListenersService } from 'src/app/services/infrastructure/system/event-listeners.service';
import { WindowsBootSyncService } from 'src/app/services/operations/windows-boot-sync.service';
import { WindowsBootSyncComponent } from './windows-boot-sync.component';

describe(WindowsBootSyncComponent.name, () => {
  const status = vi.fn();
  const prepare = vi.fn();
  const forget = vi.fn();
  const reapprove = vi.fn();
  const backendName = signal('Local');
  let engineStatus: Subject<{ status: string }>;
  let remoteSettings: Subject<string>;

  beforeEach(() => {
    vi.resetAllMocks();
    backendName.set('Local');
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
          useValue: { status, prepare, forget, reapprove, backendName, canConfigure: true },
        },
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
    expect(fixture.nativeElement.querySelector('[role=status]')?.textContent).toContain(
      'wizards.bootSync.batchLogonDenied'
    );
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
    expect(Array.from(host.querySelectorAll('input'), input => input.value)).toEqual([
      'C:\\Fixture\\task.xml',
      'S-1-5-21-1-2-3-1000',
      'C:\\Trusted Install\\app.exe',
      '--run-windows-boot-sync "C:\\Fixture"',
    ]);
    expect(host.querySelector('[role=status]')?.textContent?.trim()).toBe(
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
    expect(host.textContent).toContain('wizards.bootSync.approvalCurrent');
    remoteSettings.next('Another remote');
    expect(status).toHaveBeenCalledTimes(1);
    engineStatus.next({ status: 'ready' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.textContent).toContain('wizards.bootSync.needsApproval');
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
});
