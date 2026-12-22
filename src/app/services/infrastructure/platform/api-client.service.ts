import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { invoke } from '@tauri-apps/api/core';
import { platform } from '@tauri-apps/plugin-os';
import { firstValueFrom } from 'rxjs';

export const isServerMode = (): boolean =>
  !(window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;

export const isMobile = (): boolean => {
  if (isServerMode()) {
    return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  }
  try {
    const p = platform();
    return p === 'android' || p === 'ios';
  } catch {
    return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  }
};

export const isIOS = (): boolean => {
  if (isServerMode()) {
    return /iPhone|iPad|iPod/i.test(navigator.userAgent);
  }
  try {
    const p = platform();
    return p === 'ios';
  } catch {
    return /iPhone|iPad|iPod/i.test(navigator.userAgent);
  }
};

export const isAndroid = (): boolean => {
  if (isServerMode()) {
    return /Android/i.test(navigator.userAgent);
  }
  try {
    return platform() === 'android';
  } catch {
    return /Android/i.test(navigator.userAgent);
  }
};

/** What `MainActivity.kt` offers the page; an app older than the page may lack a method. */
export interface AndroidBridge {
  getPendingSharedFiles?: () => string;
  getPendingRoute?: () => string;
  pickUploadFiles?: (folder: boolean) => boolean;
  clearSharedFiles?: (paths: string) => void;
  setSystemTheme?: (isDark: boolean) => void;
  isBatteryOptimizationIgnored?: () => boolean;
  requestIgnoreBatteryOptimizations?: () => void;
  requestNotifications?: () => void;
  isAllFilesAccessGranted?: () => boolean;
  requestAllFilesAccess?: () => void;
  openLocalFile?: (path: string) => void;
  shareFile?: (path: string) => void;
}

/** Undefined everywhere but in the Android app. */
export const androidBridge = (): AndroidBridge | undefined =>
  (window as Window & { __rclone__?: AndroidBridge }).__rclone__;

@Injectable({ providedIn: 'root' })
export class ApiClientService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = '/api';

  async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    return isServerMode() ? this.invokeHttp<T>(command, args) : invoke<T>(command, args ?? {});
  }

  getApiBase(): string {
    return this.apiBase;
  }

  private async invokeHttp<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    if (command === 'set_theme') return {} as T;

    if (command === 'open_in_files') {
      throw new Error('Native file manager is not available in web mode.');
    }

    if (command === 'open_file_natively') {
      throw new Error('Native external application launcher is not available in web mode.');
    }

    if (command === 'auth_session') {
      await firstValueFrom(
        this.http.post(`${this.apiBase}/auth/session`, {}, { withCredentials: true })
      );
      return {} as T;
    }

    try {
      const response = await firstValueFrom(
        this.http.post<{ success: boolean; data: T; error?: string }>(
          `${this.apiBase}/invoke?command=${encodeURIComponent(command)}`,
          { command, args: args ?? {} },
          { withCredentials: true }
        )
      );

      if (response.success && response.data !== undefined) return response.data;
      throw new Error(response.error ?? 'Unknown error');
    } catch (err) {
      if (err instanceof HttpErrorResponse) {
        if (err.status === 0) throw new Error('Cannot reach the API server.', { cause: err });
        if (err.status === 401) throw new Error('Authentication required.', { cause: err });
        throw new Error(err.error?.error ?? err.message, { cause: err });
      }
      throw err;
    }
  }
}
