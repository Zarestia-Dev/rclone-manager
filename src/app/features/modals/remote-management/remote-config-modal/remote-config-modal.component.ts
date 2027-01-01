import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  HostListener,
  inject,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ReactiveFormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { LogicalSize, getCurrentWindow } from '@tauri-apps/api/window';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatSelectModule } from '@angular/material/select';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSidenavModule, MatDrawerMode } from '@angular/material/sidenav';
import { RemoteConfigStepComponent } from '../../../../shared/remote-config/remote-config-step/remote-config-step.component';
import { FlagConfigStepComponent } from '../../../../shared/remote-config/flag-config-step/flag-config-step.component';
import { OperationConfigComponent } from '../../../../shared/remote-config/app-operation-config/app-operation-config.component';
import { WindowsBootSyncComponent } from '../../../../shared/remote-config/windows-boot-sync/windows-boot-sync.component';
import { ObscureToolComponent } from '../../../../shared/remote-config/obscure-tool/obscure-tool.component';
import { CliImportComponent } from '../../../../shared/remote-config/cli-import/cli-import.component';
import { AlertBannerComponent } from '../../../../shared/components/alert-banner/alert-banner.component';
import { SearchContainerComponent } from '../../../../shared/components/search-container/search-container.component';
import { InteractiveConfigStepComponent } from 'src/app/shared/remote-config/interactive-config-step/interactive-config-step.component';
import { AuthStateService } from '../../../../services/security/auth-state.service';
import { NotificationService } from '../../../../services/ui/notification.service';
import {
  RemoteConfigStateService,
  DialogData,
} from '../../../../services/remote/remote-config-state.service';
import { RemoteCreationOrchestrator } from '../../../../services/remote/remote-creation-orchestrator.service';
import { ModalService } from '../../../../services/ui/modal.service';
import { retargetProfilesRemote } from '../../../../services/remote/utils/profile-mapper.utils';
import { providerTitle } from '../../../../services/remote/utils/provider-metadata.utils';
import {
  CONFIG_MODAL_SIZE,
  CONFIG_WINDOW_SIZE,
  RemoteConfigSections,
  REMOTE_CONFIG_KEYS,
  LINKED_PROFILE_TYPES,
  PROFILE_ICONS,
  OPERATION_METADATA,
  EditTarget,
  TemplateCategory,
} from '@app/types';
import { OauthHelperComponent } from '../../../../shared/components/oauth-helper/oauth-helper.component';
import { ProfileSwitcherComponent } from './profile-switcher/profile-switcher.component';
import { ConfigModalSidebarComponent } from './config-modal-sidebar/config-modal-sidebar.component';
import { ConfigModalFooterComponent } from './config-modal-footer/config-modal-footer.component';
import { ApplyTemplateEvent } from '../../../../shared/remote-config/preset-template-bar/preset-template-bar.component';
import {
  getConfigCategories,
  toProfileType,
} from '../../../../services/remote/utils/config-metadata.utils';
import { syncResponsiveSidebar } from 'src/app/shared/utils';

import { ConfigFormSkeletonComponent } from 'src/app/shared/remote-config/config-form-skeleton/config-form-skeleton.component';

