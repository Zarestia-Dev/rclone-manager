import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { RemoteFileOperationsService } from 'src/app/services/remote/remote-file-operations.service';
import { TiaFileSearchService } from './tia-file-search.service';

describe('TiaFileSearchService', () => {
  let service: TiaFileSearchService;
  const findItems = vi.fn();
  const stopJobsByGroup = vi.fn();
  const file = { Name: 'a.txt' };

  beforeEach(() => {
    vi.resetAllMocks();
    stopJobsByGroup.mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        TiaFileSearchService,
        { provide: RemoteFileOperationsService, useValue: { findItems } },
        { provide: JobManagementService, useValue: { stopJobsByGroup } },
        {
          provide: PathService,
          useValue: { normalizeRemoteForRclone: (name: string): string => `${name}:` },
        },
        {
          provide: BackendTranslationService,
          useValue: { translateBackendMessage: (error: unknown): string => `translated: ${error}` },
        },
      ],
    });
    service = TestBed.inject(TiaFileSearchService);
  });

  it('does nothing outside a remote', async () => {
    await service.start('a');
    expect(findItems).not.toHaveBeenCalled();
    expect(service.search()).toBeNull();
  });

  it('keeps what it found with the text it was asked for', async () => {
    findItems.mockResolvedValue({ list: [file], total: 7 });
    service.enter('gdrive');
    const search = service.start('a');
    expect(service.running()).toBe(true);
    await search;
    expect(findItems).toHaveBeenCalledExactlyOnceWith(
      'gdrive:',
      'a',
      'filemanager',
      expect.any(String)
    );
    expect(service.running()).toBe(false);
    expect(service.search()).toMatchObject({ status: 'done', query: 'a', files: [file], total: 7 });
    // Nothing runs anymore, so there is nothing to stop.
    service.leave();
    expect(stopJobsByGroup).not.toHaveBeenCalled();
    expect(service.remote()).toBeNull();
  });

  it('reports why it failed', async () => {
    findItems.mockRejectedValue('expired');
    service.enter('gdrive');
    await service.start('a');
    expect(service.search()).toMatchObject({ status: 'failed', error: 'translated: expired' });
  });

  it('stops the running search in rclone, and ignores how it ends', async () => {
    let fail!: (error: unknown) => void;
    findItems.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    service.enter('gdrive');
    const first = service.start('a');
    const group = service.search()?.group;

    findItems.mockResolvedValueOnce({ list: [file], total: 1 });
    await service.start('b');
    expect(stopJobsByGroup).toHaveBeenCalledExactlyOnceWith(group);
    fail('context canceled');
    await first;
    expect(service.search()).toMatchObject({ status: 'done', query: 'b' });
  });

  it('stops the running search when the panel closes', () => {
    findItems.mockReturnValue(new Promise(() => undefined));
    service.enter('gdrive');
    void service.start('a');
    TestBed.resetTestingModule();
    expect(stopJobsByGroup).toHaveBeenCalledOnce();
  });
});
