import { Component, inject, computed, ChangeDetectionStrategy } from '@angular/core';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { EscapeCloseDirective } from '../../../../../shared/directives/escape-close.directive';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';

import {
  alertSeverityTone,
  AlertRule,
  AlertEventKind,
  AlertSeverity,
  AlertStage,
  OPERATION_REGISTRY,
  Origin,
} from '@app/types';
import { AlertService } from 'src/app/services/alerts/alert.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { integerValidator } from 'src/app/shared/validators';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { PillDirective } from '../../../../../shared/directives/pill.directive';

@Component({
  selector: 'app-alert-rule-editor',
  templateUrl: './alert-rule-editor.component.html',
  styleUrls: [
    '../../../../../styles/_alert-editor.scss',
    '../../../../../styles/_shared-modal.scss',
  ],
  hostDirectives: [EscapeCloseDirective],
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatIconModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
    TranslatePipe,
    AlertBannerComponent,
    PillDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlertRuleEditorComponent {
  private readonly fb = inject(FormBuilder);
  private readonly dialogRef = inject(MatDialogRef<AlertRuleEditorComponent>);
  private readonly alertService = inject(AlertService);
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly backendService = inject(BackendService);
  private readonly workflowStorage = inject(WorkflowStorageService, { optional: true });

  private readonly dialogData = inject(MAT_DIALOG_DATA) as { ruleId?: string } | undefined;
  readonly data?: AlertRule;
  readonly remotes = this.remoteFacade.activeRemotes;
  readonly backends = this.backendService.backends;
  readonly allProfiles = computed(() => {
    const profiles = this.remotes().flatMap(remote =>
      OPERATION_REGISTRY.flatMap(({ key }) => remote.status[key].configuredProfiles ?? [])
    );
    return [...new Set(profiles)].sort((a, b) => a.localeCompare(b));
  });

  readonly actions = this.alertService.actions;
  readonly workflows = computed(() => this.workflowStorage?.workflows() ?? []);

  readonly severities: AlertSeverity[] = ['info', 'warning', 'average', 'high', 'critical'];

  readonly severityTone = alertSeverityTone;

  readonly eventKinds: AlertEventKind[] = [
    'job',
    'serve',
    'mount',
    'engine',
    'update',
    'automation',
    'system',
    'workflow',
  ];

  readonly stages: AlertStage[] = ['started', 'succeeded', 'failed', 'stopped', 'notice'];

  readonly origins: Origin[] = [
    'dashboard',
    'automation',
    'filemanager',
    'startup',
    'update',
    'internal',
    'workflow',
    'quickrun',
  ];

  readonly form = this.fb.nonNullable.group({
    id: [''],
    name: ['', Validators.required],
    enabled: [true],
    severity_min: ['warning' as AlertSeverity, Validators.required],
    cooldown_secs: [0, [Validators.required, integerValidator(), Validators.min(0)]],
    event_filter: [[] as AlertEventKind[]],
    stage_filter: [[] as AlertStage[]],
    remote_filter: [[] as string[]],
    backend_filter: [[] as string[]],
    profile_filter: [[] as string[]],
    workflow_filter: [[] as string[]],
    origin_filter: [[] as Origin[]],
    auto_acknowledge: [false],
    action_ids: [[] as string[], Validators.required],
  });

  constructor() {
    void this.workflowStorage?.loadAllWorkflows();
    const ruleId = this.dialogData?.ruleId;
    this.data = ruleId ? this.alertService.rules().find(r => r.id === ruleId) : undefined;

    if (this.data) this.form.patchValue(this.data);
  }

  getSelectedActionNames(): string {
    const selectedIds = this.form.controls.action_ids.value;
    if (!selectedIds?.length) return '';
    const map = new Map(this.actions().map(a => [a.id, a.name]));
    return selectedIds.map(id => map.get(id) ?? id).join(', ');
  }

  save(): void {
    if (this.form.invalid) return;
    this.dialogRef.close({
      ...this.data,
      ...this.form.getRawValue(),
      created_at: this.data?.created_at ?? new Date().toISOString(),
    });
  }

  cancel(): void {
    this.dialogRef.close();
  }
}
