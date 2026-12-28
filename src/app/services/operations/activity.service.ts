import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ActionState,
  Activity,
  ActivityChange,
  ActivitySnapshot,
  isProfileScoped,
  profileOf,
  quickRunIdOf,
} from '@app/types';
import { CoalescedTask } from 'src/app/shared/utils/coalesced-task.util';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';

/**
 * The mounts and serves of the selected backend and every operation that is being started on it.
 * The backend holds them, so a page that loads or reconnects in the middle of a start shows it.
 */
@Injectable({ providedIn: 'root' })
export class ActivityService extends TauriBaseService {
  private readonly eventListeners = inject(EventListenersService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly _activities = signal<Activity[]>([]);
  readonly activities = this._activities.asReadonly();

  /** What is starting or stopping, by the remote whose profile it runs. */
  readonly actionsByRemote = computed(() => {
    const actions: Record<string, ActionState[]> = {};
    for (const activity of this._activities()) {
      if (activity.state === 'running' || !isProfileScoped(activity)) continue;
      (actions[activity.remoteName] ??= []).push({
        type: activity.state === 'starting' ? activity.operation : 'stop',
        profileName: profileOf(activity),
        operationType: activity.operation,
      });
    }
    return actions;
  });

  /** What is starting or stopping, by the Quick Run that runs it. */
  readonly actionsByQuickRun = computed(() => {
    const actions: Record<string, 'start' | 'stop'> = {};
    for (const activity of this._activities()) {
      const id = quickRunIdOf(activity);
      if (id && activity.state !== 'running') {
        actions[id] = activity.state === 'starting' ? 'start' : 'stop';
      }
    }
    return actions;
  });

  private backendName?: string;
  private loading = false;
  private readonly refreshTask = new CoalescedTask(() => this.load());

  constructor() {
    super();
    const reload = (): void => {
      this.refresh().catch(error =>
        console.error('[ActivityService] Failed to load activities:', error)
      );
    };
    this.eventListeners
      .listenToActivityChanged()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(change => {
        // The answer that is on its way may be older than this change: ask once more.
        if (this.loading || !this.backendName) reload();
        else this.apply(change);
      });
    // Also sent when the connection to the server is back.
    this.eventListeners
      .listenToRcloneEngineReady()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(reload);
    this.eventListeners
      .listenToBackendSwitched()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(name => {
        this.backendName = name;
        this._activities.set([]);
        reload();
      });
    reload();
  }

  refresh(): Promise<void> {
    return this.refreshTask.run();
  }

  /** Has the backend ask rclone again which mounts or serves run. */
  async recheck(operation: 'mount' | 'serve'): Promise<void> {
    await this.invokeCommand('refresh_activities', { operation });
    await this.refresh();
  }

  async renameProfile(
    operation: 'mount' | 'serve',
    remoteName: string,
    oldName: string,
    newName: string
  ): Promise<void> {
    await this.invokeCommand('rename_activity_profile', {
      operation,
      remoteName,
      oldName,
      newName,
    });
  }

  private async load(): Promise<void> {
    this.loading = true;
    try {
      const snapshot = await this.invokeCommand<ActivitySnapshot>('get_activities');
      this.backendName = snapshot.backendName;
      this._activities.set(snapshot.activities);
    } finally {
      this.loading = false;
    }
  }

  private apply({ backendName, id, activity }: ActivityChange): void {
    if (backendName !== this.backendName) return;
    this._activities.update(list => {
      if (!activity) return list.filter(known => known.id !== id);
      return list.some(known => known.id === id)
        ? list.map(known => (known.id === id ? activity : known))
        : [...list, activity];
    });
  }
}
