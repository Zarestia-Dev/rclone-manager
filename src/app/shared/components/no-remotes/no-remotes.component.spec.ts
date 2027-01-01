import { Component, input, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { RcloneStatusService } from 'src/app/services/infrastructure/maintenance/rclone-status.service';
import { AppCommandsService } from 'src/app/services/ui/app-commands.service';
import { TiaTipsService } from 'src/app/services/ui/tia-tips.service';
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
  const tips = { quieten: vi.fn(), openTiaSettings: vi.fn(), hideMascot: vi.fn() };

  const create = (place: 'main' | 'quickRun'): void => {
    fixture = TestBed.createComponent(NoRemotesComponent);
    fixture.componentRef.setInput('place', place);
    fixture.detectChanges();
  };
  const text = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const buttons = (): HTMLButtonElement[] =>
    Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button:not(.tia, .tia-box)')
    );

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
        {
          provide: AppSettingsService,
          useValue: { isMascotShown: mascotShown, mascotTalk: signal('all') },
        },
        { provide: TiaTipsService, useValue: tips },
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

  it('opens Tia from the box that can be written in', () => {
    create('main');
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.tia-box')?.click();
    expect(modal.openTia).toHaveBeenCalledOnce();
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

  /** The entries of the menu that `open` brings up. */
  const entries = (open: () => void): HTMLElement[] => {
    open();
    fixture.detectChanges();
    return Array.from(document.querySelectorAll<HTMLElement>('[cdkmenuitem]'));
  };

  it('has one thing to do, and a menu for who knows rclone', () => {
    create('main');
    expect(buttons()).toHaveLength(2);
    const [add, already] = buttons();
    add.click();
    expect(modal.openRemoteConfig).toHaveBeenCalledOnce();
    for (const index of [0, 1, 2]) entries(() => already.click())[index].click();
    expect(run.mock.calls).toEqual([['app.chooseConfigFile'], ['app.loadConfiguration']]);
    expect(modal.openBackend).toHaveBeenCalledOnce();
  });

  it('names the backend, and takes no config file, when it is on another machine', () => {
    isLocalBackend.set(false);
    create('main');
    expect(text()).toContain('modals.backend.status.connected');
    expect(entries(() => buttons()[1].click())).toHaveLength(2);
  });

  it('has the menu of Tia on a right click', () => {
    create('main');
    const tia = (fixture.nativeElement as HTMLElement).querySelector('.tia');
    const menu = entries(() =>
      tia?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    );
    menu.at(-1)?.click();
    expect(tips.hideMascot).toHaveBeenCalledOnce();
  });

  it('shows the logo instead when Tia is hidden', () => {
    mascotShown.set(false);
    create('quickRun');
    expect(fixture.nativeElement.querySelector('app-mascot')).toBeNull();
    expect(fixture.nativeElement.querySelector('img')).not.toBeNull();
    expect(text()).toContain('home.emptyState.title');
  });
});
