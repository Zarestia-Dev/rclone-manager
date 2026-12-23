import { inject, Injectable } from '@angular/core';
import { MatSnackBar, MatSnackBarRef } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { MatDialog, MatDialogConfig, MatDialogRef } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import type { ConfirmModalComponent } from '../../shared/modals/confirm-modal/confirm-modal.component';
import type {
  InputModalData,
  InputModalComponent,
} from '../../shared/modals/input-modal/input-modal.component';
import { ConfirmDialogData } from '@app/types';
import { BackendTranslationService } from '../i18n/backend-translation.service';

type NotificationSeverity = 'success' | 'error' | 'info' | 'warning';

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private snackBar = inject(MatSnackBar);
  private translate = inject(TranslateService);
  private dialog = inject(MatDialog);
  private backendTranslation = inject(BackendTranslationService);

  /** Default action label per severity. Success and info close by themselves and have none. */
  private static readonly DEFAULT_ACTION_KEY: Partial<Record<NotificationSeverity, string>> = {
    warning: 'common.close',
    error: 'common.close',
  };

  /** How long a warning or an error is kept from being replaced by a success or info message. */
  private static readonly READ_TIME_MS = 5000;

  /** The open snackbar: the same message is not shown again, and a problem is read before it goes. */
  private current?: {
    message: string;
    severity: NotificationSeverity;
    openedAt: number;
    ref: MatSnackBarRef<unknown>;
  };

  /** Default duration per severity (undefined = no auto-dismiss). */
  private static readonly DEFAULT_DURATION_MS: Record<NotificationSeverity, number | undefined> = {
    success: 3000,
    info: 3000,
    warning: 4000,
    error: undefined,
  };

  showSuccess(message: unknown, action?: string, duration?: number): void {
    this.show('success', message, action, duration);
  }

  showError(message: unknown, action?: string, duration?: number): void {
    this.show('error', message, action, duration);
  }

  showInfo(message: unknown, action?: string, duration?: number): void {
    this.show('info', message, action, duration);
  }

  showWarning(message: unknown, action?: string, duration?: number): void {
    this.show('warning', message, action, duration);
  }

  private show(
    severity: NotificationSeverity,
    message: unknown,
    action: string | undefined,
    duration: number | undefined
  ): void {
    const resolvedMessage = this.backendTranslation.translateBackendMessage(message);
    if (this.current && this.isRedundant(this.current, severity, resolvedMessage)) return;
    const actionKey = NotificationService.DEFAULT_ACTION_KEY[severity];
    const resolvedAction = action ?? (actionKey ? this.translate.instant(actionKey) : undefined);
    const resolvedDuration = duration ?? NotificationService.DEFAULT_DURATION_MS[severity];
    const ref = this.snackBar.open(resolvedMessage, resolvedAction, {
      duration: resolvedDuration,
    });
    this.current = { message: resolvedMessage, severity, openedAt: Date.now(), ref };
    ref.afterDismissed().subscribe(() => {
      if (this.current?.ref === ref) this.current = undefined;
    });
  }

  /** Closes the open message when it says `text`, because something else on the screen does now. */
  withdraw(text: string): void {
    if (this.current?.message.includes(text)) this.current.ref.dismiss();
  }

  /** A message that repeats the open one, or a good-news one that would wipe a fresh problem. */
  private isRedundant(
    open: NonNullable<NotificationService['current']>,
    severity: NotificationSeverity,
    message: string
  ): boolean {
    if (open.message === message) return true;
    const isProblem = open.severity === 'error' || open.severity === 'warning';
    const isGoodNews = severity === 'success' || severity === 'info';
    return isProblem && isGoodNews && Date.now() - open.openedAt < NotificationService.READ_TIME_MS;
  }

  async confirmModal(
    title: string,
    message: string,
    confirmText?: string,
    cancelText?: string,
    options?: Pick<ConfirmDialogData, 'icon' | 'color'>
  ): Promise<boolean> {
    const dialogData: ConfirmDialogData = {
      title,
      message,
      cancelText: cancelText ?? (confirmText ? 'common.no' : 'common.ok'),
      confirmText,
      ...options,
    };

    const dialogRef = await this.openConfirm(dialogData);
    const result = await firstValueFrom(dialogRef.afterClosed());
    return !!result;
  }

  async openConfirm(
    data: ConfirmDialogData,
    config: Partial<MatDialogConfig<ConfirmDialogData>> = {}
  ): Promise<MatDialogRef<ConfirmModalComponent, boolean>> {
    const { ConfirmModalComponent } =
      await import('../../shared/modals/confirm-modal/confirm-modal.component');
    return this.dialog.open(ConfirmModalComponent, {
      maxWidth: '480px',
      disableClose: true,
      data,
      ...config,
      panelClass: 'mobile-sheet-dialog',
    });
  }

  async openInput<T = unknown>(
    data: InputModalData,
    config: Partial<MatDialogConfig<InputModalData>> = {}
  ): Promise<MatDialogRef<InputModalComponent, T>> {
    const { InputModalComponent } =
      await import('../../shared/modals/input-modal/input-modal.component');
    return this.dialog.open(InputModalComponent, {
      minWidth: '362px',
      disableClose: true,
      data,
      ...config,
      panelClass: 'mobile-sheet-dialog',
    });
  }
}
