import { TestBed } from '@angular/core/testing';
import { ElementRef, signal, WritableSignal } from '@angular/core';
import { FormControl, FormGroup } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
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
import { createInitialInteractiveFlowState } from '../../../../services/remote/utils/interactive-flow.utils';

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
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        RcloneValueMapperService,
        { provide: MatDialogRef, useValue: { close } },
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
        { provide: NotificationService, useValue: {} },
      ],
    });
    component = TestBed.runInInjectionContext(() => new RemoteConfigModalComponent());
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

  it('takes the user to the client ID field from the banner', () => {
    document.body.append(host);
    host.innerHTML = '<app-setting-control data-option="client_id"><input /></app-setting-control>';
    const input = host.querySelector('input') as HTMLInputElement;
    input.scrollIntoView = vi.fn();
    component.focusClientId();
    expect(input.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
    host.remove();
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
});
