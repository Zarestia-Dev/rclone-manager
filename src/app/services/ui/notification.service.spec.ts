import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationService } from './notification.service';
import { BackendTranslationService } from '../i18n/backend-translation.service';

describe('NotificationService', () => {
  let service: NotificationService;
  let dismissed: Subject<void>;
  const snackBar = { open: vi.fn() };

  beforeEach(() => {
    dismissed = new Subject<void>();
    snackBar.open.mockReset();
    snackBar.open.mockImplementation(() => ({ afterDismissed: (): Subject<void> => dismissed }));
    TestBed.configureTestingModule({
      providers: [
        { provide: MatSnackBar, useValue: snackBar },
        { provide: MatDialog, useValue: {} },
        { provide: TranslateService, useValue: { instant: (key: string): string => `t:${key}` } },
        {
          provide: BackendTranslationService,
          useValue: { translateBackendMessage: (message: unknown): string => String(message) },
        },
      ],
    });
    service = TestBed.inject(NotificationService);
  });

  it('shows success and info for 3 seconds without an action button', () => {
    service.showSuccess('saved');
    expect(snackBar.open).toHaveBeenLastCalledWith('saved', undefined, { duration: 3000 });
    dismissed.next();
    service.showInfo('started');
    expect(snackBar.open).toHaveBeenLastCalledWith('started', undefined, { duration: 3000 });
  });

  it('gives a warning a close button and an error one that stays until it is closed', () => {
    service.showWarning('careful');
    expect(snackBar.open).toHaveBeenLastCalledWith('careful', 't:common.close', {
      duration: 4000,
    });
    dismissed.next();
    service.showError('failed');
    expect(snackBar.open).toHaveBeenLastCalledWith('failed', 't:common.close', {
      duration: undefined,
    });
  });

  it('does not open the same message again while it is on screen', () => {
    service.showError('failed');
    service.showError('failed');
    expect(snackBar.open).toHaveBeenCalledTimes(1);
  });

  it('shows a different message at once and the same one again after it was dismissed', () => {
    service.showError('failed');
    service.showError('other');
    expect(snackBar.open).toHaveBeenCalledTimes(2);
    dismissed.next();
    service.showError('other');
    expect(snackBar.open).toHaveBeenCalledTimes(3);
  });

  it('keeps a fresh error on screen when a success or info message arrives', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    service.showError('failed');
    now.mockReturnValue(3_000);
    service.showSuccess('copy finished');
    service.showInfo('something else');
    expect(snackBar.open).toHaveBeenCalledTimes(1);
    now.mockRestore();
  });

  it('lets a success replace an error that has been on screen long enough to read', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    service.showError('failed');
    now.mockReturnValue(6_001);
    service.showSuccess('copy finished');
    expect(snackBar.open).toHaveBeenCalledTimes(2);
    now.mockRestore();
  });

  it('lets an error replace a success at once', () => {
    service.showSuccess('copy finished');
    service.showError('failed');
    expect(snackBar.open).toHaveBeenCalledTimes(2);
  });

  it('withdraws the open message when something else says the same', () => {
    const dismiss = vi.fn();
    snackBar.open.mockReturnValue({ afterDismissed: () => dismissed, dismiss });
    service.withdraw('No connection.');
    service.showError('Could not start photos: No connection.');
    service.withdraw('Disk full.');
    expect(dismiss).not.toHaveBeenCalled();
    service.withdraw('No connection.');
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it('uses the given action and duration', () => {
    service.showSuccess('done', 'Undo', 8000);
    expect(snackBar.open).toHaveBeenLastCalledWith('done', 'Undo', { duration: 8000 });
  });
});