import { PillDirective } from '../../../../shared/directives/pill.directive';
@Component({
  selector: 'app-remote-config-modal',
  imports: [
    ConfigFormSkeletonComponent,
    NgTemplateOutlet,
    ReactiveFormsModule,
    TranslatePipe,
    MatIconModule,
    MatButtonModule,
    MatSelectModule,
    MatFormFieldModule,
    MatExpansionModule,
    MatSidenavModule,
    RemoteConfigStepComponent,
    FlagConfigStepComponent,
    OperationConfigComponent,
    WindowsBootSyncComponent,
    ObscureToolComponent,
    CliImportComponent,
    AlertBannerComponent,
    InteractiveConfigStepComponent,
    SearchContainerComponent,
    OauthHelperComponent,
    ProfileSwitcherComponent,
    ConfigModalSidebarComponent,
    ConfigModalFooterComponent,
    PillDirective,
  ],

  providers: [RemoteCreationOrchestrator, RemoteConfigStateService],
  templateUrl: './remote-config-modal.component.html',
  styleUrls: ['../../../../styles/_shared-modal.scss', './remote-config-modal.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RemoteConfigModalComponent {
  readonly state = inject(RemoteConfigStateService);

  private readonly dialogRef = inject(MatDialogRef<RemoteConfigModalComponent>);
  private readonly dialog = inject(MatDialog);
  private readonly hostEl = inject(ElementRef<HTMLElement>);
  private readonly authStateService = inject(AuthStateService);
  private readonly dialogData = (inject(MAT_DIALOG_DATA, { optional: true }) ?? undefined) as
    DialogData | undefined;
  private readonly notificationService = inject(NotificationService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly orchestrator = inject(RemoteCreationOrchestrator);
  private readonly modalService = inject(ModalService);

  readonly LINKED_PROFILE_TYPES = LINKED_PROFILE_TYPES;

  readonly PROFILE_ICONS = PROFILE_ICONS;

  readonly hasInitialized = signal(false);
  readonly changingType = signal(false);
  /** A new remote starts small and grows once its profiles are opened. */
  private readonly createsNew = !this.dialogData?.name && !this.dialogData?.cloneFrom;
  readonly isSidebarOpen = signal(!this.createsNew);
  readonly pickingType = computed(
    () =>
      this.state.currentStep() === 1 &&
      !this.state.isEditingExisting() &&
      !this.state.cloneTarget() &&
      (!this.state.remoteTypeSignal() || this.changingType())
  );
  readonly sidebarMode = signal<MatDrawerMode>('side');
  readonly remoteTypeTitle = computed(() => {
    const value = this.state.remoteTypeSignal();
    const type = this.state.remoteTypes().find(t => t.value === value);
    return type ? providerTitle(type) : (value ?? '');
  });

  /** What a step of a new remote is for; a profile opened to edit is named in the header. */
  readonly stepIntro = computed(() => {
    const step = this.state.stepConfigs()[this.state.currentStep() - 1];
    if (this.state.editTarget() || !step) return null;
    return { ...step, description: OPERATION_METADATA[step.type ?? '']?.description };
  });

  readonly remoteEditCategories = [
    { id: 'section-general', label: 'modals.remoteConfig.editMode.sections.general', icon: 'gear' },
    { id: 'section-auth', label: 'modals.remoteConfig.editMode.sections.auth', icon: 'lock' },
    {
      id: 'section-advanced',
      label: 'modals.remoteConfig.editMode.sections.advanced',
      icon: 'wrench',
    },
  ] as const;

  readonly visibleSections = this.state.remoteEditVisibleSections;

  constructor() {
    this.destroyRef.onDestroy(() => {
      void this.orchestrator.cancelAuth();
    });
    // A standalone window keeps its own size; only an embedded dialog follows the form.
    const compact = this.createsNew && !this.modalService.isDialogStandalone();
    if (compact) {
      effect(() => {
        if (this.pickingType()) {
          this.dialogRef.updateSize('min(95vw, 38rem)', 'min(90vh, 29rem)');
        } else if (
          this.state.interactiveFlowState().isActive ||
          (this.state.currentStep() === 1 && !this.isSidebarOpen())
        ) {
          this.dialogRef.updateSize('min(95vw, 38rem)', 'auto');
        } else {
          this.dialogRef.updateSize(CONFIG_MODAL_SIZE.width, CONFIG_MODAL_SIZE.height);
        }
      });
    } else if (this.createsNew) {
      // The window opens at the picker's size (`openRemoteConfig`) and grows once, when a type
      // is chosen; after that the size is the user's.
      const grow = effect(() => {
        if (this.pickingType()) return;
        grow.destroy();
        const win = getCurrentWindow();
        win
          .setSize(new LogicalSize(CONFIG_WINDOW_SIZE.width, CONFIG_WINDOW_SIZE.height))
          .then(() => win.center())
          .catch(console.error);
      });
    }
    syncResponsiveSidebar(
      768,
      this.sidebarMode,
      this.isSidebarOpen,
      this.destroyRef,
      compact ? undefined : this.hostEl.nativeElement
    );
    this.initializeState();
  }

  private async initializeState(): Promise<void> {
    this.state.isInitializing.set(true);
    try {
      await this.state.init(this.dialogData);
      if (this.dialogData?.search) this.state.tools.search(this.dialogData.search);
      if (!this.state.loadFailed()) this.hasInitialized.set(true);
    } catch (error) {
      console.error('Failed to initialize remote config state:', error);
      this.notificationService.showError(
        this.translate.instant('modals.remoteConfig.errors.loadFailed')
      );
      this.state.initializationFailed.set(true);
    } finally {
      this.state.isInitializing.set(false);
    }
    if (this.dialogData?.signIn && this.hasInitialized() && !this.destroyRef.destroyed) {
      await this.onSubmit();
    }
  }

  async retryLoading(): Promise<void> {
    if (this.hasInitialized()) await this.state.retryActiveFields();
    else await this.initializeState();
  }

  goToStep(step: number): void {
    if (!this.state.isStepClickable(step)) return;
    this.saveCurrentStepProfile();
    if (this.state.currentStep() === 1 && step > 1 && this.sidebarMode() === 'side') {
      this.isSidebarOpen.set(true);
    }
    this.state.currentStep.set(step);
    void this.state.loadActiveProfile();
    this.scrollToTop();
    if (step === 1 && !this.state.editTarget()) {
      this.state.tools.close();
    }
  }

  nextStep(): void {
    const steps = this.state.applicableSteps();
    const idx = steps.indexOf(this.state.currentStep());
    if (idx !== -1 && idx < steps.length - 1) this.goToStep(steps[idx + 1]);
  }

  prevStep(): void {
    const steps = this.state.applicableSteps();
    const idx = steps.indexOf(this.state.currentStep());
    if (idx > 0) this.goToStep(steps[idx - 1]);
  }

  private scrollToTop(): void {
    this.hostEl.nativeElement.querySelector('.modal-content')?.scrollTo(0, 0);
  }

  async onSubmit(): Promise<void> {
    if (this.state.isSaveDisabled()) return;
    try {
      const saved = this.state.isEditingExisting()
        ? await this.handleEditMode()
        : await this.handleCreateMode();
      if (saved && !this.state.isAuthCancelled()) this.dialogRef.close();
    } catch (error) {
      console.error('Submission error:', error);
      this.notificationService.showError(error);
    } finally {
      if (
        this.state.isEditingExisting() &&
        this.state.isAuthInProgress() &&
        !this.state.interactiveFlowState().isActive
      ) {
        this.authStateService.resetAuthState();
      }
    }
  }

  private handleCreateMode(): Promise<boolean> {
    const remoteData = this.state.cleanFormData(this.state.remoteForm.getRawValue());
    return this.orchestrator.createRemote(
      remoteData,
      this.buildFinalConfig(),
      this.state.commandOptions(),
      this.dialogData?.wizardResume
    );
  }

  private async handleEditMode(): Promise<boolean> {
    const remoteName = this.state.currentRemoteName();
    const target = this.state.editTarget();

    if (target === 'remote' || target === null) {
      const remoteData = this.state.cleanFormData(this.state.remoteForm.getRawValue());
      // rclone keeps the token it is given, also an expired one, unless told to replace it.
      if (this.dialogData?.signIn) remoteData['config_refresh_token'] = true;
      return this.orchestrator.editRemote(
        remoteData,
        () => (target === null ? this.state.saveRemoteProfiles(remoteName) : Promise.resolve(true)),
        this.state.commandOptions()
      );
    }

    await this.authStateService.startAuth(remoteName, true, this.orchestrator.backendName);
    return this.state.saveRemoteProfiles(remoteName, target);
  }

  private buildFinalConfig(): RemoteConfigSections {
    this.saveCurrentStepProfile();
    let p = this.state.profiles();

    if (this.state.cloneTarget()) {
      const cloneFrom = this.dialogData?.cloneFrom;
      const targetName = this.state.remoteForm.get('name')?.value || this.state.currentRemoteName();
      if (cloneFrom && targetName && cloneFrom !== targetName) {
        p = retargetProfilesRemote(p, cloneFrom, targetName);
      }
    }

    const sections = Object.fromEntries(
      Object.entries(REMOTE_CONFIG_KEYS).map(([type, key]) => [
        key,
        p[type as keyof typeof p] ?? {},
      ])
    ) as unknown as RemoteConfigSections;
    return { ...sections, showOnTray: true };
  }

  saveCurrentStepProfile(): void {
    const editTargetValue = this.state.editTarget();
    const stepIdx = this.state.currentStep() - 1;
    const type =
      editTargetValue && editTargetValue !== 'remote'
        ? editTargetValue
        : stepIdx >= 0
          ? this.state.stepConfigs()[stepIdx]?.type
          : undefined;
    if (type && type !== 'remote') this.state.saveCurrentProfile(type);
  }

  onInteractiveContinue(answer: string | number | boolean | null): void {
    void this.orchestrator.submitInteractiveAnswer(answer).then(completed => {
      if (completed) this.dialogRef.close();
    });
  }

  scrollToSection(sectionId: string): void {
    this.hostEl.nativeElement
      .querySelector('#' + CSS.escape(sectionId))
      ?.scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'nearest' });
  }

  toggleSidebar(): void {
    this.isSidebarOpen.update(v => !v);
  }

  private closeSidebarIfOver(): void {
    if (this.sidebarMode() === 'over') {
      this.isSidebarOpen.set(false);
    }
  }

  onStepSelected(step: number): void {
    this.goToStep(step);
    this.closeSidebarIfOver();
  }

  onSectionScrolled(sectionId: string): void {
    this.scrollToSection(sectionId);
    this.closeSidebarIfOver();
  }

  onProfileSelected(event: { type: EditTarget; name: string }): void {
    this.state.selectProfile(event.type, event.name);
    this.closeSidebarIfOver();
  }

  onSharedNavigated(type: EditTarget): void {
    this.state.navigateToShared(type);
    this.closeSidebarIfOver();
  }

  onReturnFromShared(): void {
    this.state.returnFromShared();
    this.closeSidebarIfOver();
  }

  onSearchToggled(): void {
    this.state.tools.toggle('search');
    this.closeSidebarIfOver();
  }

  onCliImportToggled(): void {
    this.state.toggleCliImportVisibility();
    if (this.state.showCliImport()) this.closeSidebarIfOver();
  }

  onObscureToolToggled(): void {
    this.state.toggleObscureToolVisibility();
    if (this.state.showObscureTool()) this.closeSidebarIfOver();
  }

  readonly applicableCategories = computed(() => getConfigCategories(this.state.activeStepType()));

  readonly currentValues = (): Partial<Record<TemplateCategory, Record<string, unknown>>> => {
    const applicable = new Set(this.applicableCategories());
    const result: Partial<Record<TemplateCategory, Record<string, unknown>>> = {};

    for (const cat of applicable) {
      result[cat] = this.state.getProfileTemplateValues(toProfileType(cat));
    }

    return result;
  };

  onApplyTemplate(event: ApplyTemplateEvent): void {
    this.state.applyTemplate(event.values, this.state.activeStepType());
  }

  protected trackClientIdFocus(event: FocusEvent): void {
    this.state.clientIdFocused.set(
      event.type === 'focusin' && !!(event.target as Element).closest('[data-option="client_id"]')
    );
  }

  /** Escape closes like the close button, unless a control handled it or a question is open. */
  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    const top = this.dialog.openDialogs.at(-1);
    if (event.defaultPrevented || (top && top !== this.dialogRef)) return;
    void this.close();
  }

  /** Asks before settings the user entered are thrown away; a finished save closes directly. */
  async close(): Promise<void> {
    const entered = this.state.remoteForm.dirty || this.state.remoteConfigForm.dirty;
    if (
      entered &&
      !(await this.notificationService.confirmModal(
        'flow.workflow.unsavedChanges',
        this.translate.instant('modals.remoteConfig.discardConfirm'),
        'flow.workflow.discard',
        'common.cancel',
        { icon: 'warning', color: 'warn' }
      ))
    ) {
      return;
    }
    this.dialogRef.close();
  }
}
