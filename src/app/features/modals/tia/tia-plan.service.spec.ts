import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { Automation } from '@app/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../resources/i18n/en-US/main.json';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { WizardService } from 'src/app/services/flow/wizard.service';
import { AutomationService } from 'src/app/services/operations/automation.service';
import { AppNavigationService } from 'src/app/services/ui/app-navigation.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { ShownFolder } from 'src/app/services/ui/nautilus.service';
import { TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { describeSetup, ExistingSetup, MANUAL_SCHEDULE } from 'src/app/shared/utils/wizard.util';
import { TiaDialogSearchService } from './tia-dialog-search.service';
import { PlanRow, TiaPlanService } from './tia-plan.service';

const GDRIVE = { name: 'gdrive', type: 'drive' };
const NAS = { name: 'nas', type: 'sftp' };

/** The English texts of the app, with the parameters put in; plurals by the one or other form. */
const instant = (key: string, params: Record<string, unknown> = {}): unknown => {
  let text = key
    .split('.')
    .reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], en);
  if (typeof text === 'object' && text && 'other' in text) {
    const forms = text as Record<string, string>;
    text = params['count'] === 1 ? forms['one'] : forms['other'];
  }
  return typeof text === 'string'
    ? text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name]))
    : (text ?? key);
};

const backup = (name: string, folder: string): ExistingSetup => {
  const setup = describeSetup(
    {
      kind: 'quick_run',
      id: name,
      name,
      remoteName: 'gdrive',
      operationType: 'copy',
      config: { rclone: { srcFs: `/home/ann/${folder}`, dstFs: `gdrive:${folder}` } },
    },
    ['gdrive']
  );
  if (!setup) throw new Error('not a setup');
  return setup;
};

