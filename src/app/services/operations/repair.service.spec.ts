import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TranslateService } from '@ngx-translate/core';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { RepairService } from './repair.service';
import { BackendService } from '../infrastructure/system/backend.service';
import { InstallationService } from '../settings/installation.service';
import { REPAIR_UI_CONFIG } from './repair-ui.config';
import { ApiClientService } from '../infrastructure/platform/api-client.service';

describe('RepairService', () => {
  let service: RepairService;
  let backendServiceMock: Partial<BackendService>;
  let installationServiceMock: Partial<InstallationService>;

  beforeEach(() => {
    backendServiceMock = {
      updateLocalBackendPort: vi.fn().mockResolvedValue(undefined),
    };
    installationServiceMock = {
      installRclone: vi.fn().mockResolvedValue('success'),
      cancelRcloneInstall: vi.fn().mockResolvedValue(undefined),
      installMountPlugin: vi.fn().mockResolvedValue('success'),
      cancelMountPluginInstall: vi.fn().mockResolvedValue(undefined),
      isCancellationError: vi.fn().mockReturnValue(false),
    };

    TestBed.configureTestingModule({
      providers: [
        RepairService,
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: BackendService, useValue: backendServiceMock },
        { provide: InstallationService, useValue: installationServiceMock },
        { provide: TranslateService, useValue: { instant: (k: string): string => k } },
      ],
    });
    service = TestBed.inject(RepairService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('takes the texts of a rejected remote from its own entry', () => {
    expect(service.getRepairUi('rclone_auth', false)).toBe(REPAIR_UI_CONFIG.rclone_auth);
    expect(service.getRepairUi('rclone_auth', true)).toBe(REPAIR_UI_CONFIG.rclone_auth_remote);
    expect(service.getRepairUi('rclone_port', true)).toBe(REPAIR_UI_CONFIG.rclone_port);
  });

  it('starts the engine again for rejected local credentials', async () => {
    const invoke = vi.spyOn(TestBed.inject(ApiClientService), 'invoke').mockResolvedValue(null);
    await service.executeRepair('rclone_auth');
    expect(invoke.mock.calls[0][0]).toBe('retry_engine_start');
  });

  it('asks the backend about ports, also in the web interface', async () => {
    const invoke = vi.spyOn(TestBed.inject(ApiClientService), 'invoke');
    invoke.mockResolvedValueOnce(false).mockResolvedValueOnce(51905);
    expect(await service.checkPortAvailable(51900)).toBe(false);
    expect(await service.findNextAvailablePort(51901)).toBe(51905);
  });

  it('refuses a repair that needs input', async () => {
    await expect(service.executeRepair('rclone_password')).rejects.toThrow();
  });
});
