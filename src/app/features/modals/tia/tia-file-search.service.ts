import { computed, inject, Injectable, OnDestroy, signal } from '@angular/core';
import { Entry } from '@app/types';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { JobManagementService } from 'src/app/services/operations/job-management.service';
import { RemoteFileOperationsService } from 'src/app/services/remote/remote-file-operations.service';
import { generatePrefixedId } from 'src/app/shared/utils';

interface FileSearch {
  readonly query: string;
  /** rclone's job group, which stops the search. */
  readonly group: string;
  readonly status: 'running' | 'done' | 'failed';
  readonly files: readonly Entry[];
  /** How many matched; more than `files` holds when the backend cut the list. */
  readonly total: number;
  readonly error: string;
}

/**
 * Looks for files by name in one remote. rclone reads the whole remote for it, so a search starts
 * only when it is asked for, and a new one, leaving the remote or closing the panel stops it.
 */
@Injectable()
export class TiaFileSearchService implements OnDestroy {
  private readonly fileOps = inject(RemoteFileOperationsService);
  private readonly jobs = inject(JobManagementService);
  private readonly paths = inject(PathService);
  private readonly backendTranslation = inject(BackendTranslationService);

  private readonly _remote = signal<string | null>(null);
  /** The name of the remote the panel searches in; null while it searches the app. */
  readonly remote = this._remote.asReadonly();

  private readonly _search = signal<FileSearch | null>(null);
  readonly search = this._search.asReadonly();
  readonly running = computed(() => this._search()?.status === 'running');

  ngOnDestroy(): void {
    this.stop();
  }

  enter(remote: string): void {
    this.stop();
    this._remote.set(remote);
  }

  leave(): void {
    this.stop();
    this._remote.set(null);
  }

  /** Forgets the search, and ends it in rclone when it still runs. */
  stop(): void {
    const search = this._search();
    this._search.set(null);
    if (search?.status !== 'running') return;
    this.jobs
      .stopJobsByGroup(search.group)
      .catch(error => console.error('[Tia] Failed to stop the search:', error));
  }

  async start(query: string): Promise<void> {
    const remote = this._remote();
    if (!remote) return;
    this.stop();
    const running: FileSearch = {
      query,
      group: generatePrefixedId('tia-search'),
      status: 'running',
      files: [],
      total: 0,
      error: '',
    };
    this._search.set(running);
    let ended: FileSearch;
    try {
      const { list, total } = await this.fileOps.findItems(
        this.paths.normalizeRemoteForRclone(remote),
        query,
        'filemanager',
        running.group
      );
      ended = { ...running, status: 'done', files: list, total };
    } catch (error) {
      ended = {
        ...running,
        status: 'failed',
        error: this.backendTranslation.translateBackendMessage(error),
      };
    }
    // Stopped, or replaced by another search, while it ran.
    if (this._search() === running) this._search.set(ended);
  }
}
