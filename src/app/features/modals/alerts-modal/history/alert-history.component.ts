import { Component, inject, signal, computed, ChangeDetectionStrategy } from '@angular/core';
import { FormatDatePipe } from '@app/pipes';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';

import { AlertService } from 'src/app/services/alerts/alert.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import {
  alertSeverityTone,
  AlertRecord,
  AlertSeverity,
  OPERATION_TONE,
  PillTone,
} from '@app/types';
import { SearchContainerComponent } from 'src/app/shared/components/search-container/search-container.component';

import { PillDirective } from '../../../../shared/directives/pill.directive';

@Component({
  selector: 'app-alert-history',
  imports: [
    FormatDatePipe,
    MatButtonModule,
    MatIconModule,
    TranslatePipe,
    SearchContainerComponent,
    PillDirective,
  ],
  template: `
    <div class="toolbar">
      <div class="quick-filters hide-scrollbar">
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

    <div class="list">
      @for (alert of visibleHistory(); track alert.id) {
        <div class="card-row-item" [class.dimmed]="alert.acknowledged">
          <div class="card-header">
            <div class="card-info-left">
              <mat-icon
                class="card-primary-icon"
                svgIcon="bell"
                [attr.data-tone]="severityTone(alert.severity)"
              ></mat-icon>
              <span class="card-title-text">{{ alert.title }}</span>
              <span appPill size="xs" [tone]="severityTone(alert.severity)">
                {{ 'alerts.severityLevels.' + alert.severity | translate }}
              </span>
            </div>
            <div class="card-info-right">
              <time class="meta">{{ alert.timestamp | formatDate: 'short' }}</time>
              @if (!alert.acknowledged) {
                <button
                  type="button"
                  class="action-button"
                  (click)="acknowledge(alert.id)"
                  [attr.title]="'common.acknowledge' | translate"
                  [attr.aria-label]="'common.acknowledge' | translate"
                >
                  <mat-icon svgIcon="done-all"></mat-icon>
                </button>
              }
            </div>
          </div>
          <span class="meta">{{ alert.body }}</span>
          @for (res of alert.action_results; track res.action_id) {
            @if (res.error) {
              <div class="error-entry">
                <mat-icon svgIcon="circle-exclamation"></mat-icon>
                <span
                  >{{ res.action_name }}:
                  {{ backendTranslation.translateBackendMessage(res.error) }}</span
                >
              </div>
            }
          }
          <div class="pills">
            @if (alert.operation) {
              <span appPill size="xs" [tone]="operationTone(alert)">
                {{ operationName(alert) | translate }}
              </span>
            } @else {
              <span appPill size="xs" tone="dim">
                {{ 'alerts.events.' + alert.event_kind | translate }}
              </span>
            }
            @for (item of context(alert); track $index) {
              <span appPill size="xs" tone="dim" [attr.title]="item.title | translate">
                <mat-icon [svgIcon]="item.icon" [attr.data-tone]="item.tone"></mat-icon>
                <span>{{ item.name }}</span>
              </span>
            }
          </div>
        </div>
      } @empty {
        @if (alerts.isLoading()) {
          <div class="loading-container">
            <mat-icon svgIcon="spinner" class="colorful-spinner"></mat-icon>
          </div>
        } @else if (searchTerm() || alerts.filter().severity) {
          <div class="empty-state">
            <span>{{ 'shared.search.title' | translate }}</span>
          </div>
        } @else {
          <div class="empty-state">
            <mat-icon svgIcon="bell"></mat-icon>
            <span>{{ 'alerts.noHistory' | translate }}</span>
            <p>{{ 'alerts.noHistoryDesc' | translate }}</p>
          </div>
        }
      }
    </div>
  `,
  styleUrl: '../../../../styles/_alert-list.scss',
  styles: `
    /* One line at every width: what does not fit is reached by scrolling. */
    .quick-filters {
      flex: 1;
      display: flex;
      gap: var(--space-xs);
      min-width: 0;
      padding: var(--space-xxs);
      overflow-x: auto;

      button {
        flex-shrink: 0;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlertHistoryComponent {
  public readonly alerts = inject(AlertService);
  private readonly notificationService = inject(NotificationService);
  protected readonly backendTranslation = inject(BackendTranslationService);

  readonly searchVisible = signal(false);
  readonly searchTerm = signal('');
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

  /** The text key of the operation of a job or an automation; other events name it themselves. */
  operationName({ event_kind, operation = '' }: AlertRecord): string {
    const isOperation = event_kind === 'job' || event_kind === 'automation';
    return isOperation ? `notification.jobTypes.${operation.toLowerCase()}` : operation;
  }

  /** The rule that fired, the actions that delivered the alert, and what it is about. */
  context(alert: AlertRecord): { icon: string; title: string; name: string; tone?: PillTone }[] {
    const { profile, remote, backend, workflow } = alert;
    return [
      { icon: 'check-list', title: 'alerts.ruleLabel', name: alert.rule_name },
      ...alert.action_results
        .filter(({ success }) => success)
        .map(({ action_name: name }) => ({
          icon: 'check-circle',
          title: 'alerts.stages.succeeded',
          name,
          tone: 'primary' as const,
        })),
      ...(
        [
          ['user', 'alerts.rule.profileFilter', profile],
          ['server', 'alerts.rule.remoteFilter', remote],
          ['database', 'alerts.rule.backendFilter', backend],
          ['workflow', 'alerts.rule.workflowFilter', workflow?.name],
        ] as const
      ).flatMap(([icon, title, name]) => (name ? [{ icon, title, name }] : [])),
    ];
  }

  operationTone({ operation = '' }: AlertRecord): PillTone {
    return OPERATION_TONE[operation.toLowerCase()] ?? 'dim';
  }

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
