import {
  Component,
  ChangeDetectionStrategy,
  DestroyRef,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  input,
  output,
  computed,
  inject,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { NodeLayout, WorkflowNode, WorkflowPort } from '../../../types/workflow.types';
import { getNodeStyleMeta, getNotificationIcon } from '../../../utils/node-style.util';
import { formatCronHumanReadable } from '../../../../../services/i18n/cron-locale.mapper';
import { MountManagementService } from '../../../../../services/operations/mount-management.service';
import { ServeManagementService } from '../../../../../services/operations/serve-management.service';
import { JobManagementService } from '../../../../../services/operations/job-management.service';
import { BackendTranslationService } from '../../../../../services/i18n/backend-translation.service';
import { WorkflowStateService } from '../../../../../services/flow/workflow-state.service';
import {
  WorkflowNodeLayoutService,
  portKey,
} from '../../../../../services/flow/workflow-node-layout.service';
import { ModalService } from '../../../../../services/ui/modal.service';
import { JobInfo, isWorkflowNode } from '@app/types';

import { PillDirective } from '../../../../../shared/directives/pill.directive';
export interface NodePortRow {
  inputPort?: WorkflowPort;
  outputPort?: WorkflowPort;
}

@Component({
  selector: 'app-workflow-node',
  imports: [CommonModule, MatIconModule, TranslatePipe, PillDirective],
  templateUrl: './workflow-node.component.html',
  styleUrl: './workflow-node.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    // Note: Host .selected elevates the node's z-index stacking layer on the canvas (.workflow-node-positioned.selected { z-index: 10 }).
    // The inner template .workflow-node-card.selected handles card-level border, shadow, and accent highlights.
    '[class.selected]': 'isSelected()',
  },
})
export class WorkflowNodeComponent {
  private readonly mountService = inject(MountManagementService);
  private readonly serveService = inject(ServeManagementService);
  private readonly jobService = inject(JobManagementService);
  private readonly modalService = inject(ModalService);
  private readonly stateService = inject(WorkflowStateService);
  private readonly translate = inject(TranslateService);
  private readonly backendTranslation = inject(BackendTranslationService);
  private readonly langChange = toSignal(this.translate.onLangChange);
  private readonly layoutService = inject(WorkflowNodeLayoutService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly card = viewChild<ElementRef<HTMLElement>>('card');

  readonly node = input.required<WorkflowNode>();
  readonly isSelected = input<boolean>(false);

  /** The error of the step, translated when it is shown: the node keeps what the backend sent. */
  readonly errorText = computed(() => {
    const error = this.node().errorMessage;
    return error ? this.backendTranslation.translateBackendMessage(error) : '';
  });

  readonly displayTitle = computed(() => {
    this.langChange();
    const n = this.node();
    if (n.titleKey) {
      return this.translate.instant(n.titleKey);
    }
    return n.title;
  });

  readonly nodeJob = computed<JobInfo | null>(() => {
    const n = this.node();
    const currentWfId = this.stateService.currentWorkflowId();
    if (!currentWfId) return null;
    const qrId = n.config?.['quickRunId'] as string | undefined;
    return this.jobService.getLatestJobForWorkflowNode(currentWfId, n.id, qrId);
  });

  readonly displaySubtitle = computed(() => {
    this.langChange();
    const n = this.node();
    if (n.subtitle) return n.subtitle;
    // A notification is told apart from the others by what it says.
    if (n.type === 'notification') return String(n.config?.['title'] || '');
    if (n.type === 'rc_command') return String(n.config?.['command'] || '');
    if (n.type === 'cron') {
      const expr = String(n.config?.['cronExpression'] || '').trim();
      if (expr) {
        return formatCronHumanReadable(expr, this.translate.getCurrentLang() ?? 'en-US');
      }
    }
    return '';
  });

  readonly selectNode = output<string>();
  readonly deleteNode = output<string>();
  readonly duplicateNode = output<string>();
  readonly inspectNode = output<string>();

  readonly styleMeta = computed(() => getNodeStyleMeta(this.node().type));
  readonly nodeIcon = computed(() => {
    const n = this.node();
    if (n.type === 'notification') {
      const kind = n.config?.['actionKind'] as string | undefined;
      if (kind) {
        return getNotificationIcon(kind);
      }
    }
    return this.styleMeta().icon;
  });
  readonly nodeTone = computed(() => this.styleMeta().tone);

  readonly isLiveMounted = computed(() => {
    const n = this.node();
    if (n.type !== 'mount') return false;
    const currentWfId = this.stateService.currentWorkflowId();
    if (!currentWfId) return false;

    const mounts = this.mountService.mountedRemotes();
    return mounts.some(m => isWorkflowNode(m, currentWfId, n.id));
  });

  readonly isLiveServing = computed(() => {
    const n = this.node();
    if (n.type !== 'serve') return false;
    const currentWfId = this.stateService.currentWorkflowId();
    if (!currentWfId) return false;

    const serves = this.serveService.runningServes();
    return serves.some(s => isWorkflowNode(s, currentWfId, n.id));
  });

  readonly isLiveActive = computed(() => this.isLiveMounted() || this.isLiveServing());

  readonly liveStatusLabelKey = computed(() => {
    if (this.isLiveMounted()) return 'flow.workflow.liveStatus.mounted';
    if (this.isLiveServing()) return 'flow.workflow.liveStatus.serving';
    return '';
  });

  readonly statusClass = computed(() => {
    const s = this.node().state || 'idle';
    return `status-${s}`;
  });

  private readonly ports = computed(
    () => ({ inputs: this.node().inputs, outputs: this.node().outputs }),
    { equal: (a, b) => a.inputs === b.inputs && a.outputs === b.outputs }
  );

  constructor() {
    // The card sizes itself from its content, so its size and its ports are read back from the page.
    afterNextRender(() => {
      const card = this.card()?.nativeElement;
      if (card && typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(() => this.measure());
        observer.observe(card);
        this.destroyRef.onDestroy(() => observer.disconnect());
      }
    });
    // Ports can change without the card changing size. Moving the node changes neither, so a
    // drag, which replaces the node on every frame, does not measure it again.
    afterRenderEffect(() => {
      this.ports();
      untracked(() => this.measure());
    });
    this.destroyRef.onDestroy(() => this.layoutService.remove(this.node().id));
  }

  /**
   * Reads the card's size and the centre of every port handle, in canvas units: the canvas is
   * scaled by the zoom, so screen distances are divided by the scale the card is drawn at.
   */
  private measure(): void {
    const card = this.card()?.nativeElement;
    if (!card || card.offsetWidth === 0) return; // not laid out (hidden tab)
    const box = card.getBoundingClientRect();
    const scale = box.width / card.offsetWidth;
    if (!scale) return;
    const unit = (value: number): number => Math.round((value / scale) * 100) / 100;

    const ports: NodeLayout['ports'] = {};
    for (const handle of card.querySelectorAll<HTMLElement>('.port-handle')) {
      const portId = handle.dataset['portId'];
      if (!portId) continue;
      const rect = handle.getBoundingClientRect();
      ports[portKey(portId, handle.dataset['isOutput'] === 'true')] = {
        x: unit(rect.left + rect.width / 2 - box.left),
        y: unit(rect.top + rect.height / 2 - box.top),
      };
    }
    this.layoutService.set(this.node().id, {
      width: card.offsetWidth,
      height: card.offsetHeight,
      ports,
    });
  }

  readonly portRows = computed<NodePortRow[]>(() => {
    const inputs = this.node().inputs || [];
    const outputs = this.node().outputs || [];
    const maxRows = Math.max(inputs.length, outputs.length);
    const rows: NodePortRow[] = [];
    for (let i = 0; i < maxRows; i++) {
      rows.push({
        inputPort: inputs[i],
        outputPort: outputs[i],
      });
    }
    return rows;
  });

  onCardClick(event?: Event): void {
    event?.stopPropagation();
    this.selectNode.emit(this.node().id);
  }

  onDelete(event: MouseEvent): void {
    event.stopPropagation();
    this.deleteNode.emit(this.node().id);
  }

  onDuplicate(event: MouseEvent): void {
    event.stopPropagation();
    this.duplicateNode.emit(this.node().id);
  }

  onInspect(event: MouseEvent): void {
    event.stopPropagation();
    this.inspectNode.emit(this.node().id);
  }

  onInspectJob(event: Event): void {
    event.stopPropagation();
    const job = this.nodeJob();
    if (job) {
      this.modalService.openJobDetail(job);
    }
  }

  onBadgeClick(event: Event): void {
    if (this.nodeJob()) {
      this.onInspectJob(event);
    }
  }
}
