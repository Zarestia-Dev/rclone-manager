import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION_METADATA, Remote } from '@app/types';
import { AlertService } from 'src/app/services/alerts/alert.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { FlagConfigService } from 'src/app/services/remote/flag-config.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { RemotePresetsService } from 'src/app/services/remote/remote-presets';
import { UserTemplateService } from 'src/app/services/remote/user-template.service';
import { scoreSearch } from 'src/app/services/remote/utils/remote-config.utils';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NavigationDispatcherService } from 'src/app/services/ui/navigation-dispatcher.service';
import { TiaDialogSearchService } from './tia-dialog-search.service';
import type { TiaResult } from './tia-results.service';

describe('TiaDialogSearchService', () => {
  let service: TiaDialogSearchService;
  const remotes = signal<{ name: string; type: string; config: object }[]>([]);
  const remoteHere = signal<string | null>(null);
  const rules = signal<object[]>([]);
  const backends = signal<object[]>([]);
  const userTemplates = signal<object[]>([]);
  const presetTemplates = signal<object[]>([]);
  const getGroupedOptions = vi.fn();
  const getRemoteTypes = vi.fn();
  const getRemoteConfigFields = vi.fn();
  const getRemoteSettings = vi.fn();
  const loadAllFlagFields = vi.fn();
  const openTemplate = vi.fn();
  const openBuilder = vi.fn();
  const modal = {
    openRemoteConfig: vi.fn(),
    openAlerts: vi.fn(),
    openBackend: vi.fn(),
    openTemplateManager: vi.fn(),
    openRcloneFlags: vi.fn(),
  };

  /** What answers the query under a title, the best first. */
  const found = (query: string, title: string): TiaResult[] =>
    (service.groups(query).find(group => group.title === title)?.candidates ?? [])
      .map(({ target, build }) => ({ score: scoreSearch(query, target), build }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ build }) => build());
  const create = async (): Promise<void> => {
    service = TestBed.inject(TiaDialogSearchService);
    await new Promise(resolve => setTimeout(resolve));
  };

  beforeEach(() => {
    vi.resetAllMocks();
    remotes.set([
      { name: 'gdrive', type: 'drive', config: {} },
      { name: 'nas', type: 'sftp', config: { source: 'environment' } },
    ]);
    remoteHere.set(null);
    rules.set([{ id: 'r1', name: 'Failed jobs' }]);
    backends.set([
      { name: 'Local', isInProcess: true },
      { name: 'Server', host: '10.0.0.2', port: 5572 },
    ]);
    userTemplates.set([{ id: 't1', name: 'Fast S3', description: 'For many files' }]);
    presetTemplates.set([
      { id: 'p1', icon: 'workflow', nameKey: 'recipe.name', descriptionKey: 'recipe.text' },
    ]);
    getRemoteConfigFields.mockResolvedValue([
      { Name: 'chunk_size', FieldName: '', Help: 'Upload chunk size.' },
      { Name: 'token', FieldName: '', Help: 'A secret.', Hide: 3 },
    ]);
    getRemoteSettings.mockReturnValue({ copyConfigs: { Nightly: {}, Photos: {} } });
    loadAllFlagFields.mockResolvedValue({
      copy: [{ Name: 'transfers', FieldName: 'Transfers', Help: 'How many at once.' }],
    });
    getRemoteTypes.mockResolvedValue([{ name: 'drive', description: 'Google Drive' }]);
    getGroupedOptions.mockResolvedValue({
      sync: {
        General: [{ Name: 'backup_dir', FieldName: 'BackupDir', Help: 'Make a copy.\nIn DIR.' }],
      },
    });
    TestBed.configureTestingModule({
      providers: [
        TiaDialogSearchService,
        { provide: TranslateService, useValue: { instant: (key: string): string => key } },
        { provide: RemoteFacadeService, useValue: { orderedRemotes: remotes, getRemoteSettings } },
        { provide: AppNavigationService, useValue: { remoteHere } },
        { provide: NavigationDispatcherService, useValue: { openBuilder } },
        { provide: RemoteManagementService, useValue: { getRemoteTypes, getRemoteConfigFields } },
        { provide: AlertService, useValue: { rules, actions: signal([]) } },
        { provide: BackendService, useValue: { backends } },
        { provide: UserTemplateService, useValue: { userTemplates } },
        {
          provide: RemotePresetsService,
          useValue: { getBuiltInTemplates: (): object[] => [{ key: 'recommended' }] },
        },
        {
          provide: WorkflowStorageService,
          useValue: {
            presetTemplates,
            openTemplate,
            loadPresetTemplates: (): Promise<unknown> => Promise.resolve([]),
          },
        },
        { provide: FlagConfigService, useValue: { getGroupedOptions, loadAllFlagFields } },
        { provide: IconService, useValue: { getIconName: (type: string): string => type } },
        { provide: ModalService, useValue: modal },
      ],
    });
  });

  describe('the settings of a remote', () => {
    const TITLE = 'modals.tia.remoteSettings';

    it('opens a page of them, the remote on the screen first', async () => {
      await create();
      const label = OPERATION_METADATA['vfs'].label;
      expect(found(label, TITLE).map(({ detail }) => detail)).toEqual(['gdrive', 'nas']);
      remoteHere.set('nas');
      const [page] = found(label, TITLE);
      expect(page.detail).toBe('nas');
      page.open();
      expect(modal.openRemoteConfig).toHaveBeenCalledExactlyOnceWith({
        remoteName: 'nas',
        remoteType: 'sftp',
        editTarget: 'vfs',
      });
      expect(found(`gdrive ${label}`, TITLE).map(({ id }) => id)).toEqual(['page:gdrive:vfs']);
    });

    it('lists no pages for the name of the remote alone', async () => {
      await create();
      expect(found('gdrive', TITLE)).toEqual([]);
    });

    it('has no connection to edit for a remote from the environment', async () => {
      await create();
      const [gdrive, nas] = remotes() as unknown as Remote[];
      expect(service.connectionPage(gdrive)?.id).toBe('page:gdrive:remote');
      expect(service.connectionPage(nas)).toBeNull();
    });
  });

  it('reads the options of a connection again only for other types of remotes', async () => {
    await create();
    TestBed.tick();
    expect(getRemoteConfigFields).toHaveBeenCalledTimes(2);

    remotes.update(all => all.map(remote => ({ ...remote })));
    TestBed.tick();
    expect(getRemoteConfigFields).toHaveBeenCalledTimes(2);

    remotes.update(all => [...all, { name: 'box', type: 'box', config: {} }]);
    TestBed.tick();
    expect(getRemoteConfigFields).toHaveBeenCalledWith('box');
  });

  it('finds an option in the connection and in every profile, and opens the editor on it', async () => {
    await create();
    TestBed.tick();
    await new Promise(resolve => setTimeout(resolve));
    const [gdrive, nas] = remotes() as unknown as Remote[];
    const [own, ...hidden] = service.connectionOptionsOf(gdrive);
    expect(hidden).toEqual([]);
    expect(own.called).toBe('modals.tia.called.bandwidth_limit');
    expect(service.connectionOptionsOf(nas)).toEqual([]);

    const profiles = service.profileOptionsOf(gdrive).map(({ build }) => build());
    expect(profiles.map(({ detail }) => detail?.split(' › ')[1])).toEqual(['Nightly', 'Photos']);
    profiles[1].open();
    expect(modal.openRemoteConfig).toHaveBeenCalledExactlyOnceWith({
      remoteName: 'gdrive',
      remoteType: 'drive',
      editTarget: 'copy',
      targetProfile: 'Photos',
      search: 'transfers',
    });
  });

  it('opens the dialog that holds what was found', async () => {
    await create();
    found('failed', 'alerts.title')[0].open();
    expect(modal.openAlerts).toHaveBeenCalledExactlyOnceWith({ tab: 'rules' });
    const [server] = found('10.0.0.2', 'modals.backend.title');
    expect(server).toMatchObject({ title: 'Server', detail: '10.0.0.2:5572' });
    server.open();
    expect(modal.openBackend).toHaveBeenCalledOnce();
    found('fast', 'templates.title')[0].open();
    expect(modal.openTemplateManager).toHaveBeenCalledExactlyOnceWith({
      mode: 'manage',
      search: 'Fast S3',
    });
    expect(found('templates.builtIn.recommended', 'templates.title')).toHaveLength(1);
  });

  it('opens a recipe in the builder', async () => {
    await create();
    await found('recipe', 'flow.workflow.toolbar.presets')[0].open();
    expect(openBuilder).toHaveBeenCalledBefore(openTemplate);
    expect(openTemplate).toHaveBeenCalledExactlyOnceWith(presetTemplates()[0]);
  });

  it('adds a remote of the kind that was found', async () => {
    await create();
    found('google', 'modals.remoteConfig.title.add')[0].open();
    expect(modal.openRemoteConfig).toHaveBeenCalledExactlyOnceWith({ remoteType: 'drive' });
  });

  it('finds an option of rclone by its flag or by its words, and opens the flags there', async () => {
    await create();
    const best = (query: string): number =>
      Math.max(
        ...service
          .groups(query)
          .filter(({ title }) => title === 'modals.tia.globalFlags')
          .flatMap(({ candidates }) => candidates.map(({ target }) => scoreSearch(query, target)))
      );
    expect(best('--backup-dir')).toBe(100);
    // Without the dashes it is a word like any other, and a wish comes first.
    expect(best('backup')).toBe(45);
    const [flag] = found('--backup-dir', 'modals.tia.globalFlags');
    expect(flag.detail).toBe('--backup-dir · Make a copy.');
    flag.open();
    expect(modal.openRcloneFlags).toHaveBeenCalledExactlyOnceWith('--backup-dir');
  });

  it('still finds the rest while the engine cannot be asked', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    getGroupedOptions.mockRejectedValue(new Error('off'));
    getRemoteTypes.mockRejectedValue(new Error('off'));
    await create();
    expect(found('--backup-dir', 'modals.tia.globalFlags')).toEqual([]);
    expect(service.providers()).toEqual([]);
    expect(found('fast', 'templates.title')).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
