import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteManagementService } from '../remote/remote-management.service';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';
import { AuthStateService } from './auth-state.service';

describe('AuthStateService', () => {
  let service: AuthStateService;
  let remotes: { quitOAuth: ReturnType<typeof vi.fn>; deleteRemote: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    remotes = {
      quitOAuth: vi.fn(async () => undefined),
      deleteRemote: vi.fn(async () => undefined),
    };
    TestBed.configureTestingModule({
      providers: [
        AuthStateService,
        { provide: RemoteManagementService, useValue: remotes },
        {
          provide: EventListenersService,
          useValue: { listenToOAuthUrl: (): Subject<never> => new Subject() },
        },
      ],
    });
    service = TestBed.inject(AuthStateService);
  });

  it('stops the sign-in and removes the new remote on the backend it was created on', async () => {
    await service.startAuth('drive', false, 'NAS');
    await service.cancelAuth();

    expect(remotes.quitOAuth).toHaveBeenCalledWith('NAS');
    expect(remotes.deleteRemote).toHaveBeenCalledWith('drive', 'NAS');
    expect(service.isAuthInProgress()).toBe(false);
    expect(service.currentRemoteName()).toBeNull();
  });

  it('keeps an edited remote when its sign-in is cancelled', async () => {
    await service.startAuth('drive', true, 'Local');
    await service.cancelAuth();

    expect(remotes.quitOAuth).toHaveBeenCalledWith('Local');
    expect(remotes.deleteRemote).not.toHaveBeenCalled();
  });

  it('still removes the new remote when stopping the sign-in fails', async () => {
    remotes.quitOAuth.mockRejectedValueOnce(new Error('offline'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await service.startAuth('drive', false, 'Local');
    await service.cancelAuth();

    expect(remotes.deleteRemote).toHaveBeenCalledWith('drive', 'Local');
  });

  it('does nothing to remove when no sign-in was started', async () => {
    await service.cancelAuth();

    expect(remotes.quitOAuth).not.toHaveBeenCalled();
    expect(remotes.deleteRemote).not.toHaveBeenCalled();
  });
});
