export interface RemoteLogEntry {
  timestamp: string;
  level: 'info' | 'error';
  message: string;
  context?: Record<string, unknown> | null;
}
