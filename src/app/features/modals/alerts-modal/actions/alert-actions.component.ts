import {
  Component,
  inject,
  signal,
  computed,
  output,
  ChangeDetectionStrategy,
} from '@angular/core';
import { MatTableModule } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { AlertService } from 'src/app/services/alerts/alert.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { AlertAction } from '@app/types';
import { SearchContainerComponent } from 'src/app/shared/components/search-container/search-container.component';
import { MatDialog } from '@angular/material/dialog';
import { AlertActionEditorComponent } from './alert-action-editor/alert-action-editor.component';
import { TiaSaysComponent } from 'src/app/shared/components/tia-says/tia-says.component';
import { PillDirective } from '../../../../shared/directives/pill.directive';

@Component({
  selector: 'app-alert-actions',
  imports: [
    MatTableModule,
    MatButtonModule,
    MatIconModule,
    MatSlideToggleModule,
    TranslatePipe,
    SearchContainerComponent,
    PillDirective,
    TiaSaysComponent,
  ],
  template: `
    <div class="list-container">
      <!-- Toolbar -->
      <div class="toolbar">
        <button
          matIconButton
          (click)="searchVisible.set(!searchVisible())"
          [attr.title]="'shared.search.toggle' | translate"
        >
          <mat-icon svgIcon="search"></mat-icon>
        </button>

        <button matButton="filled" data-tia="new-alert-action" (click)="openEditor()">
          <mat-icon svgIcon="plus"></mat-icon>
          {{ 'alerts.createAction' | translate }}
        </button>
      </div>

      <app-search-container
        [visible]="searchVisible()"
        [searchText]="searchTerm()"
        (searchTextChange)="searchTerm.set($event)"
      ></app-search-container>

      @if (unusedAction(); as action) {
        <app-tia-says [topic]="action.id">
          <p>{{ 'alerts.unusedAction' | translate: { name: action.name } }}</p>
          <button matButton="tonal" (click)="openRules.emit()">
            <mat-icon svgIcon="filter"></mat-icon>
            {{ 'alerts.rules' | translate }}
          </button>
        </app-tia-says>
      }

      <div class="table-wrap" [class.loading]="alerts.isLoading()">
        <!-- Loading -->
        @if (alerts.isLoading() && alerts.actions().length === 0) {
          <div class="empty-state">
            <mat-icon svgIcon="spinner" class="colorful-spinner"></mat-icon>
          </div>
        }

        <!-- Empty -->
        @if (!alerts.isLoading() && alerts.actions().length === 0) {
          <div class="empty-state">
            <mat-icon svgIcon="bolt"></mat-icon>
            <span>{{ 'alerts.noActions' | translate }}</span>
            <p>{{ 'alerts.noActionsHint' | translate }}</p>
          </div>
        } @else if (visibleActions().length === 0 && alerts.actions().length > 0) {
          <div class="empty-state">
            <span>{{ 'shared.search.title' | translate }}</span>
          </div>
        }

        <!-- Table -->
        @if (visibleActions().length > 0) {
          <table mat-table [dataSource]="visibleActions()">
            <!-- Kind -->
            <ng-container matColumnDef="kind">
              <th mat-header-cell *matHeaderCellDef>
                {{ 'alerts.action.kind' | translate }}
              </th>
              <td mat-cell *matCellDef="let action">
                <span appPill tone="dim">
                  <mat-icon [svgIcon]="alerts.getActionIcon(action.kind)"></mat-icon>
                  {{ 'alerts.action.' + action.kind | translate }}
                </span>
              </td>
            </ng-container>

            <!-- Name -->
            <ng-container matColumnDef="name">
              <th mat-header-cell *matHeaderCellDef>
                {{ 'common.name' | translate }}
              </th>
              <td mat-cell *matCellDef="let action">
                <!-- ⚠ No | translate here — action.name is a user string, not an i18n key -->
                <span class="action-name">{{ action.name }}</span>
              </td>
            </ng-container>

            <!-- Status -->
            <ng-container matColumnDef="status">
              <th mat-header-cell *matHeaderCellDef>
                {{ 'common.status' | translate }}
              </th>
              <td mat-cell *matCellDef="let action">
                <mat-slide-toggle
                  [checked]="action.enabled"
                  (change)="toggleAction(action, $event)"
                  [attr.title]="
                    (action.enabled ? 'automation.status.enabled' : 'automation.status.disabled')
                      | translate
                  "
                ></mat-slide-toggle>
              </td>
            </ng-container>

            <!-- Row actions -->
            <ng-container matColumnDef="actions">
              <th mat-header-cell *matHeaderCellDef></th>
              <td mat-cell *matCellDef="let action">
                <div class="row-actions">
                  <!-- Test -->
                  <button
                    matIconButton
                    (click)="testAction(action)"
                    [attr.title]="'alerts.testAction' | translate"
                    [disabled]="alerts.testingActionIds().has(action.id)"
                  >
                    @if (alerts.testingActionIds().has(action.id)) {
                      <mat-icon svgIcon="spinner" class="colorful-spinner"></mat-icon>
                    } @else {
                      <mat-icon svgIcon="play"></mat-icon>
                    }
                  </button>

                  <!-- Edit -->
                  <button
                    matIconButton
                    (click)="openEditor(action.id)"
                    [attr.title]="'common.edit' | translate"
                  >
                    <mat-icon svgIcon="pen"></mat-icon>
                  </button>

                  <!-- Delete -->
                  <button
                    matIconButton
                    (click)="deleteAction(action)"
                    [attr.title]="'common.delete' | translate"
                  >
                    <mat-icon svgIcon="trash"></mat-icon>
                  </button>
                </div>
              </td>
            </ng-container>

            <tr mat-header-row *matHeaderRowDef="displayedColumns; sticky: true"></tr>
            <tr
              mat-row
              *matRowDef="let row; columns: displayedColumns"
              [class.row-disabled]="!row.enabled"
            ></tr>
          </table>
        }
      </div>
    </div>
  `,
  styleUrl: '../../../../styles/_alert-list.scss',
  styles: `
    table {
      min-width: 640px;
    }

    .mat-mdc-row.row-disabled {
      opacity: 0.5;
    }

    .mat-column-kind {
      width: 160px;
    }
    .mat-column-name {
      min-width: 180px;
    }
    .mat-column-status {
      width: 90px;
    }
    .mat-column-actions {
      width: 136px;
    }

    app-tia-says {
      margin: 0 var(--space-md) var(--space-md);

      p {
        margin: 0 0 var(--space-sm);
      }
    }

    .action-name {
      font-weight: 600;
      font-size: var(--font-size-md);
      color: var(--window-fg-color);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlertActionsComponent {
  public readonly alerts = inject(AlertService);
  private readonly dialog = inject(MatDialog);
  private readonly notificationService = inject(NotificationService);
  private readonly backendTranslation = inject(BackendTranslationService);
  private readonly translate = inject(TranslateService);

  readonly openRules = output<void>();

  /** An action that no rule uses never runs; people add one and wait for a message in vain. */
  readonly unusedAction = computed(() => {
    const used = new Set(this.alerts.rules().flatMap(rule => rule.action_ids));
    return this.alerts.actions().find(({ id, enabled }) => enabled && !used.has(id));
  });

  readonly searchVisible = signal(false);
  readonly searchTerm = signal('');
  readonly displayedColumns = ['kind', 'name', 'status', 'actions'];

  readonly visibleActions = computed(() => {
    const term = this.searchTerm().toLowerCase();
    return term
      ? this.alerts.actions().filter(a => a.name.toLowerCase().includes(term))
      : this.alerts.actions();
  });

  openEditor(actionId?: string): void {
    this.dialog
      .open(AlertActionEditorComponent, {
        width: '600px',
        maxHeight: '80vh',
        data: { actionId },
        panelClass: 'mobile-sheet-dialog',
      })
      .afterClosed()
      .subscribe(async (action?: AlertAction) => {
        if (!action) return;
        try {
          await this.alerts.saveAlertAction(action);
        } catch (error) {
          this.notificationService.showError(error);
        }
      });
  }

  async deleteAction(action: AlertAction): Promise<void> {
    const confirmed = await this.notificationService.confirmModal(
      'common.delete',
      'alerts.deleteActionConfirm',
      'common.delete',
      'common.cancel'
    );
    if (!confirmed) return;
    try {
      await this.alerts.deleteAlertAction(action.id);
    } catch (error) {
      this.notificationService.showError(error);
    }
  }

  async toggleAction(action: AlertAction, event: MatSlideToggleChange): Promise<void> {
    try {
      await this.alerts.saveAlertAction({ ...action, enabled: event.checked });
    } catch (error) {
      event.source.checked = action.enabled;
      this.notificationService.showError(error);
    }
  }

  async testAction(action: AlertAction): Promise<void> {
    try {
      await this.alerts.testAlertAction(action.id);
      this.notificationService.showSuccess(this.translate.instant('alerts.testActionSuccess'));
    } catch (error) {
      this.notificationService.showError(
        this.translate.instant('alerts.testActionError', {
          error: this.backendTranslation.translateBackendMessage(error),
        })
      );
    }
  }
}
