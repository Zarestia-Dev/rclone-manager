import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WindowsBootSyncService } from 'src/app/services/operations/windows-boot-sync.service';
import { WindowsBootSyncComponent } from './windows-boot-sync.component';

describe(WindowsBootSyncComponent.name, () => {
  const status = vi.fn();
  const prepare = vi.fn();
  const forget = vi.fn();
  const reapprove = vi.fn();
  const backendName = signal('Local');

  beforeEach(() => {
    vi.resetAllMocks();
    backendName.set('Local');
    TestBed.configureTestingModule({
      imports: [WindowsBootSyncComponent],
      providers: [
        provideTranslateService(),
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
    expect(fixture.nativeElement.querySelector('[role=status]')?.textContent.trim()).toBe(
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
});
