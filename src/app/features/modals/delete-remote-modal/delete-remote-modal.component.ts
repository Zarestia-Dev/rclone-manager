import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { TitleCasePipe, UpperCasePipe } from '@angular/common';

import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { RemoteUsageService } from 'src/app/services/remote/remote-usage.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { OPERATION_REGISTRY, PillTone } from '@app/types';
import { WorkflowRef } from 'src/app/flow/workflow/types/workflow.types';

import { PillDirective } from '../../../shared/directives/pill.directive';
import { EscapeCloseDirective } from '../../../shared/directives/escape-close.directive';
export interface DeleteRemoteModalData {
  remoteName: string;
}

@Component({
  selector: 'app-delete-remote-modal',
  hostDirectives: [EscapeCloseDirective],
  imports: [
    MatButtonModule,
    MatIconModule,
    TranslatePipe,
    TitleCasePipe,
    UpperCasePipe,
    AlertBannerComponent,
    PillDirective,
  ],
  templateUrl: './delete-remote-modal.component.html',
  styleUrls: ['./delete-remote-modal.component.scss', '../../../styles/_shared-modal.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeleteRemoteModalComponent {
  private readonly dialogRef = inject(MatDialogRef<DeleteRemoteModalComponent>);
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly remoteUsage = inject(RemoteUsageService);
  private readonly workflowStorage = inject(WorkflowStorageService);
  readonly iconService = inject(IconService);

  private readonly data: DeleteRemoteModalData = inject(MAT_DIALOG_DATA);
  readonly remoteName = this.data.remoteName;

  constructor() {
    this.workflowStorage
      .listWorkflowsUsingRemote(this.remoteName)
      .then(workflows => this.workflowsList.set(workflows))
      .catch(error => console.error('Could not list the workflows using the remote:', error));
  }

  readonly isDeleting = signal(false);

  readonly remote = computed(() => this.remoteFacade.getRemote(this.remoteName));

  readonly remoteType = computed(() => this.remote()?.type ?? 'generic');

  private readonly usage = computed(() => this.remoteUsage.usage(this.remoteName));

  readonly activeMounts = computed(() => this.usage().mounts);
  readonly activeServes = computed(() => this.usage().serves);
  readonly activeJobs = computed(() => this.usage().jobs);

  readonly hasActiveOperations = computed(
    () =>
      this.activeMounts().length > 0 ||
      this.activeServes().length > 0 ||
      this.activeJobs().length > 0
  );

  readonly profilesList = computed(() => this.usage().profiles);
  readonly quickRunsList = computed(() => this.usage().quickRuns);
  readonly automationsList = computed(() => this.usage().automations);

  /** The backend knows how the engine reads a node, so it says which workflows use this remote. */
  readonly workflowsList = signal<WorkflowRef[]>([]);

  getOpIcon(op: string): string {
    return OPERATION_REGISTRY.find(d => d.key === op)?.icon ?? 'quick-run';
  }

  getOpTone(op: string): PillTone {
    return OPERATION_REGISTRY.find(d => d.key === op)?.tone ?? 'accent';
  }

  onConfirm(): void {
    this.isDeleting.set(true);
    this.dialogRef.close(true);
  }

  onCancel(): void {
    this.dialogRef.close(false);
  }
}
