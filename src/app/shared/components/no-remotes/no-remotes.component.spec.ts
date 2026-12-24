import { Component, input, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { RcloneStatusService } from 'src/app/services/infrastructure/maintenance/rclone-status.service';
import { AppCommandsService } from 'src/app/services/ui/app-commands.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { MascotComponent } from '../mascot/mascot.component';
import { NoRemotesComponent } from './no-remotes.component';

@Component({ selector: 'app-mascot', template: '' })
class MascotStub {
  readonly mood = input<string>();
}

describe('NoRemotesComponent', () => {
  let fixture: ComponentFixture<NoRemotesComponent>;
  const rcloneStatus = signal('active');
  const mascotShown = signal(true);
  const isLocalBackend = signal(true);
  const modal = {
    openTia: vi.fn(),
    openRemoteConfig: vi.fn(),
    openBackend: vi.fn(),
  };
  const run = vi.fn();

  const create = (place: 'main' | 'quickRun'): void => {
    fixture = TestBed.createComponent(NoRemotesComponent);
    fixture.componentRef.setInput('place', place);
    fixture.detectChanges();
  };
  const text = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const buttons = (): HTMLButtonElement[] =>
    Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button:not(.tia)'));

  beforeEach(() => {
    vi.clearAllMocks();
    rcloneStatus.set('active');
    mascotShown.set(true);
    isLocalBackend.set(true);
    TestBed.configureTestingModule({
      imports: [NoRemotesComponent],
      providers: [
        provideTranslateService(),
        { provide: ModalService, useValue: modal },
        { provide: AppCommandsService, useValue: { run } },
        { provide: BackendService, useValue: { activeBackend: signal('Local'), isLocalBackend } },
        { provide: RcloneStatusService, useValue: { rcloneStatus } },
        { provide: AppSettingsService, useValue: { isMascotShown: mascotShown } },
      ],
    });
    TestBed.overrideComponent(NoRemotesComponent, {
      remove: { imports: [MascotComponent] },
      add: { imports: [MascotStub] },
    });
  });

  it('says what the workspace is for', () => {
    create('main');
    expect(text()).toContain('modals.tia.welcome.main');
    expect(fixture.componentInstance.mood()).toBe('greeting');
    create('quickRun');
    expect(text()).toContain('modals.tia.welcome.quickRun');
    expect(fixture.componentInstance.mood()).toBe('telling');
  });

  it('looks at the button that adds a remote, and does not greet a second time', () => {
    create('main');
    const [add] = buttons();
    add.dispatchEvent(new Event('pointerenter'));
    fixture.detectChanges();
    expect(fixture.componentInstance.mood()).toBe('attentive');
    expect(fixture.nativeElement.querySelector('.tia.wishing')).not.toBeNull();
    add.dispatchEvent(new Event('pointerleave'));
    expect(fixture.componentInstance.mood()).toBe('idle');
  });

  it('is sorry while the engine is offline', () => {
    rcloneStatus.set('error');
    create('main');
    buttons()[0].dispatchEvent(new Event('pointerenter'));
    expect(fixture.componentInstance.mood()).toBe('lost');
    expect(text()).toContain('modals.backend.status.engineOffline');
  });

  it('adds a remote, imports a backup, takes a config file and manages the backends', () => {
    create('main');
    buttons().forEach(button => button.click());
    expect(modal.openRemoteConfig).toHaveBeenCalledOnce();
    expect(run.mock.calls).toEqual([['app.loadConfiguration'], ['app.chooseConfigFile']]);
    expect(modal.openBackend).toHaveBeenCalledOnce();
  });

  it('takes no config file for a backend on another machine', () => {
    isLocalBackend.set(false);
    create('main');
    expect(text()).not.toContain('home.emptyState.configFile');
  });

  it('shows the logo instead when Tia is hidden', () => {
    mascotShown.set(false);
    create('quickRun');
    expect(fixture.nativeElement.querySelector('app-mascot')).toBeNull();
    expect(fixture.nativeElement.querySelector('img')).not.toBeNull();
    expect(text()).toContain('home.emptyState.title');
  });
});
