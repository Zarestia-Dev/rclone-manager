import { TestBed } from '@angular/core/testing';
import { FormBuilder, FormControl, FormGroup, Validators } from '@angular/forms';
import { WritableSignal, signal } from '@angular/core';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { provideTranslateService } from '@ngx-translate/core';
import { DialogData, RemoteConfigStateService } from './remote-config-state.service';
import { AuthStateService } from '../security/auth-state.service';
import { RemoteManagementService } from './remote-management.service';
import { FileSystemService } from '../operations/file-system.service';
import { ActivityService } from '../operations/activity.service';
import { MountManagementService } from '../operations/mount-management.service';
import { ServeManagementService } from '../operations/serve-management.service';
import { FlagConfigService } from './flag-config.service';
import { ValidatorRegistryService } from '../ui/validation/validator-registry.service';
import { IconService } from '../ui/icon.service';
import { JobManagementService } from '../operations/job-management.service';
import { NotificationService } from '../ui/notification.service';
import { PathService } from '../infrastructure/platform/path.service';
import { PathInspectionService } from '../infrastructure/platform/path-inspection.service';
import { RcloneValueMapperService } from './rclone-value-mapper.service';
import { RemoteFacadeService } from '../facade/remote-facade.service';
import { RemotePresetsService } from './remote-presets';
import { RemoteCreationOrchestrator } from './remote-creation-orchestrator.service';
import { AppSettingsService } from '../settings/app-settings.service';
import { BackendService } from '../infrastructure/system/backend.service';
import {
  createDefaultRemoteFeatures,
  createDefaultRemoteStatus,
  RcConfigOption,
  RemoteSettings,
} from '@app/types';
import { ImportResult } from './cli-flag-mapper.service';

