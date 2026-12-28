import type { PrimaryActionType } from './operations';
import type { Origin } from './origin';
import type { ServeListItem } from './serve';
import type { Starter } from './starter';

export type ActivityState = 'starting' | 'running' | 'stopping';

/** What rclone runs for a mount or a serve. */
export type ActivityResource =
  | { kind: 'mount'; mountPoint: string; mountedOn: string | null; mountType: string | null }
  | { kind: 'serve'; id: string; addr: string; params: ServeListItem['params'] };

/**
 * A mount, a serve or the start of any operation, as the backend holds it. A transfer is one only
 * until rclone has given it a job id; from then on it is a job.
 */
export interface Activity {
  id: string;
  operation: PrimaryActionType;
  state: ActivityState;
  /** The remote whose profile it runs; a transfer may read from another one. */
  remoteName: string;
  fs: string;
  starter?: Starter;
  origin?: Origin;
  executeId?: string;
  resource: ActivityResource | null;
}

export interface ActivitySnapshot {
  backendName: string;
  activities: Activity[];
}

/** `activity` is null once it is gone. */
export interface ActivityChange {
  backendName: string;
  id: string;
  activity: Activity | null;
}
