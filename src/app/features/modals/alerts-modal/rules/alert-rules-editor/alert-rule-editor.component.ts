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

import { AlertRule, AlertEventKind, AlertSeverity, AlertStage, Origin } from '@app/types';
import { AlertService } from 'src/app/services/alerts/alert.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';

@Component({
  selector: 'app-alert-rule-editor',
  templateUrl: './alert-rule-editor.component.html',
  styleUrls: ['./alert-rule-editor.component.scss', '../../../../../styles/_shared-modal.scss'],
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
    const profiles = new Set<string>();
    this.remotes().forEach(r => {
      const s = r?.status;
      if (!s) return;
      [s.sync, s.copy, s.bisync, s.move, s.mount, s.serve].forEach(op => {
        op?.configuredProfiles?.forEach(p => profiles.add(p));
      });
    });
    return Array.from(profiles).sort();
  });

  readonly actions = this.alertService.actions;
  readonly workflows = computed(() => this.workflowStorage?.workflows() ?? []);

  readonly severities: AlertSeverity[] = ['info', 'warning', 'average', 'high', 'critical'];

  readonly severityColors: Record<AlertSeverity, string> = {
    info: 'var(--primary-color)',
    warning: 'var(--warn-color)',
    average: 'var(--accent-color)',
    high: 'var(--yellow)',
    critical: 'var(--orange)',
  };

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
    cooldown_secs: [0],
    event_filter: [[] as AlertEventKind[]],
    stage_filter: [[] as AlertStage[]],
    remote_filter: [[] as string[]],
    backend_filter: [[] as string[]],
    profile_filter: [[] as string[]],
    workflow_filter: [[] as string[]],
    origin_filter: [[] as Origin[]],
    auto_acknowledge: [false],
    action_ids: [[] as string[], [Validators.required, Validators.minLength(1)]],
    created_at: [new Date().toISOString()],
    last_fired: [undefined as string | undefined],
    fire_count: [0],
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
    const val = this.form.getRawValue();
    if (!val.action_ids.length) return;
    this.dialogRef.close(val);
  }

  cancel(): void {
    this.dialogRef.close();
  }
}
