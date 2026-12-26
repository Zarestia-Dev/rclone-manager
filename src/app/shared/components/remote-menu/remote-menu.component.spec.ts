import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExportType, isEnvironmentRemote, Remote, RemoteSettings } from '@app/types';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { RemoteDiskUsageService } from 'src/app/services/remote/remote-disk-usage.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { RemoteMenuComponent } from './remote-menu.component';

const drive = { name: 'g drive', type: 'drive', config: { token: 'x' } } as unknown as Remote;
const fromEnv = {
  name: 'env',
  type: 'drive',
  config: { source: 'environment' },
} as unknown as Remote;

describe('RemoteMenuComponent', () => {
  let fixture: ComponentFixture<RemoteMenuComponent>;
  const settings = signal<RemoteSettings>({});
  const tray = signal(true);
  const selected = signal<Remote | null>(null);

  const facade = {
    selectedRemote: selected,
    getRemoteSettings: (): RemoteSettings => settings(),
    updateRemoteSettings: vi.fn().mockResolvedValue(undefined),
    canSignInAgain: vi.fn(),
    canEmptyTrash: vi.fn(),
    signInAgain: vi.fn().mockResolvedValue(undefined),
    emptyTrash: vi.fn().mockResolvedValue(true),
    resetSettings: vi.fn().mockResolvedValue(undefined),
    deleteRemote: vi.fn(),
  };
  const uiState = { isTrayAvailable: tray, resetSelectedRemote: vi.fn() };
  const modal = {
    openRemoteAbout: vi.fn(),
    openLogs: vi.fn(),
    openRcConsole: vi.fn(),
    openRemoteConfig: vi.fn(),
    openExport: vi.fn(),
    openDeleteRemote: vi.fn(),
  };
  const capacity = { load: vi.fn().mockResolvedValue(undefined) };
  const notifications = { showError: vi.fn() };

  const items = (): HTMLElement[] =>
    Array.from(document.querySelectorAll<HTMLElement>('.material-context-menu .menu-item'));
  const labels = (danger = false): string[] =>
    items()
      .filter(item => !danger || item.classList.contains('danger-item'))
      .map(item => item.querySelector('.item-label')?.textContent?.trim().split('.').pop() ?? '');
  const choose = async (label: string): Promise<void> => {
    items()
      .find(item => item.textContent?.includes(label))
      ?.click();
    await fixture.whenStable();
  };
  const open = (remote: Remote): void => {
    fixture.componentRef.setInput('remote', remote);
    fixture.detectChanges();
    fixture.nativeElement.querySelector('button').click();
    fixture.detectChanges();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    settings.set({});
    tray.set(true);
    selected.set(drive);
    facade.canSignInAgain.mockReturnValue(true);
    facade.canEmptyTrash.mockReturnValue(true);
    facade.deleteRemote.mockResolvedValue(undefined);
    modal.openDeleteRemote.mockReturnValue({ afterClosed: () => of(true) });
    TestBed.configureTestingModule({
      imports: [RemoteMenuComponent, MatIconTestingModule],
      providers: [
        provideTranslateService(),
        { provide: RemoteFacadeService, useValue: facade },
        { provide: UiStateService, useValue: uiState },
        { provide: ModalService, useValue: modal },
        { provide: RemoteDiskUsageService, useValue: capacity },
        { provide: NotificationService, useValue: notifications },
      ],
    });
    fixture = TestBed.createComponent(RemoteMenuComponent);
  });

  it('ends with what deletes something, in the warning colour', () => {
    open(drive);
    const danger = ['emptyTrash', 'resetSettings', 'deleteRemote'];
    expect(labels()).toEqual([
      'showInTray',
      'aboutRemote',
      'signInAgain',
      'viewLogs',
      'inRcConsole',
      'cloneRemote',
      'exportConfig',
      ...danger,
    ]);
    expect(labels(true)).toEqual(danger);
  });

  it('leaves out what the remote, its source or the system does not support', () => {
    expect(isEnvironmentRemote(fromEnv.config)).toBe(true);
    tray.set(false);
    facade.canSignInAgain.mockReturnValue(false);
    facade.canEmptyTrash.mockReturnValue(false);
    open(fromEnv);
    expect(labels()).toEqual(['aboutRemote', 'viewLogs', 'inRcConsole', 'resetSettings']);
  });

  it('switches the tray entry and says its state', async () => {
    settings.set({ showOnTray: true });
    open(drive);
    expect(items()[0].getAttribute('aria-checked')).toBe('true');
    await choose('showInTray');
    expect(facade.updateRemoteSettings).toHaveBeenCalledWith('g drive', { showOnTray: false });
  });

  it('reads the disk usage again after a new sign-in', async () => {
    open(drive);
    await choose('signInAgain');
    expect(facade.signInAgain).toHaveBeenCalledWith('g drive');
    expect(capacity.load).toHaveBeenCalledWith('g drive', { force: true });
  });

  it('hands the remote to the window or action chosen', () => {
    fixture.componentRef.setInput('remote', drive);
    const menu = fixture.componentInstance;
    menu.openAbout();
    menu.openLogs();
    menu.openRcConsole();
    menu.clone();
    menu.openExport();
    menu.emptyTrash();
    menu.resetSettings();
    expect(modal.openRemoteAbout).toHaveBeenCalledWith(drive);
    expect(modal.openLogs).toHaveBeenCalledWith('g drive');
    expect(modal.openRcConsole).toHaveBeenCalledWith('operations/fsinfo fs="g drive:"');
    expect(modal.openRemoteConfig).toHaveBeenCalledWith({
      cloneFrom: 'g drive',
      remoteType: 'drive',
    });
    expect(modal.openExport).toHaveBeenCalledWith({
      remoteName: 'g drive',
      defaultExportType: ExportType.SpecificRemote,
    });
    expect(facade.emptyTrash).toHaveBeenCalledWith(drive);
    expect(facade.resetSettings).toHaveBeenCalledWith('g drive');
  });

  it('deletes only once confirmed, and then leaves the page of the remote', async () => {
    fixture.componentRef.setInput('remote', drive);
    modal.openDeleteRemote.mockReturnValueOnce({ afterClosed: () => of(undefined) });
    await fixture.componentInstance.deleteRemote();
    expect(facade.deleteRemote).not.toHaveBeenCalled();

    await fixture.componentInstance.deleteRemote();
    expect(facade.deleteRemote).toHaveBeenCalledWith('g drive');
    expect(uiState.resetSelectedRemote).toHaveBeenCalledOnce();
  });

  it('stays on the page and shows the error when deleting fails', async () => {
    fixture.componentRef.setInput('remote', drive);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    facade.deleteRemote.mockRejectedValue('locked');
    await fixture.componentInstance.deleteRemote();
    expect(notifications.showError).toHaveBeenCalledWith('locked');
    expect(uiState.resetSelectedRemote).not.toHaveBeenCalled();
  });
});
