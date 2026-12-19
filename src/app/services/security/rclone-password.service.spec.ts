import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientService } from '../infrastructure/platform/api-client.service';
import { BackendTranslationService } from '../i18n/backend-translation.service';
import { NotificationService } from '../ui/notification.service';
import { RclonePasswordService } from './rclone-password.service';

describe('RclonePasswordService', () => {
  let service: RclonePasswordService;
  let invoke: ReturnType<typeof vi.fn>;
  let showSuccess: ReturnType<typeof vi.fn>;
  let showError: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    invoke = vi.fn().mockResolvedValue(undefined);
    showSuccess = vi.fn();
    showError = vi.fn();

    TestBed.configureTestingModule({
      providers: [
        RclonePasswordService,
        { provide: ApiClientService, useValue: { invoke } },
        { provide: NotificationService, useValue: { showSuccess, showError } },
        { provide: TranslateService, useValue: { instant: vi.fn((key: string) => key) } },
        {
          provide: BackendTranslationService,
          useValue: { translateBackendMessage: vi.fn((err: unknown) => String(err)) },
        },
      ],
    });
    service = TestBed.inject(RclonePasswordService);
  });

  describe('changeConfigPassword', () => {
    it('sends the current password as oldPassword, the name the Rust command reads', async () => {
      await service.changeConfigPassword('old-pass', 'new-pass');

      expect(invoke).toHaveBeenCalledWith('change_config_password', {
        oldPassword: 'old-pass',
        newPassword: 'new-pass',
      });
    });

    it('does not send a currentPassword key', async () => {
      await service.changeConfigPassword('old-pass', 'new-pass');

      const args = invoke.mock.calls[0][1] as Record<string, unknown>;
      expect(args).not.toHaveProperty('currentPassword');
    });

    it('passes special characters through unchanged', async () => {
      const oldPassword = 'p@ss "quoted" \\ ünï ＡＢ';
      const newPassword = '';

      await service.changeConfigPassword(oldPassword, newPassword);

      expect(invoke).toHaveBeenCalledWith('change_config_password', {
        oldPassword,
        newPassword,
      });
    });

    it('reports a failure through the change-failed notification', async () => {
      invoke.mockRejectedValueOnce('missing field `oldPassword`');

      await expect(service.changeConfigPassword('a', 'b')).rejects.toBeDefined();

      expect(showError).toHaveBeenCalled();
      expect(showSuccess).not.toHaveBeenCalled();
    });
  });
});
