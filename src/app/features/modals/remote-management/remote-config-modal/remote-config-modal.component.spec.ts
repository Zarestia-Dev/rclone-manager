import { TestBed } from '@angular/core/testing';
import { computed, ElementRef, NO_ERRORS_SCHEMA, signal, WritableSignal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormControl, FormGroup } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService, TranslatePipe } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EditTarget } from '@app/types';
import { RemoteConfigModalComponent } from './remote-config-modal.component';
import { RemoteConfigStateService } from '../../../../services/remote/remote-config-state.service';
import { RemoteCreationOrchestrator } from '../../../../services/remote/remote-creation-orchestrator.service';
import { RcloneValueMapperService } from '../../../../services/remote/rclone-value-mapper.service';
import { AuthStateService } from '../../../../services/security/auth-state.service';
import { RemoteManagementService } from '../../../../services/remote/remote-management.service';
import { NotificationService } from '../../../../services/ui/notification.service';
import { ModalService } from '../../../../services/ui/modal.service';
import { createInitialInteractiveFlowState } from '../../../../services/remote/utils/interactive-flow.utils';

const tauriWindow = vi.hoisted(() => ({
  setSize: vi.fn().mockResolvedValue(undefined),
  center: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: (): typeof tauriWindow => tauriWindow,
  LogicalSize: class {
    constructor(
      readonly width: number,
      readonly height: number
    ) {}
  },
}));

