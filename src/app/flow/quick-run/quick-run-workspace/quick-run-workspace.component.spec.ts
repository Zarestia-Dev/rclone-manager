import { RemoteDiskUsageService } from 'src/app/services/remote/remote-disk-usage.service';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { provideTranslateService } from '@ngx-translate/core';
import { QuickRunWorkspaceComponent } from './quick-run-workspace.component';
import { QuickRunService } from 'src/app/services/flow/quick-run.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { QuickRun, Remote, ExportType } from '@app/types';

describe('QuickRunWorkspaceComponent', () => {
  let fixture: ComponentFixture<QuickRunWorkspaceComponent>;
  let component: QuickRunWorkspaceComponent;

  const quickRunsSignal = signal<QuickRun[]>([]);
  const selectedQuickRunSignal = signal<QuickRun | null>(null);
  const selectedRemoteSignal = signal<Remote | null>(null);
  const orderedRemotesSignal = signal<Remote[]>([]);

  const mockQuickRunService = {
    quickRuns: quickRunsSignal,
    selected: selectedQuickRunSignal,
    edit: vi.fn(),
    duplicate: vi.fn(),
    remove: vi.fn(),
    save: vi.fn().mockResolvedValue(undefined),
  };

  const activeRemotesSignal = signal<Remote[]>([{ name: 'gdrive', type: 'drive' } as Remote]);

  const loadingSignal = signal(false);

  const mockRemoteFacade = {
    selectedRemote: selectedRemoteSignal,
    getRemote: (name: string): Remote | undefined =>
      [...orderedRemotesSignal(), ...activeRemotesSignal()].find(
        r => r.name === name.replace(/:$/, '')
      ),
    activeRemotes: activeRemotesSignal,
    orderedRemotes: orderedRemotesSignal,
    loading: loadingSignal,
    canEmptyTrash: vi.fn(),
    emptyTrash: vi.fn().mockResolvedValue(true),
    cloneRemote: vi.fn().mockResolvedValue(undefined),
    deleteRemote: vi.fn().mockResolvedValue(undefined),
    resetSettings: vi.fn().mockResolvedValue(undefined),
  };

  const isTrayAvailableSignal = signal<boolean>(true);

  const mockUiStateService = {
    selectedRemote: selectedRemoteSignal,
    resetSelectedRemote: vi.fn(),
    setSelectedRemote: vi.fn(),
    setMainView: vi.fn(),
    isTrayAvailable: isTrayAvailableSignal,
  };

  const mockModalService = {
    openExport: vi.fn(),
    openLogs: vi.fn(),
    openRemoteAbout: vi.fn(),
    openRemoteConfig: vi.fn(),
    openDeleteRemote: vi.fn().mockReturnValue({
      afterClosed: () => of(true),
    }),
  };

  const mockNotificationService = {
    confirmModal: vi.fn().mockResolvedValue(true),
    showInfo: vi.fn(),
    showError: vi.fn(),
  };

  const mockRemote: Remote = {
    name: 'gdrive',
    type: 'drive',
  } as unknown as Remote;

  beforeEach(async () => {
    vi.clearAllMocks();
    quickRunsSignal.set([]);
    selectedQuickRunSignal.set(null);
    selectedRemoteSignal.set(null);
    orderedRemotesSignal.set([mockRemote]);

    await TestBed.configureTestingModule({
      imports: [QuickRunWorkspaceComponent],
      providers: [
        { provide: RemoteDiskUsageService, useValue: { load: vi.fn() } },
        provideTranslateService(),
        { provide: QuickRunService, useValue: mockQuickRunService },
        { provide: RemoteFacadeService, useValue: mockRemoteFacade },
        { provide: UiStateService, useValue: mockUiStateService },
        { provide: ModalService, useValue: mockModalService },
        { provide: NotificationService, useValue: mockNotificationService },
      ],
    })
      .overrideComponent(QuickRunWorkspaceComponent, {
        set: {
          template: '<div></div>',
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(QuickRunWorkspaceComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create the component', () => {
    expect(component).toBeTruthy();
  });

  it('says there is no remote only when that is known and no Quick Run is left to show', () => {
    expect(component.hasNoRemotes()).toBe(false);
    orderedRemotesSignal.set([]);
    expect(component.hasNoRemotes()).toBe(true);
    quickRunsSignal.set([{ id: 'a' } as QuickRun]);
    expect(component.hasNoRemotes()).toBe(false);
    quickRunsSignal.set([]);
    loadingSignal.set(true);
    expect(component.hasNoRemotes()).toBe(false);
    loadingSignal.set(false);
  });

  describe('getTargetRemote', () => {
    it('should find remote by exact name or trailing colon stripped', () => {
      expect(component.getTargetRemote('gdrive:')).toEqual(mockRemote);
      expect(component.getTargetRemote('gdrive')).toEqual(mockRemote);
      expect(component.getTargetRemote('nonexistent:')).toBeUndefined();
    });
  });

  describe('Remote About & Trash Cleanup actions', () => {
    it('should delegate openRemoteAbout to ModalService', () => {
      component.openRemoteAbout(mockRemote);
      expect(mockModalService.openRemoteAbout).toHaveBeenCalledWith(mockRemote);
    });

    it('should delegate canEmptyTrash to RemoteFacadeService', () => {
      mockRemoteFacade.canEmptyTrash.mockReturnValue(true);
      expect(component.canEmptyTrash(mockRemote)).toBe(true);
      expect(mockRemoteFacade.canEmptyTrash).toHaveBeenCalledWith(mockRemote);
    });

    it('should delegate emptyTrash to RemoteFacadeService with "flow" origin', async () => {
      await component.emptyTrash(mockRemote);
      expect(mockRemoteFacade.emptyTrash).toHaveBeenCalledWith(mockRemote);
    });
  });

  describe('Other remote actions', () => {
    it('should open remote config modal for cloning via ModalService', async () => {
      await component.cloneRemote('gdrive');
      expect(mockModalService.openRemoteConfig).toHaveBeenCalledWith({
        cloneFrom: 'gdrive',
        remoteType: 'drive',
      });
    });

    it('should open export modal via ModalService', () => {
      component.openExportModal('gdrive');
      expect(mockModalService.openExport).toHaveBeenCalledWith({
        remoteName: 'gdrive',
        defaultExportType: ExportType.SpecificRemote,
      });
    });

    it('should hand the settings reset (with its confirmation) to the facade', async () => {
      await component.resetRemoteSettings('gdrive');
      expect(mockRemoteFacade.resetSettings).toHaveBeenCalledWith('gdrive');
    });

    it('should delete remote and reset selected remote if it matches', async () => {
      selectedRemoteSignal.set(mockRemote);
      await component.deleteRemote('gdrive');
      expect(mockModalService.openDeleteRemote).toHaveBeenCalledWith('gdrive');
      expect(mockRemoteFacade.deleteRemote).toHaveBeenCalledWith('gdrive');
      expect(mockUiStateService.resetSelectedRemote).toHaveBeenCalled();
    });

    it('should reflect isTrayAvailable from UiStateService', () => {
      isTrayAvailableSignal.set(true);
      expect(component.isTrayAvailable()).toBe(true);

      isTrayAvailableSignal.set(false);
      expect(component.isTrayAvailable()).toBe(false);
    });

    it('should read isShowOnTray and toggleShowOnTray properly', async () => {
      const qr = {
        id: 'qr-1',
        name: 'My Quick Run',
        operationType: 'sync',
        remoteName: 'gdrive',
        config: { app: { showOnTray: true } },
      } as QuickRun;

      expect(component.isShowOnTray(qr)).toBe(true);

      await component.toggleShowOnTray(qr, false);
      expect(mockQuickRunService.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'qr-1',
          config: expect.objectContaining({
            app: expect.objectContaining({ showOnTray: false }),
          }),
        })
      );
    });

    it('lists a quick run in the tray unless its config says otherwise', () => {
      const withApp = (app?: Record<string, unknown>): QuickRun =>
        ({ id: 'q', config: app ? { app } : {} }) as unknown as QuickRun;

      expect(component.isShowOnTray(withApp())).toBe(true);
      expect(component.isShowOnTray(withApp({}))).toBe(true);
      expect(component.isShowOnTray(withApp({ showOnTray: false }))).toBe(false);
    });

    it('keeps every other field of the quick run when toggling the tray flag', async () => {
      const qr = {
        id: 'qr-2',
        name: 'Photos',
        description: 'd',
        operationType: 'copy',
        remoteName: 'gdrive',
        config: { app: { cronEnabled: true }, rclone: { srcFs: '/a' } },
      } as unknown as QuickRun;

      await component.toggleShowOnTray(qr, false);

      expect(mockQuickRunService.save).toHaveBeenCalledWith({
        ...qr,
        config: {
          app: { cronEnabled: true, showOnTray: false },
          rclone: { srcFs: '/a' },
        },
      });
    });
  });
});
