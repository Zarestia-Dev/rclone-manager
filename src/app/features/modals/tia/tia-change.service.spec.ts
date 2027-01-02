import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { AppConfig, Automation } from '@app/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../resources/i18n/en-US/main.json';
import tr from '../../../../../resources/i18n/tr-TR/main.json';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { WizardService } from 'src/app/services/flow/wizard.service';
import { AutomationService } from 'src/app/services/operations/automation.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { describeSetup, ExistingSetup } from 'src/app/shared/utils/wizard.util';
import { TiaChangeService } from './tia-change.service';
import { TiaDialogSearchService } from './tia-dialog-search.service';
import { TiaPlanService } from './tia-plan.service';

const backup = (folder: string, remote: string): ExistingSetup => {
  const setup = describeSetup(
    {
      kind: 'quick_run',
      id: folder,
      name: folder,
      remoteName: remote,
      operationType: 'copy',
      config: { rclone: { srcFs: `/home/ann/${folder}`, dstFs: `${remote}:${folder}` } },
    },
    ['gdrive', 'nas']
  );
  if (!setup) throw new Error('not a setup');
  return setup;
};

describe('TiaChangeService', () => {
  let service: TiaChangeService;
  let plans: TiaPlanService;
  let texts: unknown = en;
  let lang = 'en-US';
  const changeApp = vi.fn();
  const saveSetting = vi.fn();
  const showError = vi.fn();
  const loadSetups = vi.fn();
  const options = signal<Record<string, { value: unknown }>>({});
  const automations = signal<Partial<Automation>[]>([]);
  const remotes = signal([
    { name: 'gdrive', type: 'drive' },
    { name: 'nas', type: 'sftp' },
  ]);

  const instant = (key: string): unknown =>
    key
      .split('.')
      .reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], texts) ??
    key;

  const write = async (text: string, setups: ExistingSetup[]): Promise<void> => {
    loadSetups.mockResolvedValue(setups);
    service = TestBed.inject(TiaChangeService);
    plans = TestBed.inject(TiaPlanService);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    plans.query.set(text);
  };
  /** What the change makes of the settings the job has. */
  const appAfter = (app: AppConfig, call = 0): AppConfig => changeApp.mock.calls[call][1](app);

  beforeEach(() => {
    vi.resetAllMocks();
    texts = en;
    lang = 'en-US';
    options.set({ 'core.bandwidth_limit': { value: '' } });
    automations.set([
      { id: 'Documents', cronExpression: '0 18 * * 1-5', args: {} as Automation['args'] },
    ]);
    TestBed.configureTestingModule({
      providers: [
        TiaPlanService,
        TiaChangeService,
        { provide: TranslateService, useValue: { instant, currentLang: (): string => lang } },
        {
          provide: RemoteFacadeService,
          useValue: { orderedRemotes: remotes, orderedVisibleRemotes: remotes },
        },
        {
          provide: WizardService,
          useValue: {
            changeApp,
            loadSetups,
            home: async (): Promise<string> => '/home/ann',
            localFolders: async (): Promise<string[]> => ['Documents', 'Pictures'],
            isRemoteHost: (): boolean => false,
            isLocalFolderMissing: async (): Promise<boolean> => false,
          },
        },
        { provide: AutomationService, useValue: { automations } },
        { provide: AppSettingsService, useValue: { options, saveSetting } },
        { provide: NotificationService, useValue: { showError } },
        {
          provide: AppNavigationService,
          useValue: { remoteHere: signal(null), folderHere: signal(null) },
        },
        { provide: TiaDialogSearchService, useValue: { providers: signal([]) } },
        { provide: ModalService, useValue: {} },
        { provide: IconService, useValue: { getIconName: (type: string): string => type } },
        { provide: TiaTipsService, useValue: { markSeen: vi.fn() } },
      ],
    });
  });

  it('gives a job another hour, keeps its days, and takes it back', async () => {
    const earlier = { cronEnabled: true, cronExpression: '0 18 * * 1-5', watchEnabled: true };
    changeApp.mockResolvedValue(earlier);
    await write('change backup time to 10pm', [backup('Documents', 'gdrive')]);
    const change = service.change();
    expect(change).toMatchObject({ name: 'Documents', choices: [] });
    expect(change?.before).toContain('06:00 PM');
    expect(change?.after).toContain('10:00 PM');
    expect(changeApp).not.toHaveBeenCalled();

    await service.save();
    expect(appAfter(earlier)).toEqual({ ...earlier, cronExpression: '0 22 * * 1-5' });
    // The stores have the new time now; the card still tells what it was.
    automations.set([
      { id: 'Documents', cronExpression: '0 22 * * 1-5', args: {} as Automation['args'] },
    ]);
    expect(service.change()?.before).toContain('06:00 PM');

    await service.undo();
    expect(appAfter({ ...earlier, cronExpression: '0 22 * * 1-5' }, 1)).toEqual(earlier);
    expect(service.state().step).toBe('open');
  });

  it('finds the job also when its folder was saved with a slash at the end', async () => {
    await write('change the time of my Documents backup to 10pm', [
      backup('Documents/', 'gdrive'),
      backup('Pictures', 'gdrive'),
    ]);
    expect(service.change()).toMatchObject({ name: 'Documents/', choices: [] });
  });

  it('reads it in Turkish', async () => {
    [texts, lang] = [tr, 'tr-TR'];
    changeApp.mockResolvedValue({});
    await write('yedekleme saatini 22 yap', [backup('Documents', 'gdrive')]);
    await service.save();
    expect(appAfter({}).cronExpression).toBe('0 22 * * 1-5');
  });

  it('asks which job is meant, unless the sentence names it', async () => {
    const setups = [backup('Documents', 'gdrive'), backup('Pictures', 'nas')];
    await write('change backup time to 10pm', setups);
    expect(service.change()?.save).toBeUndefined();
    service.change()?.choices[1].choose();
    expect(service.change()).toMatchObject({ name: 'Pictures' });
    expect(service.change()?.save).toBeDefined();

    plans.query.set('change the backup of my documents to 10pm');
    expect(service.change()).toMatchObject({ name: 'Documents', choices: [] });
  });

  it('says what it leaves out', async () => {
    await write('change backup time to 10pm only on wifi', [backup('Documents', 'gdrive')]);
    expect(service.change()?.note).toContain('on wifi');
  });

  it('is no change when it asks for a new job, or there is none to change', async () => {
    await write('back up my documents to nas at 10pm', [backup('Documents', 'gdrive')]);
    expect(service.change()).toBeNull();
    plans.query.set('change the backup of my pictures to 10pm');
    expect(service.change()).toBeNull();
  });

  it('sets the speed limit, and puts the earlier one back', async () => {
    options.set({ 'core.bandwidth_limit': { value: '10M' } });
    await write('limit the gdrive backup speed to 5 MB', []);
    expect(service.change()).toMatchObject({ before: '10 MiB/s', after: '5 MiB/s' });
    await service.save();
    expect(saveSetting).toHaveBeenLastCalledWith('core', 'bandwidth_limit', '5M');
    await service.undo();
    expect(saveSetting).toHaveBeenLastCalledWith('core', 'bandwidth_limit', '10M');
  });

  it('leaves the speed to the plan of a new job, which says that it is not in it', async () => {
    await write('back up my documents to gdrive, limit speed to 5M', []);
    expect(service.change()).toBeNull();
    expect(plans.plan()?.rows.find(({ id }) => id === 'gap:speed')?.said).toBe('5M');
  });

  it('stays open when it could not be saved', async () => {
    changeApp.mockRejectedValue(new Error('off'));
    await write('change backup time to 10pm', [backup('Documents', 'gdrive')]);
    await service.save();
    expect(showError).toHaveBeenCalledOnce();
    expect(service.state().step).toBe('open');
  });
});