describe('RemoteConfigModalComponent', () => {
  let component: RemoteConfigModalComponent;
  const host = document.createElement('div');
  let remoteForm: FormGroup;
  let configForm: FormGroup;
  let activeStep: WritableSignal<EditTarget>;
  let isSaveDisabled: WritableSignal<boolean>;
  let isEditingExisting: WritableSignal<boolean>;
  let close: ReturnType<typeof vi.fn>;
  let createRemote: ReturnType<typeof vi.fn>;
  let editRemote: ReturnType<typeof vi.fn>;
  let submitAnswer: ReturnType<typeof vi.fn>;
  let standalone: boolean;
  let confirmModal: ReturnType<typeof vi.fn>;
  let openDialogs: unknown[];
  let remoteType: WritableSignal<string>;
  let dialogData: { wizardResume?: unknown; signIn?: boolean };
  const wizardResume = { remoteName: 'old-drive', goal: 'migrate', answers: { keepOld: 'keep' } };

  beforeEach(() => {
    remoteForm = new FormGroup({
      name: new FormControl('drive'),
      type: new FormControl('drive'),
      token: new FormControl('initial'),
    });
    configForm = new FormGroup({
      vfsConfig: new FormGroup({
        options: new FormGroup({ vfs_cache_mode: new FormControl('off') }),
      }),
    });
    activeStep = signal<EditTarget>('vfs');
    isSaveDisabled = signal(true);
    isEditingExisting = signal(false);
    close = vi.fn();
    createRemote = vi.fn().mockResolvedValue(true);
    editRemote = vi.fn().mockResolvedValue(true);
    submitAnswer = vi.fn().mockResolvedValue(false);
    standalone = false;
    confirmModal = vi.fn().mockResolvedValue(false);
    openDialogs = [];
    remoteType = signal('');
    dialogData = { wizardResume };
    tauriWindow.setSize.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        RcloneValueMapperService,
        { provide: MatDialogRef, useValue: { close, updateSize: vi.fn() } },
        { provide: MatDialog, useValue: { openDialogs } },
        { provide: ModalService, useValue: { isDialogStandalone: (): boolean => standalone } },
        { provide: MAT_DIALOG_DATA, useValue: dialogData },
        { provide: ElementRef, useValue: { nativeElement: host } },
        {
          provide: RemoteConfigStateService,
          useValue: {
            remoteForm,
            remoteConfigForm: configForm,
            remoteEditVisibleSections: signal(new Set()),
            activeStepType: activeStep,
            getProfileTemplateValues: (type: string): Record<string, unknown> =>
              configForm.get(`${type}Config.options`)?.getRawValue() ?? {},
            cleanFormData: (data: Record<string, unknown>): Record<string, unknown> => data,
            interactiveFlowState: signal(createInitialInteractiveFlowState()),
            commandOptions: signal([]),
            init: vi.fn().mockResolvedValue(undefined),
            isInitializing: signal(true),
            loadFailed: signal(false),
            initializationFailed: signal(false),
            isSaveDisabled,
            isEditingExisting,
            isAuthCancelled: signal(false),
            isAuthInProgress: signal(false),
            currentRemoteName: signal('drive'),
            editTarget: signal(null),
            currentStep: signal(1),
            stepConfigs: signal([]),
            profiles: signal({}),
            cloneTarget: signal(false),
            remoteTypeSignal: remoteType,
          },
        },
        {
          provide: RemoteCreationOrchestrator,
          useValue: {
            createRemote,
            editRemote,
            submitInteractiveAnswer: submitAnswer,
            cancelAuth: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: AuthStateService,
          useValue: { cancelAuth: vi.fn().mockResolvedValue(undefined) },
        },
        { provide: RemoteManagementService, useValue: {} },
        { provide: NotificationService, useValue: { confirmModal, showError: vi.fn() } },
      ],
    });
    // A test that renders sees this template only, not the forms in it.
    TestBed.overrideComponent(RemoteConfigModalComponent, {
      set: {
        imports: [NgTemplateOutlet, TranslatePipe],
        schemas: [NO_ERRORS_SCHEMA],
        providers: [],
      },
    });
    component = TestBed.runInInjectionContext(() => new RemoteConfigModalComponent());
  });

  it('grows a standalone window once, when the type of the new remote is chosen', async () => {
    standalone = true;
    TestBed.runInInjectionContext(() => new RemoteConfigModalComponent());
    TestBed.tick();
    expect(tauriWindow.setSize).not.toHaveBeenCalled();

    remoteType.set('drive');
    TestBed.tick();
    remoteType.set('');
    TestBed.tick();
    await Promise.resolve();
    expect(tauriWindow.setSize).toHaveBeenCalledExactlyOnceWith({ width: 1024, height: 768 });
    expect(tauriWindow.center).toHaveBeenCalled();
  });

  it('saves by itself for a new sign-in, once the remote is loaded', async () => {
    isSaveDisabled.set(false);
    const open = async (): Promise<void> => {
      TestBed.runInInjectionContext(() => new RemoteConfigModalComponent());
      await vi.waitFor(() =>
        expect(TestBed.inject(RemoteConfigStateService).isInitializing()).toBe(false)
      );
      await Promise.resolve();
    };
    await open();
    expect(createRemote).not.toHaveBeenCalled();

    dialogData.signIn = true;
    TestBed.inject(RemoteConfigStateService).isInitializing.set(true);
    vi.mocked(TestBed.inject(RemoteConfigStateService).init).mockRejectedValueOnce(new Error());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await open();
    expect(createRemote).not.toHaveBeenCalled();

    TestBed.inject(RemoteConfigStateService).isInitializing.set(true);
    await open();
    expect(createRemote).toHaveBeenCalledOnce();
  });

  it('asks rclone to replace the token only for a new sign-in', async () => {
    isSaveDisabled.set(false);
    isEditingExisting.set(true);
    await component.onSubmit();
    expect(editRemote.mock.lastCall?.[0]).not.toHaveProperty('config_refresh_token');

    dialogData.signIn = true;
    await component.onSubmit();
    expect(editRemote.mock.lastCall?.[0]).toMatchObject({
      token: 'initial',
      config_refresh_token: true,
    });
  });

  it('updates template values when an operation form changes', () => {
    expect(component.currentValues().vfs?.['vfs_cache_mode']).toBe('off');
    configForm.get('vfsConfig.options.vfs_cache_mode')?.setValue('full');
    expect(component.currentValues().vfs?.['vfs_cache_mode']).toBe('full');
  });

  it('offers the runtime remote as the remote section of a template', () => {
    const profile = vi.fn().mockReturnValue({ chunk_size: '64M' });
    TestBed.inject(RemoteConfigStateService).getProfileTemplateValues = profile;
    activeStep.set('runtimeRemote');
    expect(component.currentValues()).toEqual({ remote: { chunk_size: '64M' } });
    expect(profile).toHaveBeenCalledWith('runtimeRemote');
  });

  it('takes no template for the remote itself', () => {
    activeStep.set('remote');
    expect(component.applicableCategories()).toEqual([]);
    expect(component.currentValues()).toEqual({});
  });

  it('does not close after an unsuccessful answer submission', async () => {
    component.onInteractiveContinue(null);
    await Promise.resolve();
    expect(close).not.toHaveBeenCalled();
  });

  it('hands the wizard choices to the remote creation flow', async () => {
    isSaveDisabled.set(false);
    await component.onSubmit();

    expect(createRemote).toHaveBeenCalledExactlyOnceWith(
      remoteForm.getRawValue(),
      expect.objectContaining({ showOnTray: true }),
      [],
      wizardResume
    );
    expect(close).toHaveBeenCalledOnce();
  });

  it('closes only when answer submission explicitly succeeds', async () => {
    submitAnswer.mockResolvedValue(true);
    component.onInteractiveContinue('yes');
    await Promise.resolve();
    expect(close).toHaveBeenCalledOnce();
  });

  it('closes without asking while nothing was entered', async () => {
    await component.close();
    expect(confirmModal).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it('asks before entered settings are thrown away, and stays open when kept', async () => {
    remoteForm.markAsDirty();
    await component.close();
    expect(confirmModal).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();

    confirmModal.mockResolvedValue(true);
    await component.close();
    expect(close).toHaveBeenCalledOnce();
  });

  it('closes a finished save without asking', async () => {
    configForm.markAsDirty();
    isSaveDisabled.set(false);
    await component.onSubmit();
    expect(confirmModal).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it('leaves Escape to a question open on top of it', async () => {
    openDialogs.push({});
    component.onEscape(new KeyboardEvent('keydown', { key: 'Escape' }));
    await Promise.resolve();
    expect(close).not.toHaveBeenCalled();
  });

  it('names the operation of a step and says it is optional, only for a new remote', async () => {
    const flagType = signal('copy');
    const editTarget = signal<EditTarget>(null);
    Object.assign(TestBed.inject(RemoteConfigStateService), {
      editTarget,
      activeFlagType: flagType,
      currentStep: signal(2),
      stepConfigs: computed(() => [
        { type: 'remote' },
        { type: flagType(), icon: 'copy', label: `modals.remoteConfig.steps.${flagType()}` },
      ]),
      isInitializing: signal(false),
      isPopulatingForm: signal(false),
      isLoadingFlags: signal(false),
      isLoadingServeFields: signal(false),
      editTargetStepKey: signal(null),
      isSearchVisible: signal(false),
      searchQuery: signal(''),
      showCliImport: signal(false),
      showObscureTool: signal(false),
      activeSensitiveFields: signal([]),
      profileNamesMap: signal({}),
      profileOptions: signal({}),
      selectedProfileName: signal({}),
      existingRemotes: signal([]),
      linkedProfileSelectFields: signal([]),
      highlightedFieldsForActiveProfiles: signal([]),
      isActiveStepInvalid: signal(false),
      canSelectWindowsMountTarget: signal(false),
      oauthHelperUrl: signal(null),
      getOperationConfigGroup: () => new FormGroup({}),
      getDynamicFlagFields: () => [],
    });
    const fixture = TestBed.createComponent(RemoteConfigModalComponent);
    await fixture.whenStable();
    const intro = (): string | undefined =>
      fixture.nativeElement.querySelector('.step-intro')?.textContent;

    expect(intro()).toContain('modals.remoteConfig.steps.copy');
    expect(intro()).toContain('dashboard.appDetail.copyDesc');
    expect(intro()).toContain('modals.remoteConfig.optionalOperation');

    // Shared settings are not an operation.
    flagType.set('vfs');
    await fixture.whenStable();
    expect(intro()).toContain('modals.remoteConfig.steps.vfs');
    expect(intro()).not.toContain('optionalOperation');

    editTarget.set('vfs');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('app-profile-switcher')).not.toBeNull();
    expect(intro()).toBeUndefined();
  });
});
