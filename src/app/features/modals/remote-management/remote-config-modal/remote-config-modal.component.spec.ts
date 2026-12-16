import { TestBed } from '@angular/core/testing';
import { ElementRef, signal, WritableSignal } from '@angular/core';
import { FormControl, FormGroup } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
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
  let close: ReturnType<typeof vi.fn>;
  let createRemote: ReturnType<typeof vi.fn>;
  let submitAnswer: ReturnType<typeof vi.fn>;
  let standalone: boolean;
  let confirmModal: ReturnType<typeof vi.fn>;
  let openDialogs: unknown[];
  let remoteType: WritableSignal<string>;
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
    close = vi.fn();
    createRemote = vi.fn().mockResolvedValue(true);
    submitAnswer = vi.fn().mockResolvedValue(false);
    standalone = false;
    confirmModal = vi.fn().mockResolvedValue(false);
    openDialogs = [];
    remoteType = signal('');
    tauriWindow.setSize.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        RcloneValueMapperService,
        { provide: MatDialogRef, useValue: { close, updateSize: vi.fn() } },
        { provide: MatDialog, useValue: { openDialogs } },
        { provide: ModalService, useValue: { isDialogStandalone: (): boolean => standalone } },
        { provide: MAT_DIALOG_DATA, useValue: { wizardResume } },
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
            isSaveDisabled,
            isEditingExisting: signal(false),
            isAuthCancelled: signal(false),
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
            submitInteractiveAnswer: submitAnswer,
            cancelAuth: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: AuthStateService,
          useValue: { cancelAuth: vi.fn().mockResolvedValue(undefined) },
        },
        { provide: RemoteManagementService, useValue: {} },
        { provide: NotificationService, useValue: { confirmModal } },
      ],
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
});
