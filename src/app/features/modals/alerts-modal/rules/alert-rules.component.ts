import { Component, inject, signal, computed, ChangeDetectionStrategy } from '@angular/core';
import { FormatDatePipe } from '@app/pipes';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';

import { AlertService } from 'src/app/services/alerts/alert.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { alertSeverityTone, AlertAction, AlertRule } from '@app/types';
import { SearchContainerComponent } from 'src/app/shared/components/search-container/search-container.component';
import { MatDialog } from '@angular/material/dialog';
import { AlertRuleEditorComponent } from './alert-rules-editor/alert-rule-editor.component';

import { PillDirective } from '../../../../shared/directives/pill.directive';

/** A filter of a rule: a text key for the app's own values, the name of anything else. */
interface FilterPill {
  title: string;
  key?: string;
  name?: string;
  icon?: string;
}

@Component({
  selector: 'app-alert-rules',
  imports: [
    FormatDatePipe,
    MatButtonModule,
    MatIconModule,
    MatSlideToggleModule,
    TranslatePipe,
    SearchContainerComponent,
    PillDirective,
  ],
  template: `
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

    <div class="list">
      @for (rule of visibleRules(); track rule.id) {
        <div class="card-row-item" [class.dimmed]="!rule.enabled">
          <div class="card-header">
            <div class="card-info-left">
              <mat-icon
                class="card-primary-icon"
                svgIcon="bell"
                [attr.data-tone]="severityTone(rule.severity_min)"
              ></mat-icon>
              <span class="card-title">
                <span class="card-title-text">{{ rule.name }}</span>
                @if (rule.last_fired) {
                  <span class="meta">
                    {{ 'alerts.lastFired' | translate }}
                    {{ rule.last_fired | formatDate: 'short' }} · {{ rule.fire_count }}×
                  </span>
                }
              </span>
            </div>
            <div class="card-info-right">
              <mat-slide-toggle
                [checked]="rule.enabled"
                [aria-label]="rule.name"
                (change)="toggleRule(rule, $event)"
                [attr.title]="
                  (rule.enabled ? 'automation.status.enabled' : 'automation.status.disabled')
                    | translate
                "
              ></mat-slide-toggle>
              <button
                type="button"
                class="action-button"
                (click)="openEditor(rule.id)"
                [attr.title]="'common.edit' | translate"
                [attr.aria-label]="'common.edit' | translate"
              >
                <mat-icon svgIcon="pen"></mat-icon>
              </button>
              <button
                type="button"
                class="action-button"
                (click)="deleteRule(rule)"
                [attr.title]="'common.delete' | translate"
                [attr.aria-label]="'common.delete' | translate"
              >
                <mat-icon svgIcon="trash"></mat-icon>
              </button>
            </div>
          </div>
          <!-- When it fires, and what it does then. -->
          <div class="pills">
            <span
              appPill
              size="sm"
              [tone]="severityTone(rule.severity_min)"
              [attr.title]="'alerts.rule.severityMin' | translate"
            >
              ≥ {{ 'alerts.severityLevels.' + rule.severity_min | translate }}
            </span>
            @for (filter of filterPills(rule); track filter.title + (filter.key ?? filter.name)) {
              <span appPill size="sm" tone="dim" [attr.title]="filter.title | translate">
                @if (filter.icon) {
                  <mat-icon [svgIcon]="filter.icon"></mat-icon>
                }
                <span>{{ filter.key ? (filter.key | translate) : filter.name }}</span>
              </span>
            } @empty {
              <span class="meta">{{ 'alerts.rule.allEvents' | translate }}</span>
            }
            <mat-icon class="then" svgIcon="right-arrow"></mat-icon>
            @for (action of actionsOf(rule); track action.id) {
              <span appPill size="sm" tone="accent" [attr.title]="action.name">
                <mat-icon [svgIcon]="alerts.getActionIcon(action.kind)"></mat-icon>
                <span>{{ action.name }}</span>
              </span>
            } @empty {
              <span class="meta">{{ 'alerts.rule.actionRequired' | translate }}</span>
            }
          </div>
        </div>
      } @empty {
        @if (alerts.isLoading()) {
          <div class="loading-container">
            <mat-icon svgIcon="spinner" class="colorful-spinner"></mat-icon>
          </div>
        } @else if (searchTerm()) {
          <div class="empty-state">
            <span>{{ 'shared.search.title' | translate }}</span>
          </div>
        } @else {
          <div class="empty-state">
            <mat-icon svgIcon="bell"></mat-icon>
            <span>{{ 'alerts.noRules' | translate }}</span>
            <p>{{ 'alerts.noRulesHint' | translate }}</p>
          </div>
        }
      }
    </div>
  `,
  styleUrl: '../../../../styles/_alert-list.scss',
  styles: `
    .then {
      width: var(--icon-size-sm);
      height: var(--icon-size-sm);
      color: var(--dim-color);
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
  readonly severityTone = alertSeverityTone;

  readonly visibleRules = computed(() => {
    const term = this.searchTerm().toLowerCase();
    return term
      ? this.alerts.rules().filter(r => r.name.toLowerCase().includes(term))
      : this.alerts.rules();
  });

  filterPills(rule: AlertRule): FilterPill[] {
    const named = (title: string, icon: string, names: string[]): FilterPill[] =>
      names.map(name => ({ title, icon, name }));
    const workflows = rule.workflow_filter?.length ?? 0;
    return [
      ...rule.event_filter.map(kind => ({
        title: 'alerts.rule.eventFilter',
        key: `alerts.events.${kind}`,
      })),
      ...rule.stage_filter.map(stage => ({
        title: 'alerts.rule.stageFilter',
        key: `alerts.stages.${stage}`,
      })),
      ...rule.origin_filter.map(origin => ({
        title: 'alerts.origins.title',
        key: `alerts.origins.${origin}`,
      })),
      ...named('alerts.rule.backendFilter', 'database', rule.backend_filter),
      ...named('alerts.rule.profileFilter', 'user', rule.profile_filter),
      ...named('alerts.rule.workflowFilter', 'workflow', workflows ? [`${workflows}`] : []),
      ...named('alerts.rule.remoteFilter', 'server', rule.remote_filter),
    ];
  }

  /** The actions the rule runs. One that was deleted stays in the rule, and does nothing. */
  actionsOf(rule: AlertRule): AlertAction[] {
    const actions = this.alerts.actionsMap();
    return rule.action_ids.flatMap(id => actions.get(id) ?? []);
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
