import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationHistoryService } from './navigation-history.service';
import { Injectable, inject, Injector, signal, Type } from '@angular/core';
import {
  MatDialog,
  MatDialogConfig,
  MatDialogRef,
  MAT_DIALOG_DATA,
} from '@angular/material/dialog';
import { Subject, Observable, finalize, from, of, switchMap, take } from 'rxjs';
import type {
  TransferOptionValues,
  TransferOptionsModalData,
} from '../../shared/modals/transfer-options-modal/transfer-options-modal.component';
import type {
  ConflictChoices,
  TransferConflictModalData,
} from '../../shared/modals/transfer-conflict-modal/transfer-conflict-modal.component';
import { Window, getCurrentWindow } from '@tauri-apps/api/window';

import {
  RemoteFeatures,
  STANDARD_MODAL_SIZE,
  CONFIG_MODAL_SIZE,
  CONFIG_WINDOW_SIZE,
  TYPE_PICKER_WINDOW_SIZE,
  ABOUT_MODAL_SIZE,
  BackupAnalysis,
  JobInfo,
  QuickRun,
  QuickRunInput,
  TemplateCategory,
  UserPresetTemplate,
  PrimaryActionType,
  WorkflowNode,
  FileBrowserItem,
  ExplorerRoot,
  ExportType,
  ExportModalData,
  PendingProfile,
  BackendModalData,
} from '@app/types';
import { ShortcutContext } from 'src/app/shared/models/shortcut-definitions';
import type { CheckCompareData } from '../../shared/detail-shared/transfer-activity-panel/check-compare-dialog.component';
import type { WizardAnswers, WizardGoalId, WizardWish } from '../../shared/utils/wizard.util';
import { isMobile } from '../infrastructure/platform/api-client.service';
import { TauriBaseService } from '../infrastructure/platform/tauri-base.service';
import { VaultService } from '../security/vault.service';
import { AppSettingsService } from '../settings/app-settings.service';
import { animationsFinished } from '../../shared/utils/animation.util';

export interface RemoteConfigModalOptions {
  remoteName?: string;
  remoteType?: string;
  editTarget?: string;
  initialSection?: string;
  targetProfile?: string;
  autoAddProfile?: boolean;
  cloneFrom?: string;
  /** What to look for among the options. */
  search?: string;
  /** A profile made elsewhere and not saved yet; it opens filled in, as a new profile. */
  initialProfile?: PendingProfile;
  /** Go to the wizard after creation: at the start, with a goal, a wish, or its earlier choices. */
  wizardResume?:
    WizardResume | { goal: WizardGoalId; answers?: undefined } | { wish: WizardWish } | 'start';
  /** Saves the remote as it is once it is loaded, which signs in to it again. */
  signIn?: boolean;
}

/** What a wizard that was closed to add a cloud has chosen so far, so it can carry on afterwards. */
export interface WizardResume {
  /** The remote the user was working with; the new remote becomes the other side. */
  remoteName: string;
  goal: WizardGoalId;
  answers: WizardAnswers;
}

export interface AlertsModalOptions {
  /** The tab it opens on; the history without it. */
  tab?: 'history' | 'rules' | 'actions';
}

/** What the panel starts with: a text in its box, or a file search in a remote. */
export interface TiaModalOptions {
  remote?: string;
  query: string;
}

/** What the panel opens with: a search, or something to set up. */
export type TiaPanelData = Partial<TiaModalOptions> & { readonly setup?: WizardModalOptions };

interface HandedOver {
  readonly openWizard: WizardModalOptions;
}

export interface WizardModalOptions {
  /** The remote the wizard starts with: the one the user is looking at, or has just added. */
  remoteName?: string;
  /** The remote was added a moment ago, and the wizard opened by itself. */
  created?: boolean;
  /** The folder of the remote it is about, without the `remote:` prefix. */
  remotePath?: string;
  /** The folder of this computer it is about. */
  localPath?: string;
  /** Sets up a job for a workflow: a new one, or the one that is open in the editor. */
  workflow?: 'new' | 'open';
  /** Carries on with the choices of a wizard that was closed to add this remote. */
  resume?: WizardResume;
  /** What the user wants to do. Without `remoteName` it asks for the cloud first when there are several. */
  goal?: WizardGoalId;
  /** What the user wrote to Tia: it opens filled in and asks only what is missing. */
  wish?: WizardWish;
  /** The user has pressed the button that starts it: set it up at once if nothing is missing. */
  start?: boolean;
}

export interface ExportModalOptions {
  remoteName?: string;
  defaultExportType?: ExportType;
}