describe('TiaPlanService', () => {
  let service: TiaPlanService;
  const remotes = signal([GDRIVE, NAS]);
  const remoteHere = signal<string | null>(null);
  const folderHere = signal<ShownFolder | null>(null);
  const automations = signal<Partial<Automation>[]>([]);
  const openRemoteConfig = vi.fn();
  const markSeen = vi.fn();
  const wizard = {
    home: vi.fn(),
    localFolders: vi.fn(),
    loadSetups: vi.fn(),
    pickFolder: vi.fn(),
    isRemoteHost: vi.fn(),
    isLocalFolderMissing: vi.fn(),
    mountPluginMissing: vi.fn(),
  };

  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const create = async (query = ''): Promise<void> => {
    service = TestBed.inject(TiaPlanService);
    await settle();
    service.query.set(query);
  };
  const row = (id: string): PlanRow => {
    const found = service.plan()?.rows.find(one => one.id === id);
    if (!found) throw new Error(`no row ${id}`);
    return found;
  };
  const choose = (id: string, label: string): void => {
    const choice = row(id).choices.find(one => one.label === label);
    if (!choice) throw new Error(`no choice ${label}`);
    choice.choose();
  };
  const opened = (): Record<string, unknown> => {
    service.plan()?.open();
    return { ...service.setup() };
  };

  beforeEach(() => {
    vi.resetAllMocks();
    remotes.set([GDRIVE, NAS]);
    remoteHere.set(null);
    folderHere.set(null);
    automations.set([]);
    wizard.home.mockResolvedValue('/home/ann');
    wizard.localFolders.mockResolvedValue(['Documents', 'Pictures']);
    wizard.loadSetups.mockResolvedValue([]);
    wizard.isRemoteHost.mockReturnValue(false);
    TestBed.configureTestingModule({
      providers: [
        TiaPlanService,
        { provide: TranslateService, useValue: { instant, currentLang: (): string => 'en-US' } },
        {
          provide: RemoteFacadeService,
          useValue: { orderedRemotes: remotes, orderedVisibleRemotes: remotes },
        },
        { provide: WizardService, useValue: wizard },
        { provide: AutomationService, useValue: { automations } },
        { provide: AppNavigationService, useValue: { remoteHere, folderHere } },
        {
          provide: TiaDialogSearchService,
          useValue: {
            providers: signal([
              { name: 'drive', description: 'Google Drive' },
              { name: 'dropbox', description: 'Dropbox' },
            ]),
          },
        },
        { provide: ModalService, useValue: { openRemoteConfig } },
        { provide: IconService, useValue: { getIconName: (type: string): string => type } },
        { provide: TiaTipsService, useValue: { markSeen } },
      ],
    });
  });

  it('opens the wizard with the folder in the cloud', async () => {
    await create('mirror /srv/Mirror to gdrive/MirrorDst');
    expect(row('cloud').title).toBe('gdrive › MirrorDst');
    choose('cloud', 'gdrive');
    expect(opened()).toMatchObject({
      wish: { jobs: [{ cloud: { remote: 'gdrive', path: 'MirrorDst' } }] },
    });
  });

  describe('a folder that is not there', () => {
    const NO_FOLDER = en.modals.tia.plan.gaps.noFolder;
    beforeEach(() => {
      vi.useFakeTimers();
      wizard.isLocalFolderMissing.mockImplementation(async (path: string) => path.includes('Gone'));
    });
    afterEach(() => vi.useRealTimers());

    const write = async (query: string): Promise<void> => {
      await create(query);
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(300);
    };

    it('is pointed out on its row, and is still a question', async () => {
      await write('mirror /srv/Gone to gdrive');
      expect(row('folder')).toMatchObject({ title: '/srv/Gone', detail: NO_FOLDER, unclear: true });
      expect(service.plan()?.status).toBe(en.modals.tia.plan.asks.where);
      choose('folder', 'Documents');
      expect(row('folder')).toMatchObject({ unclear: false });
    });

    it('is pointed out for the step of a workflow that reads it', async () => {
      await write('first back up /srv/Gone to gdrive, then back up my photos to nas');
      expect(row('noFolder:0')).toMatchObject({ title: '/srv/Gone', unclear: true });
    });

    it('says nothing about one that is there, or that a two-way copy makes', async () => {
      await write('mirror /srv/Here to gdrive');
      expect(row('folder').unclear).toBe(false);
      service.query.set('sync /srv/Gone with gdrive');
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(300);
      expect(row('folder').unclear).toBe(false);
    });
  });

  it('shows every part of a sentence with what it stands for', async () => {
    await create('every evening back up my photos to gdrive');
    const plan = service.plan();
    expect(plan?.title).toBe('Back up my files to the cloud');
    expect(plan?.rows.map(({ id, said, detail, title }) => [id, said, title, detail])).toEqual([
      ['time', 'every evening', 'At 06:00 PM', undefined],
      ['folder', 'photos', '/home/ann/Pictures', 'This device'],
      ['cloud', 'to gdrive', 'gdrive › Pictures', 'Google Drive'],
      [
        'deleted',
        undefined,
        en.modals.wizard.options.deleted.keep.title,
        en.modals.wizard.options.deleted.keep.description,
      ],
    ]);
    expect(plan?.status).toBe('I have no questions left.');
    expect(plan?.button).toBe(en.modals.tia.plan.toSummary);
    expect(markSeen).not.toHaveBeenCalled();
    expect(opened()).toEqual({
      remoteName: 'gdrive',
      start: false,
      wish: expect.objectContaining({
        text: 'every evening back up my photos to gdrive',
        jobs: [
          {
            goal: 'backup',
            answers: { deleted: 'keep' },
            localPath: '/home/ann/Pictures',
            cloud: { remote: 'gdrive', provider: undefined },
            target: undefined,
          },
        ],
        schedule: { ...MANUAL_SCHEDULE, cron: '0 18 * * *' },
      }),
    });
  });

  describe('what is there already', () => {
    const saved = (filter?: object): ExistingSetup => {
      const found = describeSetup(
        {
          kind: 'profile',
          name: 'Docs',
          remoteName: 'gdrive',
          operationType: 'copy',
          config: { rclone: { srcFs: '/home/ann/Documents', dstFs: 'gdrive:Documents' } },
          filter,
        },
        ['gdrive']
      );
      if (!found) throw new Error('not described');
      return found;
    };
    const isThere = async (query: string, filter?: object): Promise<boolean> => {
      wizard.loadSetups.mockResolvedValue([saved(filter)]);
      await create(query);
      return !!service.existing();
    };
    const PDF = { include: ['*.pdf'], ignore_case: true };

    it.each([
      ['back up my documents to gdrive, only pdf files', PDF, true],
      ['back up my documents to gdrive, only pdf files', undefined, false],
      ['back up my documents to gdrive, only pdf files', { exclude: ['*.pdf'] }, false],
      ['back up my documents to gdrive, only docx and pdf', { include: ['*.pdf', '*.docx'] }, true],
      ['back up my documents to gdrive', PDF, false],
      ['back up my documents to gdrive', undefined, true],
      ['back up my documents to gdrive', { max_size: '1G' }, true],
    ])('"%s" with the filter %o: %s', async (query, filter, there) => {
      expect(await isThere(`${query}, never delete anything`, filter)).toBe(there);
    });
  });

  describe('what can be started from the card', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      wizard.isLocalFolderMissing.mockResolvedValue(false);
    });
    afterEach(() => vi.useRealTimers());
    const write = async (query: string): Promise<void> => {
      await create(query);
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(300);
    };

    it('is a copy that deletes nothing, without asking for it', async () => {
      await write('every evening back up my documents to gdrive, only pdf files');
      expect(row('files').title).toContain('pdf');
      expect(row('deleted')).toMatchObject({ missing: false, title: 'Keep it in the cloud' });
      expect(service.plan()).toMatchObject({ starts: true, status: 'I have no questions left.' });
      expect(service.ready()).toMatchObject({
        plan: { operationType: 'copy' },
        schedule: { cron: '0 18 * * *' },
        targets: {
          localPath: '/home/ann/Documents',
          remoteName: 'gdrive',
          remotePath: 'Documents',
          files: { mode: 'only', types: ['pdf'] },
        },
      });
      expect(opened()).toMatchObject({
        wish: { jobs: [{ answers: { deleted: 'keep' }, files: { types: ['pdf'] } }] },
      });
    });

    it('is nothing that can delete files, or that leaves something out', async () => {
      await write('back up my documents to gdrive');
      choose('deleted', 'Delete it there too');
      expect(service.ready()).toBeNull();
      expect(service.plan()?.starts).toBe(false);
      service.query.set('back up my documents to gdrive only on wifi, never delete anything');
      expect(service.ready()).toBeNull();
    });

    it('is a mount, which says what it can delete and when it is made', async () => {
      await write('mount gdrive as a folder');
      expect(service.plan()).toMatchObject({
        starts: true,
        button: en.modals.tia.plan.allSettings,
        warnings: [{ key: 'streamDelete' }],
      });
      expect(row('time').title).toBe(en.modals.wizard.review.schedule.startupMount);
      choose('time', en.modals.wizard.review.schedule.manual);
      expect(opened()['wish']).toMatchObject({ schedule: { startup: false, cron: null } });
    });

    it('is no mount without the plugin it needs', async () => {
      wizard.mountPluginMissing.mockReturnValue(true);
      await write('mount gdrive as a folder');
      expect(service.plan()).toMatchObject({ starts: false, warnings: [] });
    });

    it('is called a copy between two clouds when nothing is moved', async () => {
      await write('copy everything from gdrive to nas');
      expect(service.plan()?.title).toBe('gdrive is copied to nas.');
      service.query.set('move everything from gdrive to nas');
      expect(service.plan()?.title).toBe('Move to another cloud');
      expect(service.ready()).toBeNull();
    });

    it('is no copy of a folder that is not there', async () => {
      wizard.isLocalFolderMissing.mockResolvedValue(true);
      await write('back up /srv/Gone to gdrive, never delete anything');
      expect(service.ready()).toBeNull();
    });
  });

  it('needs no tip about sentences once one was followed', async () => {
    await create('back up my photos to gdrive');
    service.plan()?.open();
    expect(markSeen).toHaveBeenCalledExactlyOnceWith('write');
  });

  it('is silent for what is no wish', async () => {
    await create();
    expect(service.plan()).toBeNull();
    service.query.set('photos');
    expect(service.plan()).toBeNull();
  });

  it('proposes a time nobody wrote, and none for what does not run at one', async () => {
    await create('back up my photos to gdrive');
    expect(row('time').said).toBeUndefined();
    expect(row('time').choices.length).toBeGreaterThan(3);
    service.query.set('watch my movies from gdrive on my tv');
    expect(service.plan()?.rows.map(({ id }) => id)).toEqual(['cloud']);
    expect(service.plan()?.button).toBe('Go to the summary');
  });

  it('says that the app keeps the time, except on a server', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    await create('every evening back up my photos to gdrive');
    expect(row('time').detail).toContain('only while this app is open');
    choose('time', 'It runs only when you start it.');
    expect(row('time').detail).toBeUndefined();
    vi.unstubAllGlobals();
  });

  describe('corrections', () => {
    it('keeps the day when another time is chosen', async () => {
      await create('every friday back up my photos to gdrive');
      choose('time', '8:00 PM');
      expect(opened()['wish']).toMatchObject({ schedule: { cron: '0 20 * * 5' } });
      expect(row('time').choices.filter(({ selected }) => selected)).toHaveLength(1);
      choose('time', 'Whenever a file changes');
      expect(opened()['wish']).toMatchObject({ schedule: { cron: null, watch: true } });
    });

    it('takes another folder and another cloud, and names the folder in the cloud after it', async () => {
      await create('back up my photos to gdrive');
      choose('folder', 'Documents');
      choose('cloud', 'nas');
      expect(row('folder').title).toBe('/home/ann/Documents');
      expect(row('cloud').title).toBe('nas › Documents');
    });

    it('stays while the sentence goes on, and goes with the words it was for', async () => {
      await create('back up my photos to gdrive');
      choose('folder', 'Documents');
      service.query.set('back up my photos to gdrive please');
      expect(row('folder').title).toBe('/home/ann/Documents');
      service.query.set('back up /srv/data to gdrive');
      expect(row('folder').title).toBe('/srv/data');
    });

    it('takes a folder from the picker, and leaves it when that is closed', async () => {
      await create('back up my photos to gdrive');
      wizard.pickFolder.mockResolvedValueOnce(null);
      choose('folder', 'Another folder...');
      await settle();
      expect(row('folder').title).toBe('/home/ann/Pictures');
      wizard.pickFolder.mockResolvedValueOnce('/mnt/usb');
      choose('folder', 'Another folder...');
      await settle();
      expect(row('folder').title).toBe('/mnt/usb');
    });
  });

  describe('what is missing', () => {
    it('asks for the cloud when several could be meant', async () => {
      await create('back up my photos every evening');
      expect(service.plan()?.blocked).toBe(true);
      expect(row('cloud').missing).toBe(true);
      choose('cloud', 'nas');
      expect(service.plan()?.blocked).toBe(false);
      expect(opened()['remoteName']).toBe('nas');
    });

    it('offers no cloud on both sides of a copy', async () => {
      await create('copy everything from gdrive to another cloud');
      expect(row('target').choices.map(({ label }) => label)).toEqual(['nas']);
    });

    it('adds a provider that is not there first, and goes on with the sentence', async () => {
      await create('back up my photos to dropbox');
      expect(service.plan()?.button).toBe('Add Dropbox');
      service.plan()?.open();
      expect(openRemoteConfig).toHaveBeenCalledExactlyOnceWith({
        remoteType: 'dropbox',
        wizardResume: {
          wish: expect.objectContaining({
            jobs: [expect.objectContaining({ cloud: { remote: undefined, provider: 'dropbox' } })],
          }),
        },
      });
    });

    it('adds any cloud when there is none, in the place nobody named', async () => {
      remotes.set([]);
      await create('back up my photos every evening');
      service.plan()?.open();
      expect(openRemoteConfig).toHaveBeenCalledExactlyOnceWith({
        remoteType: undefined,
        wizardResume: {
          wish: expect.objectContaining({ jobs: [expect.objectContaining({ cloud: {} })] }),
        },
      });
    });

    it('says which words it leaves out, and that a folder is not there', async () => {
      wizard.localFolders.mockResolvedValue(['Documents']);
      await create('back up my photos to gdrive, only the raw ones');
      expect(row('folder')).toMatchObject({ unclear: true, missing: true });
      expect(row('gap:unknown:only the raw ones').unclear).toBe(true);
      expect(service.plan()?.status).toBe(en.modals.tia.plan.asks.where);
    });
  });

  describe('what cannot be set up as it was said', () => {
    it('says that a single day cannot be planned, until another time is chosen', async () => {
      await create('back up my photos to gdrive tomorrow');
      expect(row('time')).toMatchObject({
        said: 'tomorrow',
        title: 'It runs only when you start it.',
        detail: expect.stringContaining("can't plan a single day"),
        unclear: true,
      });
      choose('time', 'Whenever a file changes');
      expect(row('time').unclear).toBeFalsy();
      expect(row('time').detail).toBeUndefined();
    });

    it('leaves out what is not set here', async () => {
      await create('back up my photos to gdrive only on wifi');
      const gap = service.plan()?.rows.find(({ id }) => id.startsWith('gap:cannot'));
      expect(gap).toMatchObject({ unclear: true });
    });

    it('asks which folder of the cloud is meant', async () => {
      await create('copy photos from gdrive to nas');
      expect(row('cloud').detail).toBe('“photos” Which folder?');
    });
  });

  describe('a workflow', () => {
    const SENTENCE = 'first back up my documents to gdrive, then my photos, and let me know';

    it('lists the jobs in their order', async () => {
      await create(SENTENCE);
      const plan = service.plan();
      expect(plan?.title).toBe('A workflow with 3 steps');
      expect(plan?.steps.map(({ detail, questions }) => [detail, questions])).toEqual([
        ['/home/ann/Documents → gdrive › Documents', []],
        ['/home/ann/Pictures → gdrive › Pictures', []],
        [undefined, []],
      ]);
      expect(plan?.status).toBe('I have no questions left.');
      expect(opened()['wish']).toMatchObject({ notify: true, schedule: { cron: null } });
    });

    it('uses a job that is there', async () => {
      wizard.loadSetups.mockResolvedValue([backup('My papers', 'Documents')]);
      await create(SENTENCE);
      expect(service.plan()?.steps[0]).toMatchObject({
        detail: 'Uses “My papers”, which is already set up',
        questions: [],
      });
      expect(service.plan()?.steps[1].questions).toEqual([]);
    });

    it('asks once for the cloud of all its jobs', async () => {
      await create('first back up my documents, then my photos');
      expect(service.plan()?.blocked).toBe(true);
      choose('cloud', 'nas');
      expect(service.plan()?.blocked).toBe(false);
      expect(service.plan()?.steps[1].detail).toBe('/home/ann/Pictures → nas › Pictures');
    });
  });

  describe('something that is there', () => {
    const SENTENCE = 'back up my documents to gdrive';

    beforeEach(() => {
      wizard.loadSetups.mockResolvedValue([backup('papers', 'Documents')]);
      automations.set([
        {
          id: 'papers',
          cronExpression: '0 20 * * *',
          watchEnabled: false,
          autoStart: false,
          status: 'enabled',
          lastRun: new Date(Date.now() - 3 * 3600_000).toISOString(),
          nextRun: new Date(Date.now() + 2 * 3600_000).toISOString(),
        },
      ]);
    });

    it('is shown with its places and its runs, instead of a plan', async () => {
      await create(SENTENCE);
      expect(service.plan()).toBeNull();
      expect(service.existing()).toMatchObject({
        schedule: 'At 08:00 PM',
        from: '/home/ann/Documents',
        to: 'gdrive › Documents',
        lastRun: { text: 'Last run 3 hours ago', failed: false },
        nextRun: 'Next run in 2 hours',
      });
    });

    it('gives way to a plan when the user wants another, until the sentence changes', async () => {
      await create(SENTENCE);
      service.setUpAgain();
      expect(service.plan()?.title).toBe('Back up my files to the cloud');
      service.query.set(`${SENTENCE} please`);
      expect(service.existing()).not.toBeNull();
    });

    it('is not what a sentence with another time asks for', async () => {
      await create(`every friday ${SENTENCE}`);
      expect(service.existing()).toBeNull();
      expect(service.plan()).not.toBeNull();
    });

    it('is what a sentence about right now asks for, as it can be started from here', async () => {
      await create(`${SENTENCE} right now`);
      expect(service.existing()).not.toBeNull();
    });

    it('says nothing about runs that nobody recorded', async () => {
      automations.set([]);
      await create(SENTENCE);
      expect(service.existing()).toMatchObject({
        schedule: 'It runs only when you start it.',
        lastRun: undefined,
        nextRun: undefined,
      });
    });
  });

  it('shows only sentences that work here', async () => {
    await create();
    expect(service.examples()).toHaveLength(3);
    folderHere.set({ remote: 'gdrive', path: 'Work' });
    expect(service.examples()[1]).toBe('copy this folder to nas every friday');

    wizard.localFolders.mockResolvedValue([]);
    TestBed.resetTestingModule();
    remotes.set([]);
    expect(service.examples()).toEqual([]);
  });

  it('works without a home folder and without the list of setups', async () => {
    wizard.home.mockResolvedValue(undefined);
    wizard.loadSetups.mockRejectedValue(new Error('off'));
    await create('back up my photos to gdrive');
    expect(row('folder').choices.map(({ label }) => label)).toEqual(['Another folder...']);
  });
});
