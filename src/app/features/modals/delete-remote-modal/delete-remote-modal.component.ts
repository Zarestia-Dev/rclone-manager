import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { RemoteUsageService } from 'src/app/services/remote/remote-usage.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { OPERATION_REGISTRY, PillTone } from '@app/types';
import { WorkflowRef } from 'src/app/flow/workflow/types/workflow.types';

import { EscapeCloseDirective } from '../../../shared/directives/escape-close.directive';
export interface DeleteRemoteModalData {
  remoteName: string;
}

/** Something that goes with the remote. */
interface Row {
  readonly icon: string;
  readonly tone: PillTone;
  readonly title: string;
  readonly detail: string;
}

@Component({
  selector: 'app-delete-remote-modal',
  hostDirectives: [EscapeCloseDirective],
  imports: [MatButtonModule, MatIconModule, TranslatePipe],
  templateUrl: './delete-remote-modal.component.html',
  styleUrls: ['./delete-remote-modal.component.scss', '../../../styles/_shared-modal.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeleteRemoteModalComponent {
  private readonly dialogRef = inject(MatDialogRef<DeleteRemoteModalComponent>);
  private readonly remoteFacade = inject(RemoteFacadeService);
  private readonly remoteUsage = inject(RemoteUsageService);
  private readonly workflowStorage = inject(WorkflowStorageService);
  private readonly translate = inject(TranslateService);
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

  private readonly stops = computed<Row[]>(() => {
    const { mounts, serves, jobs } = this.usage();
    return [
      ...mounts.map(mount => ({
        ...this.look('mount'),
        title: this.text('home.deleteRemote.types.mount'),
        detail: mount.mount_point,
      })),
      ...serves.map(({ params, addr }) => ({
        ...this.look('serve'),
        title: `${params.type.toUpperCase()} ${this.text('home.deleteRemote.types.serve')}`,
        detail: addr,
      })),
      ...jobs.map(({ job_type, jobid }) => ({
        ...this.look(job_type),
        title: this.text(`notification.jobTypes.${job_type}`),
        detail: `#${jobid}`,
      })),
    ];
  });

  private readonly deletes = computed<Row[]>(() => {
    const { profiles, quickRuns, automations } = this.usage();
    const row = (title: string, icon: string, tone: PillTone, names: string[]): Row[] =>
      names.length
        ? [{ icon, tone, title: this.text(title, names.length), detail: names.join(', ') }]
        : [];
    return [
      ...row(
        'home.deleteRemote.savedProfilesTitle',
        'gear',
        'primary',
        profiles.map(({ actionLabel, name }) => `${this.text(actionLabel)}: ${name}`)
      ),
      ...row(
        'home.deleteRemote.quickRunsTitle',
        'quick-run',
        'accent',
        quickRuns.map(({ name }) => name)
      ),
      ...row(
        'home.deleteRemote.automationsTitle',
        'clock',
        'accent',
        automations.map(({ profileName, id }) => profileName || id)
      ),
    ];
  });

  readonly lists = computed(() =>
    [
      { title: 'home.deleteRemote.activeOperationsTitle', rows: this.stops() },
      { title: 'home.deleteRemote.deletedTitle', rows: this.deletes() },
    ].filter(({ rows }) => rows.length)
  );

  /** The backend knows how the engine reads a node, so it says which workflows use this remote. */
  readonly workflowsList = signal<WorkflowRef[]>([]);

  protected names(workflows: readonly WorkflowRef[]): string {
    return workflows.map(({ name }) => name).join(', ');
  }

  private look(type: string): { icon: string; tone: PillTone } {
    const { icon = 'quick-run', tone = 'accent' } =
      OPERATION_REGISTRY.find(({ key }) => key === type) ?? {};
    return { icon, tone };
  }

  private text(key: string, count?: number): string {
    return this.translate.instant(key, { count });
  }

  onConfirm(): void {
    this.isDeleting.set(true);
    this.dialogRef.close(true);
  }

  onCancel(): void {
    this.dialogRef.close(false);
  }
}
