import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendTranslationService } from '../i18n/backend-translation.service';
import { BackendService } from '../infrastructure/system/backend.service';
import { FileSystemService } from '../operations/file-system.service';
import { MountManagementService } from '../operations/mount-management.service';
import { ServeManagementService } from '../operations/serve-management.service';
import { BackupRestoreUiService } from '../settings/backup-restore-ui.service';
import { AppCommandsService } from './app-commands.service';
import { AppNavigationService } from './app-navigation.service';
import { FlowOverlayService } from './flow-overlay.service';
import { ModalService } from './modal.service';
import { NautilusService } from './nautilus.service';
import { NotificationService } from './notification.service';
import { UiStateService } from './state/ui-state.service';
import { WindowService } from './window.service';

describe('AppCommandsService', () => {
  const selectFile = vi.fn();
  const updateLocalBackendConfigPath = vi.fn();
  const showError = vi.fn();
  let service: AppCommandsService;

  beforeEach(() => {
    vi.resetAllMocks();
    TestBed.configureTestingModule({
      providers: [
        { provide: FileSystemService, useValue: { selectFile } },
        { provide: BackendService, useValue: { updateLocalBackendConfigPath } },
        { provide: NotificationService, useValue: { showError } },
        {
          provide: BackendTranslationService,
          useValue: { translateBackendMessage: (error: unknown): string => `translated ${error}` },
        },
        ...[
          TranslateService,
          ModalService,
          WindowService,
          MountManagementService,
          ServeManagementService,
          NautilusService,
          BackupRestoreUiService,
          FlowOverlayService,
          AppNavigationService,
          UiStateService,
        ].map(provide => ({ provide, useValue: {} })),
      ],
    });
    service = TestBed.inject(AppCommandsService);
  });

  it('does not know every id', () => {
    expect(service.run('app.nothing')).toBe(false);
  });

  it('works with the config file that is chosen', async () => {
    selectFile.mockResolvedValue('/home/me/rclone.conf');
    expect(service.run('app.chooseConfigFile')).toBe(true);
    await vi.waitFor(() =>
      expect(updateLocalBackendConfigPath).toHaveBeenCalledExactlyOnceWith('/home/me/rclone.conf')
    );
    expect(showError).not.toHaveBeenCalled();
  });

  it('leaves the config file alone when none is chosen', async () => {
    // The desktop's dialog gives nothing when it is closed, the file browser throws.
    selectFile.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('cancelled'));
    service.run('app.chooseConfigFile');
    service.run('app.chooseConfigFile');
    await new Promise(resolve => setTimeout(resolve));
    expect(selectFile).toHaveBeenCalledTimes(2);
    expect(updateLocalBackendConfigPath).not.toHaveBeenCalled();
    expect(showError).not.toHaveBeenCalled();
  });

  it('says why a config file cannot be used', async () => {
    selectFile.mockResolvedValue('/home/me/rclone.conf');
    updateLocalBackendConfigPath.mockRejectedValue('no access');
    service.run('app.chooseConfigFile');
    await vi.waitFor(() =>
      expect(showError).toHaveBeenCalledExactlyOnceWith('translated no access')
    );
  });
});