export interface PropertiesModalOptions {
  remoteName?: string;
  path?: string;
  isLocal?: boolean;
  item?: unknown;
  remoteType?: string;
  features?: RemoteFeatures;
  height?: string;
  maxHeight?: string;
  width?: string;
  maxWidth?: string;
}

export interface RemoteAboutModalOptions {
  displayName?: string;
  normalizedName?: string;
  name?: string;
  type: string;
  isLocal?: boolean;
}

export interface RestorePreviewOptions {
  backupPath: string;
  analysis: BackupAnalysis;
}

export interface TemplateManagerResult {
  /** The template picked to be applied to the editor behind the manager. */
  template?: UserPresetTemplate;
}

export interface TemplateManagerModalOptions {
  mode: 'manage' | 'new';
  currentValues?: Partial<Record<TemplateCategory, Record<string, unknown>>>;
  applicableCategories?: readonly TemplateCategory[];
  contextName?: string;
  search?: string;
}

export interface ApplyTemplateModalOptions {
  template: UserPresetTemplate;
  currentValues?: Partial<Record<TemplateCategory, Record<string, unknown>>>;
  applicableCategories?: readonly TemplateCategory[];
}

export interface ApplyTemplateModalResult {
  applied: boolean;
  values: Partial<Record<TemplateCategory, Record<string, unknown>>>;
  strategy: 'overwrite' | 'fill-empty';
}

export interface QuickRunEditorModalOptions {
  quickRun?: QuickRun;
  cloneData?: QuickRunInput | QuickRun;
  initialOpType?: PrimaryActionType;
  initialRemoteName?: string;
  workflowNode?: WorkflowNode;
  /** A template whose options fill the new Quick Run. */
  template?: UserPresetTemplate;
  /** An rclone command to import, shown in the import tool. */
  cliCommand?: string;
}

const sanitizeLabel = (str: string): string => str.replace(/[^a-zA-Z0-9_-]/g, '-');

interface StandaloneOpts<D = unknown> {
  type: string;
  title: string;
  data?: D | null;
  width?: number;
  height?: number;
  suffix?: string;
}

export interface DialogRefLike<R = unknown> {
  afterClosed(): Observable<R | undefined>;
  close?(result?: R): void;
}

class AsyncDialogRef<R = unknown> implements DialogRefLike<R> {
  constructor(private readonly promise: Promise<MatDialogRef<unknown, R> | null>) {}

  afterClosed(): Observable<R | undefined> {
    return from(this.promise).pipe(switchMap(ref => (ref ? ref.afterClosed() : of(undefined))));
  }

  close(result?: R): void {
    this.promise.then(ref => ref?.close(result));
  }
}

class ChildWindowRef<R = unknown> {
  constructor(
    private readonly windowLabel: string,
    private readonly handedOver: () => R | undefined
  ) {}

  close(result?: R): void {
    const win = getCurrentWindow();
    win
      .emit(`dialog-result-${this.windowLabel}`, result ?? this.handedOver())
      .catch(console.error)
      .finally(() => win.close());
  }
}

export class StandaloneWindowRef<R = unknown> implements DialogRefLike<R> {
  private readonly closed$ = new Subject<R | undefined>();

  afterClosed(): Observable<R | undefined> {
    return this.closed$.asObservable();
  }

  resolve(result?: R): void {
    this.closed$.next(result);
    this.closed$.complete();
  }
}

@Injectable({ providedIn: 'root' })
export class ModalService extends TauriBaseService {
  private readonly vault = inject(VaultService);
  private readonly dialog = inject(MatDialog);
  private readonly navigationHistory = inject(NavigationHistoryService);
  private readonly appSettings = inject(AppSettingsService);
  private readonly injector = inject(Injector);

  readonly isDialogStandalone = signal<boolean>(
    new URLSearchParams(window.location.search).get('standalone') === 'dialog'
  ).asReadonly();

  private readonly _dialogComponent = signal<Type<unknown> | null>(null);
  readonly dialogComponent = this._dialogComponent.asReadonly();

  dialogInjector?: Injector;

  constructor() {
    super();
    this.dialog.afterOpened.pipe(takeUntilDestroyed()).subscribe(dialogRef => {
      const release = this.navigationHistory.openLayer(() => dialogRef.close());
      dialogRef.beforeClosed().pipe(take(1)).subscribe(release);
      this.easeResizes(dialogRef);
      if (!isMobile()) return;

      const originalClose = dialogRef.close.bind(dialogRef);
      dialogRef.close = (dialogResult?: unknown): void => {
        const container = dialogRef.id ? document.getElementById(dialogRef.id) : null;
        const overlayElement = container?.closest('.cdk-overlay-pane');

        if (overlayElement?.classList.contains('mobile-sheet-dialog') && window.innerWidth <= 450) {
          if (container) {
            if (container.classList.contains('closing')) return;
            container.classList.add('closing');
          }
          const backdrop = overlayElement.parentElement?.querySelector('.cdk-overlay-backdrop');
          if (backdrop) {
            backdrop.classList.add('closing');
          }
          void Promise.all([animationsFinished(container), animationsFinished(backdrop)]).then(() =>
            originalClose(dialogResult)
          );
        } else {
          originalClose(dialogResult);
        }
      };
    });
  }