describe('RemoteConfigStateService', () => {
  let service: RemoteConfigStateService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        FormBuilder,
        RemoteConfigStateService,
        {
          provide: AuthStateService,
          useValue: {
            isAuthInProgress: signal(false),
            isAuthCancelled: signal(false),
            oauthUrl: signal(null),
          },
        },
        {
          provide: RemoteManagementService,
          useValue: {
            isInteractiveRemote: (type: string): boolean => type === 'onedrive',
            getRemotes: vi.fn().mockResolvedValue([]),
            refreshConfigs: vi.fn().mockResolvedValue(undefined),
            getRemoteConfigFields: vi.fn().mockResolvedValue([]),
            getRemoteTypes: vi.fn().mockResolvedValue([]),
          },
        },
        {
          provide: FileSystemService,
          useValue: {
            canSelectDriveLetter: (): boolean => false,
          },
        },
        { provide: ActivityService, useValue: { renameProfile: vi.fn() } },
        {
          provide: MountManagementService,
          useValue: {
            getMountTypes: vi.fn().mockResolvedValue([]),
          },
        },
        {
          provide: ServeManagementService,
          useValue: {
            getServeTypes: vi.fn().mockResolvedValue([]),
            getServeConfigFields: vi.fn().mockResolvedValue([]),
          },
        },
        {
          provide: FlagConfigService,
          useValue: {
            loadAllFlagFields: vi.fn().mockResolvedValue({}),
            loadConfigFields: vi.fn().mockResolvedValue({}),
            loadServeFlagFields: vi.fn().mockResolvedValue([]),
            defaultMountType: signal(undefined),
          },
        },
        {
          provide: ValidatorRegistryService,
          useValue: {
            createRemoteNameValidator: vi.fn().mockReturnValue(() => null),
            setupOperationValidation: vi.fn(),
          },
        },
        {
          provide: IconService,
          useValue: {
            getIconName: vi.fn().mockReturnValue('hard-drive'),
          },
        },
        {
          provide: JobManagementService,
          useValue: {},
        },
        {
          provide: NotificationService,
          useValue: {
            showSuccess: vi.fn(),
            showError: vi.fn(),
            showWarning: vi.fn(),
          },
        },
        PathService,
        {
          provide: BackendService,
          useValue: { isWindows: (): boolean => false, activeBackend: signal('Local') },
        },
        {
          provide: PathInspectionService,
          useValue: {
            createRequiredDirectories: vi.fn().mockResolvedValue(undefined),
            resolveDefaultPath: vi.fn().mockResolvedValue('/default/path'),
          },
        },
        RcloneValueMapperService,
        {
          provide: RemoteFacadeService,
          useValue: {
            loadRemotes: vi.fn().mockResolvedValue([]),
            getRemote: vi.fn(),
            cloneRemote: vi.fn().mockResolvedValue(null),
            getRemoteSettings: vi.fn().mockReturnValue({}),
          },
        },
        {
          provide: RemotePresetsService,
          useValue: {
            resolvePresets: vi.fn().mockReturnValue({}),
          },
        },
        {
          provide: RemoteCreationOrchestrator,
          useValue: {
            isInteractiveContinueDisabled: signal(false),
            oauthHelperUrl: signal(null),
          },
        },
        {
          provide: AppSettingsService,
          useValue: {
            saveRemoteSettings: vi.fn().mockResolvedValue(undefined),
          },
        },
      ],
    });

    service = TestBed.inject(RemoteConfigStateService);
  });

  const setDialogData = (data: DialogData): void => {
    (service as unknown as { dialogData: WritableSignal<DialogData> }).dialogData.set(data);
  };

  const field = (name: string, defaultValue = ''): RcConfigOption => ({
    Name: name,
    FieldName: name,
    Type: 'string',
    Default: defaultValue,
    DefaultStr: defaultValue,
    Help: '',
  });

  it('requires a provider before creating or leaving step one even for an optional rclone field', () => {
    service.isInitializing.set(false);
    service.remoteForm.patchValue({ name: 'Store', type: 's3' });
    service.dynamicRemoteFields.set([
      { ...field('provider'), Examples: [{ Value: 'AWS', Help: 'Amazon' }] },
    ]);
    const provider = new FormControl('');
    service.remoteForm.addControl('provider', provider);
    expect(service.remoteForm.valid).toBe(true);
    expect(service.isNextDisabled()).toBe(true);
    expect(service.isSaveDisabled()).toBe(true);
    expect(service.isStepClickable(2)).toBe(false);
    provider.setValue('AWS');
    expect(service.isNextDisabled()).toBe(false);
    expect(service.isSaveDisabled()).toBe(false);
    expect(service.isStepClickable(2)).toBe(true);
    provider.setValue(null);
    expect(service.isSaveDisabled()).toBe(true);
  });

  it('updates the question mode when the type changes and keeps unrelated options', async () => {
    setDialogData({ remoteType: '', wizardResume: 'start' });
    expect(service.saveButtonLabel()).toBe('wizards.remoteConfig.createAndContinue');
    service.commandOptions.set([{ key: 'custom', value: 1 }]);
    service.remoteForm.patchValue({ name: 'Store', type: 'onedrive' });
    await service.onRemoteTypeChange();
    expect(service.commandOptions()).toEqual([
      { key: 'custom', value: 1 },
      { key: 'nonInteractive', value: true },
    ]);
    service.remoteForm.get('type')?.setValue('local');
    await service.onRemoteTypeChange();
    expect(service.commandOptions()).toEqual([{ key: 'custom', value: 1 }]);
  });

  describe('shared client ID notice', () => {
    const openDriveForm = (): void => {
      service.dynamicRemoteFields.set([field('client_id'), field('client_secret')]);
      service.remoteForm.addControl('client_id', new FormControl(''));
      service.remoteForm.controls['type'].setValue('drive');
    };

    it('shows for a Google Drive form with an empty client ID, and goes once one is entered', () => {
      openDriveForm();
      expect(service.sharedClientId()?.severity).toBe('warning');

      service.remoteForm.controls['client_id'].setValue('x.apps.googleusercontent.com');
      expect(service.sharedClientId()).toBeUndefined();
    });

    it('waits until the client ID field is left, so typing does not move the field', () => {
      openDriveForm();
      expect(service.sharedClientId()?.severity).toBe('warning');
      service.clientIdFocused.set(true);
      service.remoteForm.controls['client_id'].setValue('x');
      expect(service.sharedClientId()?.severity).toBe('warning');

      service.clientIdFocused.set(false);
      expect(service.sharedClientId()).toBeUndefined();
    });

    it('stays hidden while the form has no client ID field to fill in', () => {
      service.remoteForm.controls['type'].setValue('drive');
      expect(service.sharedClientId()).toBeUndefined();
    });
  });

  describe('the filter profile of a delete', () => {
    const filterSelectOffered = (): boolean =>
      service.linkedProfileSelectFields().some(select => select.type === 'filter');
    const setMode = (mode: string): void => {
      const options = service.remoteConfigForm.get('deleteConfig.options') as FormGroup;
      options.addControl('deleteMode', new FormControl('files'), { emitEvent: false });
      options.get('deleteMode')?.setValue(mode);
    };

    it('is offered for the delete modes that obey the filters and for any other operation', () => {
      service.currentStep.set(service.stepConfigs().findIndex(s => s.type === 'delete') + 1);
      expect(filterSelectOffered()).toBe(true);
      for (const mode of ['files', 'filesAndEmptyFolders']) {
        setMode(mode);
        expect(filterSelectOffered(), mode).toBe(true);
      }
      service.currentStep.set(service.stepConfigs().findIndex(s => s.type === 'copy') + 1);
      setMode('purge');
      expect(filterSelectOffered()).toBe(true);
    });

    it('is not offered when the mode ignores the filters', () => {
      service.currentStep.set(service.stepConfigs().findIndex(s => s.type === 'delete') + 1);
      for (const mode of ['purge', 'emptyFolders']) {
        setMode(mode);
        expect(filterSelectOffered(), mode).toBe(false);
      }
      setMode('files');
      expect(filterSelectOffered()).toBe(true);
    });
  });

  describe('profile persistence', () => {
    // The backend turns a saved `X:/` into `X:` when it mounts, so the form keeps what was entered.
    it.each(['X:', 'X:\\', 'X:/'])(
      'saves a Windows mount destination %s as entered',
      async input => {
        const expected = input;
        vi.spyOn(TestBed.inject(BackendService), 'isWindows').mockReturnValue(true);
        const initial = {
          mountConfigs: { Default: { app: {}, rclone: { fs: 'drive:', mountPoint: 'W:' } } },
        };
        (service as unknown as { initialConfig: unknown }).initialConfig = initial;
        setDialogData({ name: 'drive', remoteType: 'drive' });
        service.initProfiles({ remoteType: 'drive' });
        await service.selectProfile('mount', 'Default');
        service.remoteConfigForm.get('mountConfig.dest.path')?.setValue(input);

        expect(await service.saveRemoteProfiles('drive', 'mount')).toBe(true);
        expect(TestBed.inject(AppSettingsService).saveRemoteSettings).toHaveBeenCalledWith(
          'drive',
          {
            mountConfigs: {
              Default: { app: {}, rclone: { fs: 'drive:', mountPoint: expected } },
            },
          },
          'Local'
        );
        expect(initial.mountConfigs.Default.rclone.mountPoint).toBe('W:');
      }
    );

    it.each(['*', '\\\\server\\share', 'Relative\\Mount'])(
      'preserves the saved Windows target %s when another profile setting changes',
      async mountPoint => {
        vi.spyOn(TestBed.inject(BackendService), 'isWindows').mockReturnValue(true);
        const initial = {
          mountConfigs: { Default: { app: {}, rclone: { fs: 'drive:', mountPoint } } },
        };
        (service as unknown as { initialConfig: unknown }).initialConfig = initial;
        setDialogData({ name: 'drive', remoteType: 'drive' });
        service.initProfiles({ remoteType: 'drive' });
        await service.selectProfile('mount', 'Default');
        expect(service.remoteConfigForm.get('mountConfig.dest.path')?.value).toBe(mountPoint);
        service.remoteConfigForm.get('mountConfig.autoStart')?.setValue(true);

        expect(await service.saveRemoteProfiles('drive', 'mount')).toBe(true);
        expect(TestBed.inject(AppSettingsService).saveRemoteSettings).toHaveBeenCalledWith(
          'drive',
          {
            mountConfigs: {
              Default: { app: { autoStart: true }, rclone: { fs: 'drive:', mountPoint } },
            },
          },
          'Local'
        );
      }
    );

    it('uses the last successful save as the baseline for subsequent edits', async () => {
      const initial = {
        syncConfigs: { Default: { app: {}, rclone: { srcFs: '/old', dstFs: 'drive:' } } },
      };
      (service as unknown as { initialConfig: unknown }).initialConfig = initial;
      service.initProfiles({ remoteType: 'drive' });
      const saved = { app: {}, rclone: { srcFs: '/first', dstFs: 'drive:' } };
      service.updateProfileConfig('sync', 'Default', saved);
      expect(await service.saveRemoteProfiles('drive')).toBe(true);
      const next = { app: {}, rclone: { srcFs: '/second', dstFs: 'drive:' } };
      service.updateProfileConfig('sync', 'Default', next);
      expect(await service.saveRemoteProfiles('drive')).toBe(true);
      expect(TestBed.inject(AppSettingsService).saveRemoteSettings).toHaveBeenLastCalledWith(
        'drive',
        { syncConfigs: { Default: next } },
        'Local'
      );
      expect(initial.syncConfigs.Default.rclone.srcFs).toBe('/old');
    });

    it('sends changed sections with their backend owner', async () => {
      const original = {
        syncConfigs: { Default: { app: {}, rclone: { srcFs: '/old', dstFs: 'drive:' } } },
        mountConfigs: { Default: { app: {}, rclone: { fs: 'drive:', mountPoint: '/mnt' } } },
      };
      (service as unknown as { initialConfig: unknown }).initialConfig = original;
      service.initProfiles({ remoteType: 'drive' });
      service.updateProfileConfig('sync', 'Default', {
        app: {},
        rclone: { srcFs: '/new', dstFs: 'drive:' },
      });
      const save = vi.mocked(TestBed.inject(AppSettingsService).saveRemoteSettings);
      expect(await service.saveRemoteProfiles('drive')).toBe(true);
      expect(save).toHaveBeenCalledWith(
        'drive',
        {
          syncConfigs: { Default: { app: {}, rclone: { srcFs: '/new', dstFs: 'drive:' } } },
        },
        'Local'
      );
      expect(
        vi.mocked(TestBed.inject(PathInspectionService).createRequiredDirectories).mock
          .invocationCallOrder[0]
      ).toBeLessThan(save.mock.invocationCallOrder[0]);
    });

    it('preserves deletion intent and keeps the baseline on a failed save', async () => {
      const original = {
        syncConfigs: { Old: { app: {}, rclone: { srcFs: '/old', dstFs: 'drive:' } } },
      };
      (service as unknown as { initialConfig: unknown }).initialConfig = original;
      service.initProfiles({ remoteType: 'drive' });
      service.profiles.update(profiles => ({ ...profiles, sync: {} }));
      const save = vi.mocked(TestBed.inject(AppSettingsService).saveRemoteSettings);
      const failure = new Error('save failed');
      save.mockRejectedValueOnce(failure);
      expect(await service.saveRemoteProfiles('drive')).toBe(false);
      expect(TestBed.inject(NotificationService).showError).toHaveBeenCalledWith(failure);
      expect(await service.saveRemoteProfiles('drive')).toBe(true);
      expect(save).toHaveBeenNthCalledWith(1, 'drive', { syncConfigs: {} }, 'Local');
      expect(save).toHaveBeenNthCalledWith(2, 'drive', { syncConfigs: {} }, 'Local');
    });
  });

  describe('a profile made elsewhere and not saved yet', () => {
    const stored = {
      mountConfigs: { Default: { app: {}, rclone: { fs: 'drive:', mountPoint: '/mnt/a' } } },
    };
    const pending = {
      type: 'mount',
      name: 'Docs',
      settings: {
        mountConfigs: {
          Default: stored.mountConfigs.Default,
          Docs: { app: { vfsProfile: 'Docs' }, rclone: { fs: 'drive:Docs', mountPoint: '/mnt/b' } },
        },
        vfsConfigs: { Docs: { vfs_cache_mode: 'full' } },
      },
    };

    it('opens as a new profile, selected, with the profiles it refers to', () => {
      (service as unknown as { initialConfig: unknown }).initialConfig = structuredClone(stored);
      setDialogData({ name: 'drive', remoteType: 'drive' });
      service.initProfiles({
        remoteType: 'drive',
        editTarget: 'mount',
        targetProfile: 'Docs',
        initialProfile: pending,
      });

      expect(service.selectedProfileName()['mount']).toBe('Docs');
      expect(Object.keys(service.profiles()['mount'])).toEqual(['Default', 'Docs']);
      expect(service.profiles()['vfs']).toEqual({ Docs: { vfs_cache_mode: 'full' } });
    });

    it('is saved only when the dialog saves, and leaves the stored profiles as they were', async () => {
      (service as unknown as { initialConfig: unknown }).initialConfig = structuredClone(stored);
      setDialogData({ name: 'drive', remoteType: 'drive' });
      service.initProfiles({
        remoteType: 'drive',
        editTarget: 'mount',
        targetProfile: 'Docs',
        initialProfile: pending,
      });
      const save = TestBed.inject(AppSettingsService).saveRemoteSettings as ReturnType<
        typeof vi.fn
      >;
      expect(save).not.toHaveBeenCalled();

      await service.selectProfile('mount', 'Docs');
      expect(await service.saveRemoteProfiles('drive', 'mount')).toBe(true);
      const [, written] = save.mock.calls[0];
      expect(Object.keys(written['mountConfigs'])).toContain('Docs');
      expect(written['vfsConfigs']).toEqual({ Docs: { vfs_cache_mode: 'full' } });
    });

    it('takes the place of a Default profile nobody set up', () => {
      (service as unknown as { initialConfig: unknown }).initialConfig = structuredClone(stored);
      setDialogData({ name: 'drive', remoteType: 'drive' });
      const { Docs } = pending.settings.mountConfigs;
      service.initProfiles({
        remoteType: 'drive',
        editTarget: 'mount',
        targetProfile: 'Docs',
        initialProfile: {
          ...pending,
          settings: { mountConfigs: { Docs } },
          replacesDefault: true,
        },
      });
      expect(service.profiles()['mount']).toEqual({ Docs });
      expect(service.selectedProfileName()['mount']).toBe('Docs');
    });

    it('is ignored when it names an operation without profiles', () => {
      (service as unknown as { initialConfig: unknown }).initialConfig = structuredClone(stored);
      setDialogData({ name: 'drive', remoteType: 'drive' });
      service.initProfiles({
        remoteType: 'drive',
        initialProfile: { type: 'nothing', name: 'x', settings: { nothingConfigs: { x: {} } } },
      });
      expect(Object.keys(service.profiles()['mount'])).toEqual(['Default']);
    });
  });

  describe('displayed Default profiles', () => {
    beforeEach(() => {
      service.initProfiles({ remoteType: 'drive' });
    });

    it('shows defaults without inserting them into saved profile collections', async () => {
      expect(service.profiles().filter).toEqual({});
      expect(service.profileNamesMap().filter).toEqual(['Default']);
      expect(service.profileLists().filter).toEqual([{ name: 'Default' }]);
      expect(service.profileOptions().filter).toEqual(['Default']);
      await service.selectProfile('filter', 'Default');
      service.saveCurrentProfile('filter');
      expect(service.profiles().filter).toEqual({});
      expect(await service.saveRemoteProfiles('drive')).toBe(true);
      expect(TestBed.inject(AppSettingsService).saveRemoteSettings).toHaveBeenCalledWith(
        'drive',
        {},
        'Local'
      );
    });

    it('saves what a profile sets, not the global values it shows', async () => {
      const option = (name: string, value: string): RcConfigOption => ({
        ...field(name, 'off'),
        Value: value,
      });
      service.dynamicFlagFields.update(fields => ({
        ...fields,
        vfs: [option('mode', 'full'), option('kept', 'full'), option('own', 'off')],
      }));
      service.updateProfileConfig('vfs', 'Default', { kept: 'full' });
      await service.selectProfile('vfs', 'Default');
      const options = service.remoteConfigForm.get('vfsConfig.options');
      expect(options?.getRawValue()).toEqual({ mode: 'full', kept: 'full', own: 'off' });
      options?.get('own')?.setValue('writes');
      service.saveCurrentProfile('vfs', true);
      expect(service.profiles().vfs['Default']).toEqual({ kept: 'full', own: 'writes' });

      options?.get('mode')?.setValue('off');
      service.saveCurrentProfile('vfs', true);
      expect(service.profiles().vfs['Default']).toEqual({
        mode: 'off',
        kept: 'full',
        own: 'writes',
      });
    });

    it('materializes an edited default in the saved section', async () => {
      service.dynamicFlagFields.update(fields => ({ ...fields, filter: [field('include', '')] }));
      service.addDynamicFieldsToForm();
      const control = service.remoteConfigForm.get('filterConfig.options.include') as FormControl;
      control.setValue('*.jpg');
      control.markAsDirty();
      expect(await service.saveRemoteProfiles('drive')).toBe(true);
      expect(TestBed.inject(AppSettingsService).saveRemoteSettings).toHaveBeenCalledWith(
        'drive',
        { filterConfigs: { Default: { include: '*.jpg' } } },
        'Local'
      );
    });

    it('persists an explicitly saved empty Default', async () => {
      expect(await service.saveRemoteProfiles('drive', 'filter')).toBe(true);
      expect(TestBed.inject(AppSettingsService).saveRemoteSettings).toHaveBeenCalledWith(
        'drive',
        { filterConfigs: { Default: {} } },
        'Local'
      );
    });

    it('saves serve defaults sparsely and removes autoStart when switched back off', async () => {
      service.remoteForm.patchValue({ name: 'drive' });
      await service.selectProfile('serve', 'Default');
      const group = service.getOperationConfigGroup('serve');
      const save = vi.mocked(TestBed.inject(AppSettingsService).saveRemoteSettings);
      expect(await service.saveRemoteProfiles('drive', 'serve')).toBe(true);
      const defaults = { app: {}, rclone: { fs: 'drive:' } };
      expect(save).toHaveBeenLastCalledWith(
        'drive',
        { serveConfigs: { Default: defaults } },
        'Local'
      );
      group.get('autoStart')?.setValue(true);
      expect(await service.saveRemoteProfiles('drive', 'serve')).toBe(true);
      const enabled = { app: { autoStart: true }, rclone: { fs: 'drive:' } };
      expect(save).toHaveBeenLastCalledWith(
        'drive',
        { serveConfigs: { Default: enabled } },
        'Local'
      );
      group.get('autoStart')?.setValue(false);
      expect(await service.saveRemoteProfiles('drive', 'serve')).toBe(true);
      expect(save).toHaveBeenLastCalledWith(
        'drive',
        { serveConfigs: { Default: defaults } },
        'Local'
      );
    });

    it('does not resurrect the last deleted profile while displaying Default', async () => {
      (service as unknown as { initialConfig: unknown }).initialConfig = {
        filterConfigs: { Default: {} },
      };
      service.initProfiles({ remoteType: 'drive' });
      service.deleteProfile('filter', 'Default');
      await Promise.resolve();
      expect(service.selectedProfileName().filter).toBe('Default');
      expect(service.profiles().filter).toEqual({});
      expect(await service.saveRemoteProfiles('drive')).toBe(true);
      expect(TestBed.inject(AppSettingsService).saveRemoteSettings).toHaveBeenCalledWith(
        'drive',
        { filterConfigs: {} },
        'Local'
      );
    });

    it('can duplicate and rename a displayed default into a real profile', async () => {
      service.duplicateProfile('filter', 'Default');
      await Promise.resolve();
      expect(service.selectedProfileName().filter).toBe('Default-1');
      expect(service.profiles().filter).toEqual({ 'Default-1': {} });
      await vi.waitFor(() => expect(service.profileState().filter.mode).toBe('edit'));
      service.setProfileTempName('filter', 'Photos');
      service.saveProfile('filter');
      expect(service.profiles().filter).toEqual({ Photos: {} });
    });
  });

  describe('profile transitions', () => {
    beforeEach(() => {
      service.initProfiles({ remoteType: 'drive' });
      service.remoteForm.patchValue({ name: 'my-drive', type: 'drive' });
      service.dynamicFlagFields.update(fields => ({
        ...fields,
        vfs: [field('vfs_cache_mode', 'off')],
        mount: [field('read_only', 'false')],
      }));
      service.addDynamicFieldsToForm();
    });

    it('prevents deletion of a filter referenced by an operation profile', () => {
      service.updateProfileConfig('filter', 'SafeFiles', { include: ['*.jpg'] });
      service.updateProfileConfig('sync', 'Default', {
        app: { filterProfile: 'SafeFiles' },
        rclone: { srcFs: '/src', dstFs: 'drive:' },
      });
      service.deleteProfile('filter', 'SafeFiles');
      expect(service.profiles().filter['SafeFiles']).toEqual({ include: ['*.jpg'] });
      expect(TestBed.inject(NotificationService).showWarning).toHaveBeenCalled();
      expect(service.getProfileActionState('filter', 'SafeFiles').delete.disabled).toBe(true);
    });

    it('resets missing options to defaults when switching profiles and preserves validators', async () => {
      service.updateProfileConfig('vfs', 'Full', { vfs_cache_mode: 'full', custom: 'old' });
      service.updateProfileConfig('vfs', 'Empty', {});
      const control = service.remoteConfigForm.get(
        'vfsConfig.options.vfs_cache_mode'
      ) as FormControl;
      control.addValidators(Validators.required);

      await service.selectProfile('vfs', 'Full');
      await service.selectProfile('vfs', 'Empty');

      expect(control.value).toBe('off');
      expect(control.hasValidator(Validators.required)).toBe(true);
      expect(service.remoteConfigForm.get('vfsConfig.options.custom')).toBeNull();
    });

    it('copies the latest edits when duplicating the selected profile', async () => {
      service.updateProfileConfig('vfs', 'Default', { vfs_cache_mode: 'writes' });
      await service.selectProfile('vfs', 'Default');
      service.remoteConfigForm.get('vfsConfig.options.vfs_cache_mode')?.setValue('full');

      service.duplicateProfile('vfs', 'Default');
      await Promise.resolve();

      const selected = service.selectedProfileName().vfs ?? '';
      expect(selected).toBeTruthy();
      expect(selected).not.toBe('Default');
      expect(service.profiles().vfs[selected]).toEqual({ vfs_cache_mode: 'full' });
      expect(service.remoteConfigForm.get('vfsConfig.options.vfs_cache_mode')?.value).toBe('full');
    });

    it('duplicates an inactive profile without replacing it with the active form values', async () => {
      service.updateProfileConfig('vfs', 'Other', { vfs_cache_mode: 'writes' });
      service.remoteConfigForm.get('vfsConfig.options.vfs_cache_mode')?.setValue('full');
      service.remoteConfigForm.get('vfsConfig')?.markAsDirty();

      service.duplicateProfile('vfs', 'Other');
      await Promise.resolve();

      expect(service.profiles().vfs[service.selectedProfileName().vfs ?? '']).toEqual({
        vfs_cache_mode: 'writes',
      });
      expect(service.profiles().vfs['Default']).toEqual({ vfs_cache_mode: 'full' });
    });

    it('does not create a duplicate for a missing profile', () => {
      const profiles = service.profiles();
      service.duplicateProfile('vfs', 'missing');
      expect(service.profiles()).toBe(profiles);
    });

    it.each(['vfs', 'filter', 'backend', 'runtimeRemote'] as const)(
      'updates stored and form references when a %s profile is renamed',
      async type => {
        const key = `${type}Profile`;
        service.updateProfileConfig(type, 'Old profile', {});
        await service.selectProfile(type, 'Old profile');
        service.updateProfileConfig('mount', 'Default', {
          app: { [key]: 'Old profile', autoStart: true },
          rclone: { fs: 'my-drive:' },
        });
        service.updateProfileConfig('sync', 'Legacy', { [key]: 'Old profile', srcFs: '/src' });
        service.updateProfileConfig('copy', 'Untouched', { app: { [key]: 'Another' } });
        service.remoteConfigForm.get(`mountConfig.${key}`)?.setValue('Old profile');
        service.startEditProfile(type);
        service.setProfileTempName(type, 'Yeni profil + 1');

        service.saveProfile(type);
        service.saveCurrentProfile('mount');

        expect(service.profiles()[type]['Old profile']).toBeUndefined();
        expect(service.profiles()[type]['Yeni profil + 1']).toBeDefined();
        expect(service.profiles().mount['Default']).toMatchObject({
          app: { [key]: 'Yeni profil + 1' },
        });
        expect(service.profiles().sync['Legacy']).toMatchObject({ [key]: 'Yeni profil + 1' });
        expect(service.profiles().copy['Untouched']).toMatchObject({ app: { [key]: 'Another' } });
      }
    );

    it('does not rename over an existing profile, and says why', () => {
      service.updateProfileConfig('vfs', 'Existing', { vfs_cache_mode: 'full' });
      service.startEditProfile('vfs');
      service.setProfileTempName('vfs', 'Existing');
      const profiles = service.profiles();

      service.saveProfile('vfs');

      expect(service.profiles()).toBe(profiles);
      expect(TestBed.inject(NotificationService).showWarning).toHaveBeenCalledOnce();
      expect(service.profileState().vfs.mode).toBe('edit');
    });

    it('does not add a profile over an existing one: the existing profile keeps its settings', () => {
      service.updateProfileConfig('vfs', 'Existing', { vfs_cache_mode: 'full' });
      service.startAddProfile('vfs');
      service.setProfileTempName('vfs', 'Existing');
      const profiles = service.profiles();

      service.saveProfile('vfs');

      expect(service.profiles()).toBe(profiles);
      expect(service.profiles().vfs['Existing']).toEqual({ vfs_cache_mode: 'full' });
      expect(TestBed.inject(NotificationService).showWarning).toHaveBeenCalledWith(
        'modals.remoteConfig.profile.nameExists'
      );
      expect(service.profileState().vfs.mode).toBe('add');
    });

    it('treats the Default profile that is only displayed as an existing name', () => {
      service.startAddProfile('filter');
      service.setProfileTempName('filter', 'Default');

      service.saveProfile('filter');

      expect(service.profiles().filter).toEqual({});
      expect(TestBed.inject(NotificationService).showWarning).toHaveBeenCalledOnce();
    });

    it('adds a profile with a free name without a warning', () => {
      service.startAddProfile('vfs');
      service.setProfileTempName('vfs', 'Photos');

      service.saveProfile('vfs');

      expect(service.profiles().vfs).toEqual({ Photos: {} });
      expect(TestBed.inject(NotificationService).showWarning).not.toHaveBeenCalled();
      expect(service.profileState().vfs.mode).toBe('view');
    });

    it('leaves rename mode without a warning when the name did not change', () => {
      service.updateProfileConfig('vfs', 'Same', { vfs_cache_mode: 'full' });
      service.selectedProfileName.update(names => ({ ...names, vfs: 'Same' }));
      service.startEditProfile('vfs');
      service.setProfileTempName('vfs', 'Same');

      service.saveProfile('vfs');

      expect(service.profileState().vfs.mode).toBe('view');
      expect(TestBed.inject(NotificationService).showWarning).not.toHaveBeenCalled();
    });

    it('preserves unsaved paths, automation settings and other flags when applying a template', async () => {
      service.remoteConfigForm.get('mountConfig')?.patchValue({
        autoStart: true,
        source: { type: 'currentRemote', path: 'photos' },
        dest: { type: 'local', path: '/chosen mount' },
      });
      service.remoteConfigForm.get('mountConfig')?.markAsDirty();
      const options = service.remoteConfigForm.get('mountConfig.options') as FormGroup;
      options.addControl('customFlag', new FormControl('keep'));

      service.applyTemplate({ mount: { read_only: true } }, 'mount');
      await vi.waitFor(() => expect(service.isPopulatingForm()).toBe(false));

      expect(service.remoteConfigForm.get('mountConfig.autoStart')?.value).toBe(true);
      expect(service.remoteConfigForm.get('mountConfig.dest.path')?.value).toBe('/chosen mount');
      expect(service.remoteConfigForm.get('mountConfig.source.path')?.value).toBe('photos');
      expect(options.get('customFlag')?.value).toBe('keep');
      expect(options.get('read_only')?.value).toBe(true);
    });

    it.each(['check', 'delete', 'copyurl', 'archivecreate', 'cryptcheck'] as const)(
      'applies templates to %s operation profiles',
      type => {
        service.applyTemplate({ [type]: { dry_run: true } }, type);
        expect(service.profiles()[type]['Default']).toMatchObject({ rclone: { dry_run: true } });
      }
    );
  });

  describe('CLI import linked profiles', () => {
    const importResult: ImportResult = {
      verb: 'sync',
      sourcePath: 'my-drive:photos',
      destPath: '/backup',
      classified: [
        {
          flag: { key: 'include', raw: '--include=*.txt', value: '*.txt', hasMacro: false },
          status: 'mapped',
          flagType: 'filter',
          fieldName: 'include',
          coercedValue: ['*.txt'],
        },
      ],
    };

    it.each(['new', 'patch', 'override'] as const)(
      'persists the filter connection through population and saving in %s mode',
      async mode => {
        service.initProfiles({ remoteType: 'drive' });
        service.remoteForm.patchValue({ name: 'my-drive', type: 'drive' });
        const name = mode === 'patch' ? 'Default' : 'Imported';

        await service.applyImportResult({
          result: importResult,
          profileName: name,
          mode,
          importSourcePath: true,
          importDestPath: true,
        });
        service.saveCurrentProfile('sync');

        expect(service.remoteConfigForm.get('syncConfig.filterProfile')?.value).toBe(name);
        expect(service.selectedProfileName().filter).toBe(name);
        expect(service.profiles().sync[name]).toMatchObject({
          app: name === 'Default' ? {} : { filterProfile: name },
          rclone: { srcFs: 'my-drive:photos', dstFs: '/backup' },
        });
        expect(
          (service.profiles().sync[name] as { app: { filterProfile?: string } }).app
            .filterProfile ?? 'Default'
        ).toBe(name);
        expect(service.profiles().filter[name]).toEqual({ include: ['*.txt'] });
      }
    );

    it('preserves current automation settings when patching imported flags', async () => {
      service.initProfiles({ remoteType: 'drive' });
      service.remoteConfigForm.get('syncConfig.autoStart')?.setValue(true);
      service.remoteConfigForm.get('syncConfig.autoStart')?.markAsDirty();
      await service.applyImportResult({
        result: importResult,
        profileName: 'Default',
        mode: 'patch',
        importSourcePath: false,
        importDestPath: false,
      });
      expect(service.remoteConfigForm.get('syncConfig.autoStart')?.value).toBe(true);
    });
  });

  describe('isEditingExisting and saveButtonLabel', () => {
    it('should be in create mode when cloning from another remote', () => {
      setDialogData({
        cloneFrom: 'Google Drive',
        remoteType: 'drive',
      });

      expect(service.isEditingExisting()).toBe(false);
      expect(service.saveButtonLabel()).toBe('common.create');
    });

    it('should be in create mode even if name is present alongside cloneFrom', () => {
      setDialogData({
        name: 'Google Drive',
        cloneFrom: 'Google Drive',
        remoteType: 'drive',
      });

      expect(service.isEditingExisting()).toBe(false);
      expect(service.saveButtonLabel()).toBe('common.create');
    });

    it('should be in edit mode when name is provided without cloneFrom', () => {
      setDialogData({
        name: 'Google Drive',
        remoteType: 'drive',
      });

      expect(service.isEditingExisting()).toBe(true);
      expect(service.saveButtonLabel()).toBe('common.save');
    });

    it('should be in create mode when creating a brand new remote', () => {
      setDialogData({
        remoteType: '',
      });

      expect(service.isEditingExisting()).toBe(false);
      expect(service.saveButtonLabel()).toBe('common.create');
    });
  });

  describe('importing an rclone.conf section', () => {
    it('fills the new-remote form with exactly the pasted options, presets left out', async () => {
      vi.mocked(TestBed.inject(RemoteManagementService).getRemoteConfigFields).mockResolvedValue([
        field('provider'),
        field('endpoint'),
        field('secret_access_key'),
        field('chunk_size', '5Mi'),
      ]);
      vi.mocked(TestBed.inject(RemotePresetsService).resolvePresets).mockReturnValue({
        remote: { chunk_size: '32M', upload_concurrency: 8 },
      });
      setDialogData({ remoteType: '' });

      await service.importRemoteConf({
        name: 'my-s3',
        type: 's3',
        options: { provider: 'Minio', endpoint: 's3.example.com', secret_access_key: 'SECRET' },
      });

      expect(service.remoteForm.getRawValue()).toMatchObject({
        name: 'my-s3',
        type: 's3',
        provider: 'Minio',
        endpoint: 's3.example.com',
        secret_access_key: 'SECRET',
        chunk_size: '5Mi',
      });
      expect(service.cleanFormData(service.remoteForm.getRawValue())).toEqual({
        name: 'my-s3',
        type: 's3',
        provider: 'Minio',
        endpoint: 's3.example.com',
        secret_access_key: 'SECRET',
      });
      expect(service.remoteForm.get('name')?.dirty).toBe(true);
    });

    it('keeps options rclone did not list as fields of the type', async () => {
      vi.mocked(TestBed.inject(RemoteManagementService).getRemoteConfigFields).mockResolvedValue([
        field('host'),
      ]);
      setDialogData({ remoteType: '' });

      await service.importRemoteConf({
        name: 'box',
        type: 'sftp',
        options: { host: 'h', custom_flag: 'x' },
      });

      expect(service.cleanFormData(service.remoteForm.getRawValue())).toEqual({
        name: 'box',
        type: 'sftp',
        host: 'h',
        custom_flag: 'x',
      });
    });
  });

  describe('cloning a remote', () => {
    it('renames the copy when the name the facade proposed is already taken', async () => {
      const facade = TestBed.inject(RemoteFacadeService);
      vi.mocked(facade.cloneRemote).mockResolvedValue({
        name: 'Google Drive-clone',
        config: { name: 'Google Drive-clone', type: 'drive' },
      } as RemoteSettings);
      vi.mocked(TestBed.inject(RemoteManagementService).getRemotes).mockResolvedValue([
        'Google Drive',
        'Google Drive-clone',
      ]);

      await service.init({ cloneFrom: 'Google Drive', remoteType: 'drive' });

      expect(service.remoteForm.get('name')?.value).toBe('Google Drive-clone-1');
    });
  });

  describe('applyTemplate', () => {
    it('should patch options into rclone sub-object for operation profiles and flat for vfs', () => {
      service.initProfiles({ remoteType: 'drive' });

      service.applyTemplate({
        vfs: { vfs_cache_mode: 'full' },
        sync: { bwlimit: '10M', transfers: 4 },
        mount: { attr_timeout: '5s' },
      });

      const profiles = service.profiles();

      const vfsProfile = profiles['vfs']?.['Default'] as Record<string, unknown> | undefined;
      expect(vfsProfile?.['vfs_cache_mode']).toBe('full');

      const syncProfile = profiles['sync']?.['Default'] as
        { rclone?: Record<string, unknown> } | undefined;
      expect(syncProfile?.rclone?.['bwlimit']).toBe('10M');
      expect(syncProfile?.rclone?.['transfers']).toBe(4);

      const mountProfile = profiles['mount']?.['Default'] as
        { rclone?: Record<string, unknown> } | undefined;
      expect(mountProfile?.rclone?.['attr_timeout']).toBe('5s');
    });

    it('should only patch allowed categories when target context is scoped (e.g. sync should not touch vfs or mount)', () => {
      service.initProfiles({ remoteType: 'drive' });

      service.applyTemplate(
        {
          vfs: { vfs_cache_mode: 'full' },
          mount: { attr_timeout: '5s' },
          sync: { bwlimit: '10M', transfers: 4 },
        },
        'sync'
      );

      const profiles = service.profiles();

      // sync was allowed, so it should be patched
      const syncProfile = profiles['sync']?.['Default'] as
        { rclone?: Record<string, unknown> } | undefined;
      expect(syncProfile?.rclone?.['bwlimit']).toBe('10M');
      expect(syncProfile?.rclone?.['transfers']).toBe(4);

      // vfs and mount are NOT allowed for sync context, so they must NOT be modified
      const vfsProfile = profiles['vfs']?.['Default'] as Record<string, unknown> | undefined;
      expect(vfsProfile?.['vfs_cache_mode']).toBeUndefined();

      const mountProfile = profiles['mount']?.['Default'] as
        { rclone?: Record<string, unknown> } | undefined;
      expect(mountProfile?.rclone?.['attr_timeout']).toBeUndefined();
    });
  });

  describe('a template remote section is the runtime remote', () => {
    beforeEach(() => {
      service.initProfiles({ remoteType: 'drive' });
      service.remoteForm.patchValue({ name: 'gdrive' });
    });

    it('patches the runtime remote profile of the remote, keeping what it has', () => {
      service.updateProfileConfig('runtimeRemote', 'Default', {
        gdrive: { chunk_size: '8M' },
        other: { region: 'eu' },
      });
      service.applyTemplate({ remote: { upload_cutoff: '1G' } }, 'runtimeRemote');
      expect(service.profiles().runtimeRemote['Default']).toEqual({
        gdrive: { chunk_size: '8M', upload_cutoff: '1G' },
        other: { region: 'eu' },
      });
      expect(service.getProfileTemplateValues('runtimeRemote')).toEqual({
        chunk_size: '8M',
        upload_cutoff: '1G',
      });
    });

    it('is applied from the steps of the operations that link a runtime remote', () => {
      service.applyTemplate({ remote: { chunk_size: '64M' } }, 'mount');
      expect(service.profiles().runtimeRemote['Default']).toEqual({
        gdrive: { chunk_size: '64M' },
      });
    });

    it('is not applied to the remote itself', () => {
      service.applyTemplate({ remote: { chunk_size: '64M' } }, 'remote');
      expect(service.profiles().runtimeRemote['Default']).toBeUndefined();
      expect(service.remoteForm.get('chunk_size')).toBeNull();
    });
  });

  describe('init error handling on clone failure', () => {
    it('should throw and leave the notification to the modal that opened the state', async () => {
      const notificationService = TestBed.inject(NotificationService);

      await expect(
        service.init({
          cloneFrom: 'NonExistentRemote',
          remoteType: 'drive',
        })
      ).rejects.toThrow('Failed to clone remote: NonExistentRemote');

      expect(notificationService.showError).not.toHaveBeenCalled();
    });
  });
  it('blocks save and navigation until initialization finishes', () => {
    setDialogData({ name: 'drive', remoteType: 'drive', editTarget: 'vfs' });
    service.editTarget.set('vfs');
    expect(service.isSaveDisabled()).toBe(true);
    expect(service.isStepClickable(2)).toBe(false);
    service.isInitializing.set(false);
    expect(service.isSaveDisabled()).toBe(false);
    service.initializationFailed.set(true);
    expect(service.isSaveDisabled()).toBe(true);
  });

  it('does not request operation flags when editing provider credentials', async () => {
    TestBed.inject(RemoteFacadeService).getRemote = vi
      .fn()
      .mockReturnValue({ config: { name: 'drive', type: 'drive' } });
    await service.init({ name: 'drive', remoteType: 'drive', editTarget: 'remote' });
    expect(TestBed.inject(FlagConfigService).loadConfigFields).not.toHaveBeenCalled();
  });

  it('reads the configs from rclone again before an edit or a clone, not before a new remote', async () => {
    const refresh = vi.mocked(TestBed.inject(RemoteManagementService).refreshConfigs);
    TestBed.inject(RemoteFacadeService).getRemote = vi
      .fn()
      .mockReturnValue({ config: { name: 'drive', type: 'drive' } });

    await service.init(undefined);
    expect(refresh).not.toHaveBeenCalled();

    await service.init({ name: 'drive', remoteType: 'drive', editTarget: 'remote' });
    expect(refresh).toHaveBeenCalledTimes(1);

    vi.mocked(TestBed.inject(RemoteFacadeService).cloneRemote).mockResolvedValue({
      name: 'drive-clone',
      config: { name: 'drive-clone', type: 'drive' },
    } as RemoteSettings);
    await service.init({ cloneFrom: 'drive', remoteType: 'drive' });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('passes provider overviews to the shared remote configuration step', async () => {
    const overview = { Tier: 'Tier 2', Features: ['Copy'], Hashes: ['md5'] };
    vi.mocked(TestBed.inject(RemoteManagementService).getRemoteTypes).mockResolvedValue([
      { name: 'drive', description: 'Google Drive', overview },
    ]);
    await service.init(undefined);
    expect(service.remoteTypes()).toEqual([{ value: 'drive', label: 'Google Drive', overview }]);
  });

  it('retains common serve options when subtype metadata is reconciled', () => {
    const options = service.remoteConfigForm.get('serveConfig.options') as FormGroup;
    const user = new FormControl("a'b,c", Validators.required);
    options.addControl('user', user);
    options.addControl('oldFlag', new FormControl('old'));
    service.dynamicServeFields.set([field('type', 'http'), field('user')]);
    service.rebuildServeOptionsGroup();
    expect(options.get('user')).toBe(user);
    expect(user.value).toBe("a'b,c");
    expect(user.hasValidator(Validators.required)).toBe(true);
    expect(options.get('oldFlag')).toBeNull();
  });
  it('keeps profile ownership consistent when selections overlap', async () => {
    service.initProfiles({ remoteType: 'drive' });
    service.remoteForm.patchValue({ name: 'drive', type: 'drive' });
    service.updateProfileConfig('vfs', 'A', { cache: 'a' });
    service.updateProfileConfig('vfs', 'B', { cache: 'b' });
    service.updateProfileConfig('vfs', 'C', { cache: 'c' });
    await service.selectProfile('vfs', 'A');
    const selectingB = service.selectProfile('vfs', 'B');
    const selectingC = service.selectProfile('vfs', 'C');
    await Promise.all([selectingB, selectingC]);
    expect(service.profiles().vfs['B']).toEqual({ cache: 'b' });
    expect(service.selectedProfileName().vfs).toBe('C');
    expect(service.remoteConfigForm.get('vfsConfig.options.cache')?.value).toBe('c');
  });

  it('loads the provider selection screen without unrelated operation flags', async () => {
    await service.init(undefined);
    expect(TestBed.inject(FlagConfigService).loadConfigFields).not.toHaveBeenCalled();
    expect(TestBed.inject(RemoteManagementService).getRemoteConfigFields).not.toHaveBeenCalled();
    service.currentStep.set(service.stepConfigs().findIndex(step => step.type === 'sync') + 1);
    await service.loadActiveProfile();
    expect(TestBed.inject(FlagConfigService).loadConfigFields).toHaveBeenCalledExactlyOnceWith([
      'sync',
    ]);
    expect(service.activeFieldsReady()).toBe(true);
  });

  it('starts a new remote with the type it was opened for', async () => {
    vi.mocked(TestBed.inject(RemoteManagementService).getRemotes).mockResolvedValue(['crypt']);
    await service.init({ remoteType: 'crypt' });
    expect(service.remoteTypeSignal()).toBe('crypt');
    expect(service.remoteForm.get('name')?.value).toBe('crypt-1');
    expect(
      TestBed.inject(RemoteManagementService).getRemoteConfigFields
    ).toHaveBeenCalledExactlyOnceWith('crypt');
  });

  it('retries every failed metadata resource before clearing the failure state', async () => {
    service.initProfiles({ remoteType: 'drive' });
    service.editTarget.set('vfs');
    service.remoteForm.patchValue({ type: 'drive' });
    const remoteFields = vi.mocked(TestBed.inject(RemoteManagementService).getRemoteConfigFields);
    const flags = vi.mocked(TestBed.inject(FlagConfigService).loadConfigFields);
    remoteFields.mockRejectedValueOnce(new Error('provider unavailable'));
    flags.mockRejectedValueOnce(new Error('flags unavailable'));
    await service.onRemoteTypeChange();
    await service.selectProfile('vfs', 'Default');
    expect(service.loadFailed()).toBe(true);
    await service.retryActiveFields();
    expect(remoteFields).toHaveBeenCalledTimes(2);
    expect(flags).toHaveBeenCalledTimes(2);
    expect(service.loadFailed()).toBe(false);
  });

  it('does not populate hidden linked forms when selecting an operation profile', async () => {
    service.initProfiles({ remoteType: 'drive' });
    service.remoteForm.patchValue({ type: 'drive' });
    service.updateProfileConfig('sync', 'Backup', { app: { filterProfile: 'Photos' } });
    service.updateProfileConfig('filter', 'Photos', { include: ['*.jpg'] });
    await service.selectProfile('sync', 'Backup');
    expect(service.selectedProfileName().filter).toBe('Photos');
    expect(TestBed.inject(FlagConfigService).loadConfigFields).toHaveBeenCalledExactlyOnceWith([
      'sync',
    ]);
    expect(TestBed.inject(RemoteManagementService).getRemoteConfigFields).not.toHaveBeenCalled();
  });

  it('includes stored linked profiles in template snapshots before their forms are opened', async () => {
    service.initProfiles({ remoteType: 'drive' });
    service.updateProfileConfig('mount', 'Default', { app: { filterProfile: 'Photos' } });
    service.updateProfileConfig('filter', 'Photos', { include: ['*.jpg'], custom: "a'b,c" });
    await service.selectProfile('mount', 'Default');
    const snapshot = service.getProfileTemplateValues('filter');
    expect(snapshot).toEqual({ include: ['*.jpg'], custom: "a'b,c" });
    expect(service.remoteConfigForm.get('filterConfig.options.include')).toBeNull();
    (snapshot['include'] as string[]).push('*.png');
    expect(service.profiles().filter['Photos']).toEqual({ include: ['*.jpg'], custom: "a'b,c" });
  });

  it('snapshots unsaved edits from the owning form instead of its stored profile', async () => {
    service.initProfiles({ remoteType: 'drive' });
    service.updateProfileConfig('filter', 'Photos', { include: ['*.jpg'] });
    await service.selectProfile('filter', 'Photos');
    service.remoteConfigForm.get('filterConfig.options.include')?.setValue(['*.png']);
    expect(service.getProfileTemplateValues('filter')).toEqual({ include: ['*.png'] });
    expect(service.profiles().filter['Photos']).toEqual({ include: ['*.jpg'] });
  });

  it('loads a saved serve subtype directly without first requesting HTTP flags', async () => {
    service.initProfiles({ remoteType: 'drive' });
    service.updateProfileConfig('serve', 'WebDAV', { rclone: { type: 'webdav', user: 'alice' } });
    await service.selectProfile('serve', 'WebDAV');
    expect(TestBed.inject(FlagConfigService).loadConfigFields).not.toHaveBeenCalled();
    expect(TestBed.inject(FlagConfigService).loadServeFlagFields).toHaveBeenCalledExactlyOnceWith(
      'webdav'
    );
    expect(service.remoteConfigForm.get('serveConfig.options.user')?.value).toBe('alice');
  });
  it('keeps the advanced section navigable when a full provider flag matches', () => {
    service.remoteForm.get('type')?.setValue('drive');
    service.dynamicRemoteFields.set([
      {
        Name: 'shared_with_me',
        FieldName: '',
        Help: '',
        Type: 'bool',
        DefaultStr: 'false',
        Advanced: true,
      },
    ]);
    expect(service.remoteEditVisibleSections().has('section-advanced')).toBe(false);
    service.searchQuery.set('--drive-shared-with-me');
    expect(service.hasAdvancedFields()).toBe(true);
    expect(service.remoteEditVisibleSections().has('section-advanced')).toBe(true);
    service.searchQuery.set('');
    expect(service.remoteEditVisibleSections().has('section-advanced')).toBe(false);
  });

  it('does not show an advanced section for a different provider search match', () => {
    service.remoteForm.get('type')?.setValue('s3');
    service.dynamicRemoteFields.set([
      {
        ...field('provider'),
        Examples: [
          { Value: 'aws', Help: '' },
          { Value: 'other', Help: '' },
        ],
      },
      { ...field('aws_only'), Provider: 'aws', Advanced: true },
      { ...field('other_only'), Provider: 'other', Advanced: true },
    ]);
    service.remoteForm.addControl('provider', new FormControl('aws'));
    service.searchQuery.set('--s3-other-only');
    expect(service.hasAdvancedFields()).toBe(false);
    expect(service.remoteEditVisibleSections().has('section-advanced')).toBe(false);
    service.remoteForm.get('provider')?.setValue('other');
    expect(service.hasAdvancedFields()).toBe(true);
    expect(service.remoteEditVisibleSections().has('section-advanced')).toBe(true);
  });

  it('preserves saved credentials when their initial metadata request needs a retry', async () => {
    vi.mocked(TestBed.inject(RemoteFacadeService).getRemote).mockReturnValue({
      name: 'drive',
      type: 'drive',
      config: { name: 'drive', type: 'drive', token: "saved a'b,c" },
      status: createDefaultRemoteStatus(),
      features: createDefaultRemoteFeatures(),
      primaryActions: [],
      syncActions: [],
    });
    vi.mocked(TestBed.inject(RemoteManagementService).getRemoteConfigFields)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue([field('token')]);
    await service.init({ name: 'drive', remoteType: 'drive', editTarget: 'remote' });
    expect(service.loadFailed()).toBe(true);
    await service.retryActiveFields();
    expect(service.loadFailed()).toBe(false);
    expect(service.remoteForm.get('token')?.value).toBe("saved a'b,c");
  });
});
