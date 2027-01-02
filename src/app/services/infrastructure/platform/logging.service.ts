import { Injectable } from '@angular/core';
import { RemoteLogEntry } from '@app/types';
import { TauriBaseService } from './tauri-base.service';

@Injectable({ providedIn: 'root' })
export class LoggingService extends TauriBaseService {
  getRemoteLogs(remoteName: string): Promise<RemoteLogEntry[]> {
    return this.invokeCommand<RemoteLogEntry[]>('get_remote_logs', { remoteName });
  }

  clearRemoteLogs(remoteName: string): Promise<void> {
    return this.invokeCommand('clear_remote_logs', { remoteName });
  }
}
