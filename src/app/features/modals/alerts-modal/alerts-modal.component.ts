import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { MatTabsModule } from '@angular/material/tabs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';

import { AlertsModalOptions } from 'src/app/services/ui/modal.service';
import { AlertService } from 'src/app/services/alerts/alert.service';
import { EscapeCloseDirective } from 'src/app/shared/directives/escape-close.directive';
import { PillDirective } from 'src/app/shared/directives/pill.directive';
import { AlertHistoryComponent } from './history/alert-history.component';
import { AlertRulesComponent } from './rules/alert-rules.component';
import { AlertActionsComponent } from './actions/alert-actions.component';

/** The tabs, in the order they are shown. */
const ALERTS_TAB = { history: 0, rules: 1, actions: 2 } as const;

@Component({
  selector: 'app-alerts-modal',
  hostDirectives: [EscapeCloseDirective],
  imports: [
    MatTabsModule,
    MatButtonModule,
    MatIconModule,
    TranslatePipe,
    PillDirective,
    AlertHistoryComponent,
    AlertRulesComponent,
    AlertActionsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header data-tauri-drag-region>
      <button tabindex="-1" aria-hidden="true">
        <mat-icon svgIcon="bell"></mat-icon>
      </button>
      <p>{{ 'alerts.title' | translate }}</p>
      <button matIconButton (click)="close()" [attr.aria-label]="'common.close' | translate">
        <mat-icon svgIcon="circle-xmark"></mat-icon>
      </button>
    </header>

    <mat-tab-group [(selectedIndex)]="tab">
      <mat-tab>
        <ng-template mat-tab-label>
          <mat-icon svgIcon="bell" class="tab-icon"></mat-icon>
          <span>{{ 'alerts.history' | translate }}</span>
          @if (alerts.unacknowledged() > 0) {
            <span
              appPill="solid"
              size="xs"
              tone="warn"
              class="tab-pill"
              [attr.title]="'alerts.unacknowledged' | translate"
              >{{ alerts.unacknowledged() }}</span
            >
          }
        </ng-template>
        <div class="tab-content">
          <app-alert-history></app-alert-history>
        </div>
      </mat-tab>

      <!-- Rules -->
      <mat-tab>
        <ng-template mat-tab-label>
          <mat-icon svgIcon="filter" class="tab-icon"></mat-icon>
          <span>{{ 'alerts.rules' | translate }}</span>
          @if (alerts.rules().length > 0) {
            <span appPill size="xs" tone="dim" class="tab-pill">{{ alerts.rules().length }}</span>
          }
        </ng-template>
        <div class="tab-content">
          <app-alert-rules></app-alert-rules>
        </div>
      </mat-tab>

      <!-- Actions -->
      <mat-tab>
        <ng-template mat-tab-label>
          <mat-icon svgIcon="bolt" class="tab-icon"></mat-icon>
          <span>{{ 'alerts.actions' | translate }}</span>
          @if (alerts.actions().length > 0) {
            <span appPill size="xs" tone="dim" class="tab-pill">{{ alerts.actions().length }}</span>
          }
        </ng-template>
        <div class="tab-content">
          <app-alert-actions (openRules)="tab.set(ALERTS_TAB.rules)"></app-alert-actions>
        </div>
      </mat-tab>
    </mat-tab-group>
  `,
  styles: `
    .tab-content {
      height: 100%;
      overflow: hidden;
    }

    .tab-icon {
      width: var(--icon-size-sm);
      height: var(--icon-size-sm);
      font-size: var(--icon-size-sm);
      margin-right: var(--space-xs);
      opacity: 0.7;
    }

    @media (max-width: 480px) {
      .tab-icon {
        display: none;
      }
    }

    .tab-pill {
      margin-left: var(--space-xs);
    }
  `,
  styleUrl: '../../../styles/_shared-modal.scss',
})
export class AlertsModalComponent {
  private readonly dialogRef = inject(MatDialogRef<AlertsModalComponent>);

  readonly alerts = inject(AlertService);

  protected readonly ALERTS_TAB = ALERTS_TAB;
  protected readonly tab = signal<number>(
    ALERTS_TAB[inject<AlertsModalOptions>(MAT_DIALOG_DATA)?.tab ?? 'history']
  );

  close(): void {
    this.dialogRef.close();
  }
}
