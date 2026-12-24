import {
  Component,
  ChangeDetectionStrategy,
  HostListener,
  inject,
  signal,
  computed,
  effect,
  DestroyRef,
  afterNextRender,
  ElementRef,
} from '@angular/core';
import { MatSidenavModule, MatDrawerMode } from '@angular/material/sidenav';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';
import { WorkflowToolbarComponent } from '../workflow-toolbar/workflow-toolbar.component';
import { WorkflowPaletteComponent } from '../workflow-palette/workflow-palette.component';
import { WorkflowCanvasComponent } from '../workflow-canvas/workflow-canvas.component';
import { WorkflowInspectorComponent } from '../workflow-inspector/workflow-inspector.component';
import { WorkflowRunSummaryComponent } from '../workflow-run-summary/workflow-run-summary.component';
import { WorkflowStateService } from '../../../../services/flow/workflow-state.service';
import { WorkflowEngineService } from '../../../../services/flow/workflow-engine.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { WorkflowStorageService } from '../../../../services/flow/workflow-storage.service';
import { WorkflowEventService } from '../../../../services/flow/workflow-event.service';
import { AppSettingsService } from '../../../../services/settings/app-settings.service';
import { MascotComponent } from '../../../../shared/components/mascot/mascot.component';
import { WorkflowTemplate } from '../../types/workflow.types';
import type { PillTone } from '@app/types';
import {
  isInputFocused,
  isKeyboardEventInScope,
  matchesShortcut,
} from '../../../../shared/utils/keyboard-utils';
import { syncResponsiveSidebar } from '../../../../shared/utils';

import { PillDirective } from '../../../../shared/directives/pill.directive';
@Component({
  selector: 'app-workflow-workspace',
  imports: [
    MatSidenavModule,
    MatIconModule,
    MatButtonModule,
    TranslatePipe,
    WorkflowToolbarComponent,
    WorkflowPaletteComponent,
    WorkflowCanvasComponent,
    WorkflowInspectorComponent,
    WorkflowRunSummaryComponent,
    PillDirective,
    MascotComponent,
  ],
  templateUrl: './workflow-workspace.component.html',
  styleUrl: './workflow-workspace.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkflowWorkspaceComponent {
  readonly stateService = inject(WorkflowStateService);
  readonly engineService = inject(WorkflowEngineService);
  readonly storageService = inject(WorkflowStorageService);
  readonly mascotShown = inject(AppSettingsService).isMascotShown;
  private readonly modalService = inject(ModalService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly sidebarMode = signal<MatDrawerMode>('side');
  readonly isSidebarOver = computed(() => this.sidebarMode() === 'over');

  readonly isPaletteOpen = signal<boolean>(true);
  readonly isRunOpen = signal<boolean>(false);
  readonly isInspectorOpen = signal<boolean>(true);
  readonly isSaving = this.storageService.isSaving;

  readonly hasWorkflow = computed(() => !!this.stateService.currentWorkflow());

  readonly isAnyDrawerOpenOnMobile = computed(() => {
    return this.isSidebarOver() && (this.isPaletteOpen() || this.isInspectorOpen());
  });

  constructor() {
    // Starts to follow the runs; the canvas and the lists read them from the engine.
    inject(WorkflowEventService);
    void this.storageService.loadPresetTemplates().catch(error => {
      console.error('[WorkflowWorkspace] Failed to load preset templates:', error);
    });

    afterNextRender(() => {
      syncResponsiveSidebar(960, this.sidebarMode, undefined, this.destroyRef);
      if (typeof window !== 'undefined' && window.innerWidth < 960) {
        this.isPaletteOpen.set(false);
        this.isInspectorOpen.set(false);
      }
    });

    // A run that starts shows its summary.
    effect(() => {
      if (this.engineService.isExecuting()) this.isRunOpen.set(true);
    });

    // Synchronize mobile drawer state to stateService so FlowContainer can auto-hide bottom tabs
    effect(() => {
      this.stateService.isWorkspaceDrawerOpen.set(this.isAnyDrawerOpenOnMobile());
    });

    this.destroyRef.onDestroy(() => {
      this.stateService.resetMobileUiState();
    });
  }

  togglePalette(): void {
    const next = !this.isPaletteOpen();
    this.isPaletteOpen.set(next);
    if (next && this.isSidebarOver()) {
      this.isInspectorOpen.set(false);
    }
  }

  openPalette(): void {
    this.isPaletteOpen.set(true);
    if (this.isSidebarOver()) {
      this.isInspectorOpen.set(false);
    }
  }

  toggleInspector(): void {
    const next = !this.isInspectorOpen();
    this.isInspectorOpen.set(next);
    if (next && this.isSidebarOver()) {
      this.isPaletteOpen.set(false);
    }
  }

  openInspector(): void {
    this.isInspectorOpen.set(true);
    if (this.isSidebarOver()) {
      this.isPaletteOpen.set(false);
    }
  }

  toggleRun(): void {
    this.isRunOpen.update(v => !v);
  }

  onNodeAdded(): void {
    if (this.isSidebarOver()) {
      this.isPaletteOpen.set(false);
    }
  }

  async saveWorkflow(): Promise<void> {
    await this.storageService.saveCurrentWorkflow();
  }

  createNewWorkflow(): void {
    void this.storageService.createAndOpenWorkflow();
  }

  /** Puts jobs that are there in a workflow, without drawing it. */
  openWizard(): void {
    this.modalService.openWizard({ goal: 'chain' });
  }

  /** A sentence with several jobs in it becomes a workflow. */
  writeToTia(): void {
    this.modalService.openTia();
  }

  loadTemplate(tpl: WorkflowTemplate): void {
    void this.storageService.openTemplate(tpl);
  }

  getTemplateTone(category: string): PillTone {
    switch (category) {
      case 'backup':
        return 'primary';
      case 'automation':
        return 'orange';
      case 'sync':
        return 'accent';
      case 'utility':
        return 'purple';
      default:
        return 'accent';
    }
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (!isKeyboardEventInScope(event, this.elementRef.nativeElement)) return;
    if (isInputFocused(event)) return;
    if (!this.hasWorkflow()) return;

    if (matchesShortcut('Ctrl + Shift + Z / Ctrl + Y', event)) {
      event.preventDefault();
      if (this.stateService.canRedo()) {
        this.stateService.redo();
      }
      return;
    }

    if (matchesShortcut('Ctrl + Z', event)) {
      event.preventDefault();
      if (this.stateService.canUndo()) {
        this.stateService.undo();
      }
      return;
    }

    if (matchesShortcut('Ctrl + S', event)) {
      event.preventDefault();
      if (this.stateService.hasUnsavedChanges()) {
        void this.saveWorkflow();
      }
    }
  }
}
