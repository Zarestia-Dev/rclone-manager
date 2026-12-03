import { Component, inject, signal, computed, ChangeDetectionStrategy } from '@angular/core';
import { FormatDatePipe } from '@app/pipes';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTableModule } from '@angular/material/table';
import { TranslatePipe } from '@ngx-translate/core';

import { AlertService } from 'src/app/services/alerts/alert.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { alertSeverityTone, AlertSeverity } from '@app/types';
import { SearchContainerComponent } from 'src/app/shared/components/search-container/search-container.component';

import { PillDirective } from '../../../../shared/directives/pill.directive';

@Component({
  selector: 'app-alert-history',
  imports: [
    FormatDatePipe,
    MatButtonModule,
    MatIconModule,
    MatTableModule,
    TranslatePipe,
    SearchContainerComponent,
    PillDirective,
  ],
  template: `
    <div class="list-container">
      <div class="toolbar">
        <div class="quick-filters">
          <button
            type="button"
            appPill
            tone="primary"
            [selected]="!alerts.filter().severity"
            (click)="setSeverityFilter(undefined)"
          >
            {{ 'common.all' | translate }}
          </button>

          @for (sev of severities; track sev) {
            <button
              type="button"
              appPill
              [tone]="severityTone(sev)"
              [selected]="alerts.filter().severity === sev"
              (click)="setSeverityFilter(sev)"
            >
              {{ 'alerts.severityLevels.' + sev | translate }}
            </button>
          }
        </div>

        <span appPill size="sm" [tone]="alerts.unacknowledged() > 0 ? 'warn' : 'dim'">
          <mat-icon svgIcon="bell"></mat-icon>
          <strong>{{ alerts.unacknowledged() }}</strong>
          {{ 'alerts.unacknowledged' | translate }}
        </span>

        <div class="spacer"></div>

        <button
          type="button"
          matIconButton
          (click)="searchVisible.set(!searchVisible())"
          [attr.title]="'shared.search.toggle' | translate"
          [attr.aria-label]="'shared.search.toggle' | translate"
        >
          <mat-icon svgIcon="search"></mat-icon>
        </button>

        <button
          type="button"
          matIconButton
          (click)="acknowledgeAll()"
          [disabled]="alerts.unacknowledged() === 0"
          [attr.title]="'alerts.acknowledgeAll' | translate"
          [attr.aria-label]="'alerts.acknowledgeAll' | translate"
        >
          <mat-icon svgIcon="done-all"></mat-icon>
        </button>

        <button
          type="button"
          matIconButton
          (click)="clearHistory()"
          [disabled]="alerts.history().length === 0"
          [attr.title]="'alerts.clearHistory' | translate"
          [attr.aria-label]="'alerts.clearHistory' | translate"
        >
          <mat-icon svgIcon="trash"></mat-icon>
        </button>
      </div>

      <app-search-container
        [visible]="searchVisible()"
        [searchText]="searchTerm()"
        (searchTextChange)="searchTerm.set($event)"
      ></app-search-container>

      <!-- Table -->
      <div class="table-wrap" [class.loading]="alerts.isLoading()">
        <!-- Loading -->
        @if (alerts.isLoading() && alerts.history().length === 0) {
          <div class="empty-state">
            <mat-icon svgIcon="spinner" class="colorful-spinner"></mat-icon>
          </div>
        }

        <!-- Empty -->
        @if (!alerts.isLoading() && alerts.history().length === 0) {
          <div class="empty-state">
            <mat-icon svgIcon="bell"></mat-icon>
            <span>{{ 'alerts.noHistory' | translate }}</span>
            <p>{{ 'alerts.noHistoryDesc' | translate }}</p>
          </div>
        } @else if (visibleHistory().length === 0 && alerts.history().length > 0) {
          <div class="empty-state">
            <span>{{ 'shared.search.title' | translate }}</span>
          </div>
        }

        <!-- Data -->
        @if (visibleHistory().length > 0) {
          <table mat-table [dataSource]="visibleHistory()">
            <!-- Severity -->
            <ng-container matColumnDef="severity">
              <th mat-header-cell *matHeaderCellDef>{{ 'alerts.severity' | translate }}</th>
              <td mat-cell *matCellDef="let alert" [attr.data-tone]="severityTone(alert.severity)">
                <span appPill size="xs" [tone]="severityTone(alert.severity)">
                  {{ 'alerts.severityLevels.' + alert.severity | translate }}
                </span>
              </td>
            </ng-container>

            <!-- Time -->
            <ng-container matColumnDef="time">
              <th mat-header-cell *matHeaderCellDef>{{ 'common.time' | translate }}</th>
              <td mat-cell *matCellDef="let alert">
                <span class="date">{{ alert.timestamp | formatDate: 'date' }}</span>
                <span class="time-val">{{ alert.timestamp | formatDate: 'clock' }}</span>
              </td>
            </ng-container>

            <!-- Content -->
            <ng-container matColumnDef="content">
              <th mat-header-cell *matHeaderCellDef>{{ 'common.description' | translate }}</th>
              <td mat-cell *matCellDef="let alert">
                <div class="content-top">
                  <span class="alert-title">{{ alert.title }}</span>
                  @if (alert.operation) {
                    <span appPill size="xs" tone="purple">{{ alert.operation }}</span>
                  }
                </div>
                <span class="alert-body">{{ alert.body }}</span>
              </td>
            </ng-container>

            <!-- Meta / context -->
            <ng-container matColumnDef="meta">
              <th mat-header-cell *matHeaderCellDef>{{ 'common.context' | translate }}</th>
              <td mat-cell *matCellDef="let alert">
                <div class="meta-item" [attr.title]="'alerts.ruleLabel' | translate">
                  <mat-icon svgIcon="check-list"></mat-icon>
                  <span>{{ alert.rule_name }}</span>
                </div>
                @if (alert.profile) {
                  <div class="meta-item" [attr.title]="alert.profile">
                    <mat-icon svgIcon="user"></mat-icon>
                    <span>{{ alert.profile }}</span>
                  </div>
                }
                @if (alert.remote) {
                  <div class="meta-item" [attr.title]="alert.remote">
                    <mat-icon svgIcon="server"></mat-icon>
                    <span>{{ alert.remote }}</span>
                  </div>
                }
                @if (alert.backend) {
                  <div class="meta-item" [attr.title]="alert.backend">
                    <mat-icon svgIcon="database"></mat-icon>
                    <span>{{ alert.backend }}</span>
                  </div>
                }
                @if (alert.workflow; as workflow) {
                  <div class="meta-item" [attr.title]="workflow.name">
                    <mat-icon svgIcon="workflow"></mat-icon>
                    <span>{{ workflow.name }}</span>
                  </div>
                }
              </td>
            </ng-container>

            <!-- Row actions -->
            <ng-container matColumnDef="actions">
              <th mat-header-cell *matHeaderCellDef></th>
              <td mat-cell *matCellDef="let alert">
                <div class="row-actions">
                  <span appPill tone="dim">
                    {{ 'alerts.events.' + alert.event_kind | translate }}
                  </span>

                  @if (alert.action_results.length > 0) {
                    <div class="action-results">
                      @for (res of alert.action_results; track res.action_id) {
                        <mat-icon
                          [svgIcon]="res.success ? 'check-circle' : 'circle-xmark'"
                          [attr.data-tone]="res.success ? 'primary' : 'warn'"
                          [attr.title]="res.action_name + (res.error ? ': ' + res.error : '')"
                        ></mat-icon>
                      }
                    </div>
                  }

                  <button
                    type="button"
                    matIconButton
                    [disabled]="alert.acknowledged"
                    (click)="acknowledge(alert.id)"
                    [attr.title]="'common.acknowledge' | translate"
                    [attr.aria-label]="'common.acknowledge' | translate"
                  >
                    <mat-icon
                      svgIcon="check-circle"
                      [attr.data-tone]="alert.acknowledged ? 'primary' : null"
                    ></mat-icon>
                  </button>
                </div>
              </td>
            </ng-container>

            <tr mat-header-row *matHeaderRowDef="displayedColumns; sticky: true"></tr>
            <tr
              mat-row
              *matRowDef="let row; columns: displayedColumns"
              [class.row-acked]="row.acknowledged"
            ></tr>
          </table>
        }
      </div>
    </div>
  `,
  styleUrl: '../../../../styles/_alert-list.scss',
  styles: `
    .spacer {
      flex: 1;
    }

    .quick-filters {
      display: flex;
      align-items: center;
      gap: var(--space-xs);
      flex-wrap: wrap;
    }

    table {
      min-width: 800px;
    }

    .table-wrap .mat-mdc-cell {
      vertical-align: top;
    }

    .mat-mdc-row.row-acked {
      opacity: 0.45;
    }

    .mat-column-severity {
      width: 88px;
    }
    .mat-column-time {
      width: 100px;
    }
    .mat-column-content {
      min-width: 260px;
    }
    .mat-column-meta {
      width: 170px;
    }
    .mat-column-actions {
      width: 160px;
    }

    .date {
      display: block;
      font-size: var(--font-size-xs);
      font-weight: 600;
      color: var(--window-fg-color);
      white-space: nowrap;
    }

    .time-val {
      display: block;
      font-size: var(--font-size-xs);
      color: var(--dim-color);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .content-top {
      display: flex;
      align-items: center;
      gap: var(--space-xs);
      min-width: 0;
      flex-wrap: wrap;
      margin-bottom: 2px;
    }

    .alert-title {
      font-size: var(--font-size-md);
      font-weight: 600;
      color: var(--window-fg-color);
      word-break: break-word;
    }

    .alert-body {
      font-size: var(--font-size-sm);
      color: var(--dim-color);
      word-break: break-word;
      line-height: 1.4;
    }

    .meta-item {
      display: flex;
      align-items: center;
      gap: var(--space-xs);
      font-size: var(--font-size-sm);
      color: var(--dim-color);
      line-height: 1.6;

      mat-icon {
        width: var(--icon-size-sm);
        height: var(--icon-size-sm);
        font-size: var(--icon-size-sm);
        opacity: 0.6;
      }
    }

    .row-actions {
      flex-wrap: wrap;
      justify-content: flex-start;
      gap: var(--space-xs);
      padding: var(--space-xs) 0;
    }

    .action-results {
      display: flex;
      align-items: center;
      gap: var(--space-xxs);

      mat-icon {
        width: var(--icon-size-sm);
        height: var(--icon-size-sm);
        font-size: var(--icon-size-sm);
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlertHistoryComponent {
  public readonly alerts = inject(AlertService);
  private readonly notificationService = inject(NotificationService);

  readonly searchVisible = signal(false);
  readonly searchTerm = signal('');
  readonly displayedColumns = ['severity', 'time', 'content', 'meta', 'actions'];
  readonly severities: AlertSeverity[] = ['critical', 'high', 'average', 'warning', 'info'];
  readonly severityTone = alertSeverityTone;

  readonly visibleHistory = computed(() => {
    const term = this.searchTerm().toLowerCase();
    return term
      ? this.alerts
          .history()
          .filter(a =>
            [a.title, a.body, a.rule_name, a.operation, a.remote, a.profile, a.workflow?.name].some(
              text => text?.toLowerCase().includes(term)
            )
          )
      : this.alerts.history();
  });

  setSeverityFilter(severity: AlertSeverity | undefined): void {
    this.alerts.filter.update(f => ({ ...f, severity }));
    this.alerts.fetchHistory();
  }

  async acknowledge(id: string): Promise<void> {
    try {
      await this.alerts.acknowledgeAlert(id);
    } catch (error) {
      this.notificationService.showError(error);
    }
  }

  async acknowledgeAll(): Promise<void> {
    try {
      await this.alerts.acknowledgeAllAlerts();
    } catch (error) {
      this.notificationService.showError(error);
    }
  }

  async clearHistory(): Promise<void> {
    const confirmed = await this.notificationService.confirmModal(
      'alerts.clearHistory',
      'alerts.clearHistoryConfirm',
      'common.delete',
      'common.cancel'
    );
    if (!confirmed) return;
    try {
      await this.alerts.clearAlertHistory();
    } catch (error) {
      this.notificationService.showError(error);
    }
  }
}