  /**
   * Eases a dialog from its old size to its new one, as a libadwaita dialog does, when its content
   * or `updateSize` changes it. A window resize and reduced motion still change it at once.
   */
  private easeResizes(dialogRef: MatDialogRef<unknown>): void {
    // The container's id is bound on the first change detection, after this; the content is there.
    const content = dialogRef.componentRef?.location.nativeElement as HTMLElement | undefined;
    const pane = content?.closest<HTMLElement>('.cdk-overlay-pane');
    if (!pane?.animate) return;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const viewport = (): string => `${window.innerWidth}x${window.innerHeight}`;
    let last = pane.getBoundingClientRect();
    let lastViewport = viewport();
    let running: Animation | null = null;
    const observer = new ResizeObserver(() => {
      if (running) return;
      const from = last;
      const to = pane.getBoundingClientRect();
      const windowResized = lastViewport !== viewport();
      last = to;
      lastViewport = viewport();
      if (windowResized || reducedMotion?.matches) return;
      if (Math.abs(from.width - to.width) < 1 && Math.abs(from.height - to.height) < 1) return;
      running = pane.animate(
        [
          { width: `${from.width}px`, height: `${from.height}px` },
          { width: `${to.width}px`, height: `${to.height}px` },
        ],
        { duration: 250, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' } // libadwaita's ease-out-cubic
      );
      // `last` stays at `to`: content that changed meanwhile eases on from there, not jumps.
      running.onfinish = running.oncancel = (): void => {
        running = null;
      };
    });
    observer.observe(pane);
    dialogRef
      .afterClosed()
      .pipe(take(1))
      .subscribe(() => observer.disconnect());
  }

  private readonly loaders: Record<string, () => Promise<Type<unknown>>> = {
    tia: () =>
      import('../../features/modals/tia/tia-modal.component').then(m => m.TiaModalComponent),
    'remote-config': () =>
      import('../../features/modals/remote-management/remote-config-modal/remote-config-modal.component').then(
        m => m.RemoteConfigModalComponent
      ),
    logs: () =>
      import('../../features/modals/settings/logs-modal/logs-modal.component').then(
        m => m.LogsModalComponent
      ),
    export: () =>
      import('../../features/modals/settings/export-modal/export-modal.component').then(
        m => m.ExportModalComponent
      ),
    backend: () =>
      import('../../features/modals/settings/backend-modal/backend-modal.component').then(
        m => m.BackendModalComponent
      ),
    preferences: () =>
      import('../../features/modals/settings/preferences-modal/preferences-modal.component').then(
        m => m.PreferencesModalComponent
      ),
    'rclone-flags': () =>
      import('../../features/modals/settings/rclone-flags-modal/rclone-flags-modal.component').then(
        m => m.RcloneFlagsModalComponent
      ),
    'rc-console': () =>
      import('../../features/modals/settings/rc-console-modal/rc-console-modal.component').then(
        m => m.RcConsoleModalComponent
      ),
    vault: () =>
      import('../../features/modals/settings/vault-modal/vault-modal.component').then(
        m => m.VaultModalComponent
      ),
    'config-editor': () =>
      import('../../features/modals/settings/config-editor-modal/config-editor-modal.component').then(
        m => m.ConfigEditorModalComponent
      ),
    'check-compare': () =>
      import('../../shared/detail-shared/transfer-activity-panel/check-compare-dialog.component').then(
        m => m.CheckCompareDialogComponent
      ),
    'job-detail': () =>
      import('../../features/modals/job-detail-modal/job-detail-modal.component').then(
        m => m.JobDetailModalComponent
      ),
    properties: () =>
      import('../../features/modals/properties/properties-modal.component').then(
        m => m.PropertiesModalComponent
      ),
    'remote-about': () =>
      import('../../features/modals/remote-about/remote-about-modal.component').then(
        m => m.RemoteAboutModalComponent
      ),
    'keyboard-shortcuts': () =>
      import('../../features/modals/settings/keyboard-shortcuts-modal/keyboard-shortcuts-modal.component').then(
        m => m.KeyboardShortcutsModalComponent
      ),
    about: () =>
      import('../../features/modals/settings/about-modal/about-modal.component').then(
        m => m.AboutModalComponent
      ),
    'restore-preview': () =>
      import('../../features/modals/settings/restore-preview-modal/restore-preview-modal.component').then(
        m => m.RestorePreviewModalComponent
      ),
    alerts: () =>
      import('../../features/modals/alerts-modal/alerts-modal.component').then(
        m => m.AlertsModalComponent
      ),
    'archive-create': () =>
      import('../../shared/modals/archive-create-modal/archive-create-modal.component').then(
        m => m.ArchiveCreateModalComponent
      ),
    'index-create': () =>
      import('../../shared/modals/index-create-modal/index-create-modal.component').then(
        m => m.IndexCreateModalComponent
      ),
    'quick-run-editor': () =>
      import('../../flow/quick-run/quick-run-editor/quick-run-editor.component').then(
        m => m.QuickRunEditorComponent
      ),
    'template-manager': () =>
      import('../../shared/remote-config/template-manager-modal/template-manager-modal.component').then(
        m => m.TemplateManagerModalComponent
      ),
    'apply-template': () =>
      import('../../shared/remote-config/apply-template-modal/apply-template-modal.component').then(
        m => m.ApplyTemplateModalComponent
      ),
    'transfer-options': () =>
      import('../../shared/modals/transfer-options-modal/transfer-options-modal.component').then(
        m => m.TransferOptionsModalComponent
      ),
    'transfer-conflicts': () =>
      import('../../shared/modals/transfer-conflict-modal/transfer-conflict-modal.component').then(
        m => m.TransferConflictModalComponent
      ),
    'delete-remote': () =>
      import('../../features/modals/delete-remote-modal/delete-remote-modal.component').then(
        m => m.DeleteRemoteModalComponent
      ),
    'workflow-cron-editor': () =>
      import('../../flow/workflow/modals/cron-editor-modal/cron-editor-modal.component').then(
        m => m.CronEditorModalComponent
      ),
    'workflow-rc-editor': () =>
      import('../../flow/workflow/modals/rc-editor-modal/rc-editor-modal.component').then(
        m => m.RcEditorModalComponent
      ),
    'multi-rename': () =>
      import('../../shared/modals/multi-rename-modal/multi-rename-modal.component').then(
        m => m.MultiRenameModalComponent
      ),
    'power-menu': () =>
      import('../../features/modals/power-menu-modal/power-menu-modal.component').then(
        m => m.PowerMenuModalComponent
      ),
  };

  async resolveDialogWindow(): Promise<void> {
    const params = new URLSearchParams(window.location.search);
    const dialogType = params.get('dialogType') ?? '';
    const loader = this.loaders[dialogType];

    if (!loader) {
      console.error(`[ModalService] Unknown standalone dialog type: "${dialogType}"`);
      return;
    }

    this._dialogComponent.set(await loader());

    let data: unknown = null;
    const raw = params.get('dialogData');
    if (raw) {
      try {
        data = JSON.parse(decodeURIComponent(raw));
      } catch (e) {
        console.error('[ModalService] Failed to parse dialogData:', e);
      }
    }

    this.dialogInjector = Injector.create({
      providers: [
        { provide: MAT_DIALOG_DATA, useValue: data },
        {
          provide: MatDialogRef,
          useValue: new ChildWindowRef<unknown>(getCurrentWindow().label, () => this.handedOver),
        },
      ],
      parent: this.injector,
    });
  }

  private get standaloneEnabled(): boolean {
    return (
      this.isTauri &&
      !isMobile() &&
      this.appSettings.options()?.['general.standalone_dialogs']?.value === true
    );
  }

  private openModal<TData = unknown, TResult = unknown>(
    type: string,
    config: MatDialogConfig<TData>,
    standalone?: Omit<StandaloneOpts<TData>, 'type' | 'data'>
  ): DialogRefLike<TResult> {
    if (!this.vault.isAccessible()) return new AsyncDialogRef<TResult>(Promise.resolve(null));
    if (standalone && this.standaloneEnabled) {
      return this.spawnStandaloneWindow<TData, TResult>({
        type,
        data: config.data,
        ...standalone,
      });
    }
    if (config.height && !config.panelClass) {
      config.panelClass = 'mobile-sheet-dialog';
    }
    const dialogPromise = this.loaders[type]().then(comp =>
      this.vault.isAccessible() ? this.dialog.open<unknown, TData, TResult>(comp, config) : null
    );
    return new AsyncDialogRef<TResult>(dialogPromise);
  }

  private spawnStandaloneWindow<TData = unknown, TResult = unknown>(
    opts: StandaloneOpts<TData>
  ): StandaloneWindowRef<TResult> {
    const suffix = opts.suffix ? `-${sanitizeLabel(opts.suffix)}` : '';
    const label = `dialog-${opts.type}${suffix}`;
    const ref = new StandaloneWindowRef<TResult>();

    const encoded = opts.data ? encodeURIComponent(JSON.stringify(opts.data)) : '';
    const url = `index.html?standalone=dialog&dialogType=${opts.type}${encoded ? `&dialogData=${encoded}` : ''}`;

    void this.openWindowAndBind(label, url, opts.title, opts.width, opts.height, ref);
    return ref;
  }

  private async openWindowAndBind<TResult = unknown>(
    label: string,
    url: string,
    title: string,
    width: number | undefined,
    height: number | undefined,
    ref: StandaloneWindowRef<TResult>
  ): Promise<void> {
    try {
      const created = await this.apiClient.invoke<boolean>('new_window', {
        opts: { label, url, title, width, height },
      });
      if (!created) return;

      const win = new Window(label);
      let resultReceived = false;

      const unlistenResult = await win.listen(`dialog-result-${label}`, ({ payload }) => {
        resultReceived = true;
        ref.resolve(payload as TResult);
        unlistenResult();
        unlistenDestroyed();
      });

      const unlistenDestroyed = await win.once('tauri://destroyed', () => {
        unlistenResult();
        unlistenDestroyed();
        if (!resultReceived) ref.resolve();
      });
    } catch (err) {
      console.error('[ModalService] Failed to bind standalone window:', err);
    }
  }

  openQuickRunEditor<TResult = unknown>(
    optionsOrTarget?: QuickRun | QuickRunEditorModalOptions,
    initialOpType?: PrimaryActionType,
    initialRemoteName?: string
  ): DialogRefLike<TResult> {
    let data: QuickRunEditorModalOptions;
    if (optionsOrTarget && ('name' in optionsOrTarget || 'id' in optionsOrTarget)) {
      const isExisting = 'id' in optionsOrTarget && !!optionsOrTarget.id;
      data = {
        quickRun: isExisting ? (optionsOrTarget as QuickRun) : undefined,
        cloneData: !isExisting ? (optionsOrTarget as QuickRunInput) : undefined,
        initialOpType,
        initialRemoteName,
      };
    } else if (optionsOrTarget) {
      data = optionsOrTarget as QuickRunEditorModalOptions;
    } else {
      data = { initialOpType, initialRemoteName };
    }

    const title = data.workflowNode
      ? data.workflowNode.title ||
        this.translate.instant('flow.workflow.editor.configureNode', {
          type: data.initialOpType ?? data.workflowNode.type,
        })
      : data.quickRun
        ? this.translate.instant('flow.quickRun.editor.editTitle')
        : this.translate.instant('flow.quickRun.editor.createTitle');

    const suffix = data.workflowNode?.id ?? data.quickRun?.id ?? 'new';

    return this.openModal(
      'quick-run-editor',
      { ...CONFIG_MODAL_SIZE, disableClose: true, data },
      {
        title,
        width: 1024,
        height: 860,
        suffix,
      }
    );
  }

  openWorkflowCronEditor<TResult = unknown>(node: WorkflowNode): DialogRefLike<TResult> {
    const titleKey =
      node.titleKey ??
      (node.type === 'schedule_wait'
        ? 'flow.workflow.nodes.scheduleWait'
        : 'flow.workflow.nodes.cronSchedule');
    return this.openModal(
      'workflow-cron-editor',
      {
        width: '640px',
        maxWidth: '95vw',
        maxHeight: '90vh',
        disableClose: true,
        data: { node },
      },
      {
        title: this.translate.instant(titleKey),
        width: 640,
        height: 600,
        suffix: node.id,
      }
    );
  }

  openWorkflowRcEditor<TResult = unknown>(node: WorkflowNode): DialogRefLike<TResult> {
    return this.openModal(
      'workflow-rc-editor',
      {
        width: '1000px',
        maxWidth: '95vw',
        height: '85vh',
        maxHeight: '780px',
        disableClose: true,
        data: { node },
      },
      {
        title: this.translate.instant('flow.workflow.nodes.rcCommand'),
        width: 1000,
        height: 760,
        suffix: node.id,
      }
    );
  }

  openWorkflowNodeEditor<TResult = unknown>(node: WorkflowNode): DialogRefLike<TResult> {
    if (node.type === 'cron' || node.type === 'schedule_wait') {
      return this.openWorkflowCronEditor(node);
    }
    if (node.type === 'rc_command') {
      return this.openWorkflowRcEditor(node);
    }
    const remoteName = (node.config['remote'] ?? node.config['remoteName'] ?? '') as string;
    return this.openQuickRunEditor({
      workflowNode: node,
      initialOpType: node.type as PrimaryActionType,
      initialRemoteName: remoteName,
    });
  }

  openRemoteConfig<TResult = unknown>(
    options: RemoteConfigModalOptions = {}
  ): DialogRefLike<TResult> {
    const data = {
      name: options.remoteName,
      remoteType: options.remoteType,
      editTarget: options.editTarget,
      initialSection: options.initialSection,
      targetProfile: options.targetProfile,
      autoAddProfile: options.autoAddProfile,
      cloneFrom: options.cloneFrom,
      search: options.search,
      initialProfile: options.initialProfile,
      wizardResume: options.wizardResume,
      signIn: options.signIn,
    };
    const picksType = !options.remoteName && !options.cloneFrom && !options.remoteType;
    const ref = this.openModal<typeof data, TResult>(
      'remote-config',
      { ...CONFIG_MODAL_SIZE, disableClose: true, data },
      {
        title: this.translate.instant(
          options.remoteName
            ? 'dashboard.generalDetail.remoteConfiguration'
            : 'modals.remoteConfig.title.add'
        ),
        ...(picksType ? TYPE_PICKER_WINDOW_SIZE : CONFIG_WINDOW_SIZE),
        suffix:
          [options.remoteName, options.targetProfile, options.editTarget]
            .filter(Boolean)
            .join('-') || (options.wizardResume ? 'wizard' : 'new'),
      }
    );
    ref.afterClosed().subscribe(result => {
      const left = result as Partial<HandedOver> | undefined;
      if (left?.openWizard) this.openWizard(left.openWizard);
    });
    return ref;
  }

  /** The log of a remote, showing only one job's entries at first when `jobid` is given. */
  openLogs<TResult = unknown>(
    remoteName: string,
    jobid?: number,
    executeId?: string
  ): DialogRefLike<TResult> {
    const data = { remoteName, jobid, executeId };
    return this.openModal(
      'logs',
      { ...STANDARD_MODAL_SIZE, disableClose: true, data },
      {
        title: this.translate.instant('modals.logs.remoteLogs', { name: remoteName }),
        width: 680,
        height: 600,
        suffix: jobid === undefined ? remoteName : `${remoteName}-${jobid}`,
      }
    );
  }

  openExport<TResult = unknown>(options: ExportModalOptions = {}): DialogRefLike<TResult> {
    const data: ExportModalData = {
      remoteName: options.remoteName,
      defaultExportType:
        options.defaultExportType ??
        (options.remoteName ? ExportType.SpecificRemote : ExportType.All),
    };
    return this.openModal(
      'export',
      { ...STANDARD_MODAL_SIZE, disableClose: true, data },
      {
        title: this.translate.instant('titlebar.menu.export'),
        width: 680,
        height: 600,
        suffix: options.remoteName ?? 'full',
      }
    );
  }

  openJobDetail<TResult = unknown>(job: JobInfo): DialogRefLike<TResult> {
    const data = { ...job };
    return this.openModal(
      'job-detail',
      { ...STANDARD_MODAL_SIZE, disableClose: true, data },
      {
        title: this.translate.instant('modals.jobDetail.title', { id: job.jobid }),
        width: 680,
        height: 600,
        suffix: String(job.jobid),
      }
    );
  }

  /**
   * Asks which version of each file should win, all in one dialog. The dialog calls back into the
   * opener for every answer, which a separate window could not do, so it never opens as one.
   */
  openCheckCompare(data: CheckCompareData): DialogRefLike<void> {
    return this.openModal('check-compare', {
      width: '680px',
      maxWidth: '100vw',
      data,
      panelClass: 'mobile-sheet-dialog',
    });
  }

  openRestorePreview<TResult = unknown>(options: RestorePreviewOptions): DialogRefLike<TResult> {
    const data = { backupPath: options.backupPath, analysis: options.analysis };
    return this.openModal(
      'restore-preview',
      { ...STANDARD_MODAL_SIZE, disableClose: true, data },
      {
        title: this.translate.instant('backup.restore.title'),
        width: 680,
        height: 600,
        suffix: options.backupPath,
      }
    );
  }

  /** Sets something up in Tia's panel. */
  openWizard(options: WizardModalOptions = {}): void {
    // The window of a dialog is about to close: the window that opened it goes on.
    if (this.isDialogStandalone()) {
      this.handedOver = { openWizard: options };
      return;
    }
    // Choices made before a cloud was added go on only with the cloud that was added.
    const { remoteName, resume } = options;
    const carriesOn = !!resume && !!remoteName && remoteName !== resume.remoteName;
    this.openPanel({ setup: { ...options, resume: carriesOn ? resume : undefined } });
  }

  /** What a dialog in a window of its own leaves to do for the window that opened it. */
  private handedOver: HandedOver | undefined;

  private panel: DialogRefLike | undefined;
  private readonly tiaOpen = signal(false);
  /** Tia is in its search panel, so the main window does not show it a second time. */
  readonly isTiaOpen = this.tiaOpen.asReadonly();

  /** Tia's search over the whole app. It is always a dialog of the window it was opened in. */
  openTia(options?: TiaModalOptions): void {
    this.openPanel(options);
  }

  private openPanel(data?: TiaPanelData): void {
    const panel = this.openModal('tia', {
      width: '640px',
      maxWidth: 'calc(100vw - 24px)',
      position: { top: '8vh' },
      panelClass: 'tia-panel',
      // On a phone the keyboard would cover what the panel lists.
      autoFocus: isMobile() || data?.setup ? 'dialog' : 'input',
      ariaLabel: this.translate.instant('modals.tia.title'),
      data,
    });
    this.panel = panel;
    this.tiaOpen.set(true);
    panel
      .afterClosed()
      .pipe(
        finalize(() => {
          // A panel that was closed to open the next one is not the one that is open.
          if (this.panel === panel) this.tiaOpen.set(false);
        })
      )
      .subscribe();
  }

  openBackend<TResult = unknown>(data?: BackendModalData): DialogRefLike<TResult> {
    return this.openModal(
      'backend',
      { ...STANDARD_MODAL_SIZE, disableClose: true, data },
      {
        title: this.translate.instant('modals.backend.title'),
        width: 680,
        height: 600,
      }
    );
  }

  /**
   * The app's preferences, or with `nautilus` the file browser's on their own. With `search` they
   * open on the settings that answer it.
   */
  openPreferences<TResult = unknown>(
    category?: 'nautilus',
    search?: string
  ): DialogRefLike<TResult> {
    const title = category ? 'modals.preferences.fileBrowserTitle' : 'modals.preferences.title';
    return this.openModal(
      'preferences',
      {
        ...STANDARD_MODAL_SIZE,
        disableClose: true,
        // The header shows the tabs instead of a title on wide windows.
        ariaLabel: this.translate.instant(title),
        data: category ? { category, title, search } : { search },
      },
      { title: this.translate.instant(title), width: 680, height: 600, suffix: category }
    );
  }

  /** With `search` it opens on the options that answer it. */
  openRcloneFlags<TResult = unknown>(search?: string): DialogRefLike<TResult> {
    return this.openModal(
      'rclone-flags',
      { ...STANDARD_MODAL_SIZE, disableClose: true, data: { search } },
      {
        title: this.translate.instant('titlebar.menu.flags'),
        width: 680,
        height: 600,
      }
    );
  }

  /** `line` fills the input, for example `operations/fsinfo fs=remote:` when opened from a remote. */
  openRcConsole<TResult = unknown>(line?: string): DialogRefLike<TResult> {
    return this.openModal(
      'rc-console',
      {
        ...STANDARD_MODAL_SIZE,
        maxWidth: '900px',
        disableClose: true,
        data: line ? { line } : undefined,
      },
      {
        title: this.translate.instant('modals.rcConsole.title'),
        width: 900,
        height: 640,
      }
    );
  }

  openVault<TResult = void>(): DialogRefLike<TResult> {
    return this.openModal(
      'vault',
      { ...STANDARD_MODAL_SIZE, disableClose: true },
      {
        title: this.translate.instant('vault.title'),
        width: 680,
        height: 600,
      }
    );
  }

  openConfigEditor<TResult = boolean>(): DialogRefLike<TResult> {
    return this.openModal('config-editor', {
      ...STANDARD_MODAL_SIZE,
      maxWidth: '1100px',
      height: '85vh',
      maxHeight: '900px',
      disableClose: true,
    });
  }

  openAlerts<TResult = unknown>(options?: AlertsModalOptions): DialogRefLike<TResult> {
    return this.openModal(
      'alerts',
      {
        width: '90vw',
        maxWidth: '1200px',
        height: '85vh',
        disableClose: true,
        data: options,
      },
      {
        title: this.translate.instant('alerts.title'),
        width: 1200,
        height: 800,
      }
    );
  }

  openProperties<TResult = unknown>(options: PropertiesModalOptions): DialogRefLike<TResult> {
    return this.openModal('properties', {
      data: {
        remoteName: options.remoteName,
        path: options.path,
        isLocal: options.isLocal,
        item: options.item,
        remoteType: options.remoteType,
        features: options.features,
      },
      height: options.height ?? '60vh',
      maxHeight: options.maxHeight ?? '800px',
      width: options.width ?? '60vw',
      maxWidth: options.maxWidth ?? '400px',
    });
  }

  openRemoteAbout<TResult = unknown>(options: RemoteAboutModalOptions): DialogRefLike<TResult> {
    const displayName = options.displayName ?? options.name ?? '';
    const normalizedName =
      options.normalizedName ??
      (options.isLocal ? (options.name ?? '') : (options.name ?? '').replace(/:$/, ''));

    return this.openModal('remote-about', {
      ...STANDARD_MODAL_SIZE,
      disableClose: true,
      data: {
        remote: {
          displayName,
          normalizedName,
          type: options.type,
        },
      },
    });
  }

  openKeyboardShortcuts<TResult = unknown>(data?: {
    context?: ShortcutContext;
    nautilus?: boolean;
  }): DialogRefLike<TResult> {
    return this.openModal('keyboard-shortcuts', {
      ...STANDARD_MODAL_SIZE,
      disableClose: true,
      data,
    });
  }

  openAbout<TResult = unknown>(): DialogRefLike<TResult> {
    return this.openModal('about', { ...ABOUT_MODAL_SIZE, disableClose: true });
  }

  openPowerMenu<TResult = unknown>(): DialogRefLike<TResult> {
    return this.openModal('power-menu', { ...ABOUT_MODAL_SIZE, disableClose: true });
  }

  openArchiveCreate<TResult = unknown>(data: {
    items: unknown[];
    defaultName: string;
  }): DialogRefLike<TResult> {
    return this.openModal('archive-create', {
      width: '450px',
      height: '600px',
      disableClose: true,
      data,
    });
  }

  openIndexCreate<TResult = unknown>(data: { target: string }): DialogRefLike<TResult> {
    return this.openModal('index-create', {
      width: '520px',
      maxWidth: '90vw',
      height: '90vh',
      maxHeight: '720px',
      disableClose: true,
      data,
    });
  }

  openTemplateManager<TResult = TemplateManagerResult>(
    options: TemplateManagerModalOptions
  ): DialogRefLike<TResult> {
    return this.openModal('template-manager', {
      ...CONFIG_MODAL_SIZE,
      disableClose: true,
      data: {
        mode: options.mode,
        currentValues: options.currentValues,
        applicableCategories: options.applicableCategories,
        contextName: options.contextName,
        search: options.search,
      },
    });
  }

  openApplyTemplate<TResult = ApplyTemplateModalResult>(
    options: ApplyTemplateModalOptions
  ): DialogRefLike<TResult> {
    return this.openModal('apply-template', {
      ...STANDARD_MODAL_SIZE,
      disableClose: true,
      data: {
        template: options.template,
        currentValues: options.currentValues,
        applicableCategories: options.applicableCategories,
      },
    });
  }

  /**
   * The options of a file browser transfer, or with `mode: 'default'` the options every one
   * starts from. Closes with the options, or with nothing when cancelled.
   */
  openTransferOptions(data: TransferOptionsModalData): DialogRefLike<TransferOptionValues> {
    return this.openModal('transfer-options', {
      ...CONFIG_MODAL_SIZE,
      disableClose: true,
      data,
    });
  }

  /**
   * Asks how the items of a file browser transfer that share a name with one at the destination
   * land there. Closes with the choices, or with nothing when cancelled.
   */
  openTransferConflicts(data: TransferConflictModalData): DialogRefLike<ConflictChoices> {
    return this.openModal('transfer-conflicts', {
      width: '90vw',
      maxWidth: data.conflicts.length === 1 ? '480px' : '600px',
      disableClose: true,
      data,
    });
  }

  openDeleteRemote<TResult = boolean>(remoteName: string): DialogRefLike<TResult> {
    const data = { remoteName };
    return this.openModal(
      'delete-remote',
      { ...STANDARD_MODAL_SIZE, maxWidth: '520px', height: 'auto', maxHeight: '80vh', data },
      {
        title: this.translate.instant('home.deleteRemote.title'),
        width: 580,
        height: 520,
        suffix: remoteName,
      }
    );
  }

  openMultiRename<TResult = boolean>(data: {
    items: FileBrowserItem[];
    remote: ExplorerRoot;
    existingNames: string[];
  }): DialogRefLike<TResult> {
    return this.openModal('multi-rename', {
      ...STANDARD_MODAL_SIZE,
      maxWidth: '900px',
      maxHeight: '850px',
      disableClose: true,
      data,
    });
  }
}
