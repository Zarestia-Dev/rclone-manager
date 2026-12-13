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
          useValue: { status, prepare, forget, backendName, canConfigure: true },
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
});
