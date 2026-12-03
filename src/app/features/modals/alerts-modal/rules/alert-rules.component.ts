import { Component, inject, signal, computed, ChangeDetectionStrategy } from '@angular/core';
import { FormatDatePipe } from '@app/pipes';
import { MatTableModule } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';

import { AlertService } from 'src/app/services/alerts/alert.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { alertSeverityTone, AlertRule } from '@app/types';
import { SearchContainerComponent } from 'src/app/shared/components/search-container/search-container.component';
import { MatDialog } from '@angular/material/dialog';
import { AlertRuleEditorComponent } from './alert-rules-editor/alert-rule-editor.component';

import { PillDirective } from '../../../../shared/directives/pill.directive';

@Component({
  selector: 'app-alert-rules',
  imports: [
    FormatDatePipe,
    MatTableModule,
    MatButtonModule,
    MatIconModule,
    MatSlideToggleModule,
    TranslatePipe,
    SearchContainerComponent,
    PillDirective,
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

        <button matButton="filled" (click)="openEditor()">
          <mat-icon svgIcon="plus"></mat-icon>
          {{ 'alerts.createRule' | translate }}
        </button>
      </div>

      <app-search-container
        [visible]="searchVisible()"
        [searchText]="searchTerm()"
        (searchTextChange)="searchTerm.set($event)"
      ></app-search-container>

      <div class="table-wrap" [class.loading]="alerts.isLoading()">
        <!-- Loading -->
        @if (alerts.isLoading() && alerts.rules().length === 0) {
          <div class="empty-state">
            <mat-icon svgIcon="spinner" class="colorful-spinner"></mat-icon>
          </div>
        }

        <!-- Empty -->
        @if (!alerts.isLoading() && alerts.rules().length === 0) {
          <div class="empty-state">
            <mat-icon svgIcon="bell"></mat-icon>
            <span>{{ 'alerts.noRules' | translate }}</span>
            <p>{{ 'alerts.noRulesHint' | translate }}</p>
          </div>
        } @else if (visibleRules().length === 0 && alerts.rules().length > 0) {
          <div class="empty-state">
            <span>{{ 'shared.search.title' | translate }}</span>
          </div>
        }

        <!-- Table -->
        @if (visibleRules().length > 0) {
          <table mat-table [dataSource]="visibleRules()">
            <!-- Severity -->
            <ng-container matColumnDef="severity">
              <th mat-header-cell *matHeaderCellDef>
                {{ 'alerts.severity' | translate }}
              </th>
              <td
                mat-cell
                *matCellDef="let rule"
                [attr.data-tone]="severityTone(rule.severity_min)"
              >
                <span appPill size="xs" [tone]="severityTone(rule.severity_min)">
                  {{ 'alerts.severityLevels.' + rule.severity_min | translate }}
                </span>
              </td>
            </ng-container>

            <!-- Name -->
            <ng-container matColumnDef="name">
              <th mat-header-cell *matHeaderCellDef>
                {{ 'common.name' | translate }}
              </th>
              <td mat-cell *matCellDef="let rule">
                <span class="rule-name">{{ rule.name }}</span>
                <div class="rule-meta">
                  @if (rule.fire_count > 0) {
                    <span class="fire-count">
                      <mat-icon svgIcon="bolt"></mat-icon>
                      {{ rule.fire_count }}
                    </span>
                  }
                  @if (rule.last_fired) {
                    <span class="last-fired">
                      {{ 'alerts.lastFired' | translate }}
                      {{ rule.last_fired | formatDate: 'short' }}
                    </span>
                  }
                </div>
              </td>
            </ng-container>

            <!-- Filters -->
            <ng-container matColumnDef="filters">
              <th mat-header-cell *matHeaderCellDef>
                {{ 'alerts.rule.filters' | translate }}
              </th>
              <td mat-cell *matCellDef="let rule">
                <div class="filters-cell">
                  @if (takesEveryEvent(rule)) {
                    <span class="no-filters">{{ 'alerts.rule.allEvents' | translate }}</span>
                  }
                  @if (rule.event_filter.length > 0) {
                    <div class="filter-group">
                      @for (kind of rule.event_filter; track kind) {
                        <span appPill tone="dim">
                          {{ 'alerts.events.' + kind | translate }}
                        </span>
                      }
                    </div>
                  }
                  @if (rule.stage_filter.length > 0) {
                    <div class="filter-group">
                      @for (stage of rule.stage_filter; track stage) {
                        <span appPill tone="dim">
                          {{ 'alerts.stages.' + stage | translate }}
                        </span>
                      }
                    </div>
                  }
                  @if (rule.origin_filter.length > 0) {
                    <div class="filter-group">
                      @for (origin of rule.origin_filter; track origin) {
                        <span appPill tone="dim">
                          {{ 'alerts.origins.' + origin | translate }}
                        </span>
                      }
                    </div>
                  }
                  @if (rule.backend_filter.length > 0) {
                    <div class="filter-group">
                      @for (backend of rule.backend_filter; track backend) {
                        <span appPill tone="accent">
                          <mat-icon svgIcon="database"></mat-icon>
                          {{ backend }}
                        </span>
                      }
                    </div>
                  }
                  @if (rule.profile_filter.length > 0) {
                    <div class="filter-group">
                      @for (profile of rule.profile_filter; track profile) {
                        <span appPill tone="accent">
                          <mat-icon svgIcon="user"></mat-icon>
                          {{ profile }}
                        </span>
                      }
                    </div>
                  }
                  @if (rule.workflow_filter?.length > 0) {
                    <div class="filter-group">
                      <span appPill tone="accent">
                        <mat-icon svgIcon="workflow"></mat-icon>
                        {{ 'alerts.rule.workflowFilter' | translate }}:
                        {{ rule.workflow_filter.length }}
                      </span>
                    </div>
                  }
                  @if (rule.remote_filter.length > 0) {
                    <div class="filter-group">
                      @for (rem of rule.remote_filter; track rem) {
                        <span appPill tone="accent">
                          <mat-icon svgIcon="server"></mat-icon>
                          {{ rem }}
                        </span>
                      }
                    </div>
                  }
                </div>
              </td>
            </ng-container>

            <!-- Triggers / linked actions -->
            <ng-container matColumnDef="triggers">
              <th mat-header-cell *matHeaderCellDef>
                {{ 'alerts.rule.actions' | translate }}
              </th>
              <td mat-cell *matCellDef="let rule">
                <div class="triggers-cell">
                  @for (actionId of rule.action_ids; track actionId) {
                    @if (alerts.actionsMap().get(actionId); as action) {
                      <mat-icon
                        [svgIcon]="alerts.getActionIcon(action.kind)"
                        [attr.title]="action.name"
                        class="trigger-icon"
                      ></mat-icon>
                    }
                  }
                  @if (rule.action_ids.length === 0) {
                    <span class="no-value">—</span>
                  }
                </div>
              </td>
            </ng-container>

            <!-- Status -->
            <ng-container matColumnDef="status">
              <th mat-header-cell *matHeaderCellDef>
                {{ 'common.status' | translate }}
              </th>
              <td mat-cell *matCellDef="let rule">
                <mat-slide-toggle
                  [checked]="rule.enabled"
                  (change)="toggleRule(rule, $event)"
                  [attr.title]="
                    (rule.enabled ? 'automation.status.enabled' : 'automation.status.disabled')
                      | translate
                  "
                ></mat-slide-toggle>
              </td>
            </ng-container>

            <!-- Row actions -->
            <ng-container matColumnDef="actions">
              <th mat-header-cell *matHeaderCellDef></th>
              <td mat-cell *matCellDef="let rule">
                <div class="row-actions">
                  <button
                    matIconButton
                    (click)="openEditor(rule.id)"
                    [attr.title]="'common.edit' | translate"
                  >
                    <mat-icon svgIcon="pen"></mat-icon>
                  </button>
                  <button
                    matIconButton
                    (click)="deleteRule(rule)"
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
      min-width: 720px;
    }

    .mat-mdc-row.row-disabled {
      opacity: 0.5;
    }

    .mat-column-severity {
      width: 96px;
    }
    .mat-column-name {
      min-width: 180px;
    }
    .mat-column-filters {
      min-width: 200px;
    }
    .mat-column-triggers {
      width: 120px;
    }
    .mat-column-status {
      width: 80px;
    }
    .mat-column-actions {
      width: 96px;
    }

    .rule-name {
      font-weight: 600;
      font-size: var(--font-size-md);
      color: var(--window-fg-color);
      line-height: 1.3;
    }

    .rule-meta {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
      margin-top: 2px;
    }

    .fire-count {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      font-size: var(--font-size-xs);
      color: var(--dim-color);
      font-weight: 600;

      mat-icon {
        width: 12px;
        height: 12px;
        font-size: 12px;
        color: var(--orange);
      }
    }

    .last-fired {
      font-size: var(--font-size-xs);
      color: var(--dim-color);
    }

    .filters-cell {
      display: flex;
      flex-direction: column;
      gap: var(--space-xs);
    }

    .filter-group {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-xs);
    }

    .no-filters {
      font-size: var(--font-size-xs);
      color: var(--dim-color);
      font-style: italic;
    }

    .triggers-cell {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: var(--space-xs);
    }

    .trigger-icon {
      width: 18px;
      height: 18px;
      font-size: 18px;
      color: var(--dim-color);
      cursor: default;
    }

    .no-value {
      color: var(--dim-color);
      font-size: var(--font-size-xs);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlertRulesComponent {
  public readonly alerts = inject(AlertService);
  private readonly dialog = inject(MatDialog);
  private readonly notificationService = inject(NotificationService);

  readonly searchVisible = signal(false);
  readonly searchTerm = signal('');
  readonly displayedColumns = ['severity', 'name', 'filters', 'triggers', 'status', 'actions'];
  readonly severityTone = alertSeverityTone;

  readonly visibleRules = computed(() => {
    const term = this.searchTerm().toLowerCase();
    return term
      ? this.alerts.rules().filter(r => r.name.toLowerCase().includes(term))
      : this.alerts.rules();
  });

  /** A rule without any filter. */
  takesEveryEvent(rule: AlertRule): boolean {
    return [
      rule.event_filter,
      rule.stage_filter,
      rule.origin_filter,
      rule.remote_filter,
      rule.backend_filter,
      rule.profile_filter,
      rule.workflow_filter ?? [],
    ].every(filter => filter.length === 0);
  }

  openEditor(ruleId?: string): void {
    this.dialog
      .open(AlertRuleEditorComponent, {
        width: '600px',
        maxHeight: '80vh',
        data: { ruleId },
        panelClass: 'mobile-sheet-dialog',
      })
      .afterClosed()
      .subscribe(async (rule?: AlertRule) => {
        if (!rule) return;
        try {
          await this.alerts.saveAlertRule(rule);
        } catch (error) {
          this.notificationService.showError(error);
        }
      });
  }

  async deleteRule(rule: AlertRule): Promise<void> {
    const confirmed = await this.notificationService.confirmModal(
      'common.delete',
      'alerts.deleteRuleConfirm',
      'common.delete',
      'common.cancel'
    );
    if (!confirmed) return;
    try {
      await this.alerts.deleteAlertRule(rule.id);
    } catch (error) {
      this.notificationService.showError(error);
    }
  }

  async toggleRule(rule: AlertRule, event: MatSlideToggleChange): Promise<void> {
    try {
      await this.alerts.toggleAlertRule(rule.id, event.checked);
    } catch (error) {
      event.source.checked = rule.enabled;
      this.notificationService.showError(error);
    }
  }
}
