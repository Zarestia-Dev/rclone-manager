import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Subject, Observable, filter } from 'rxjs';
import { WorkflowStorageService } from './workflow-storage.service';
import { WorkflowStateService } from './workflow-state.service';
import { ApiClientService } from '../infrastructure/platform/api-client.service';
import { WorkflowDefinition } from '../../flow/workflow/types/workflow.types';
import { SettingsChangeEvent } from '@app/types';
import { EventListenersService } from '../infrastructure/system/event-listeners.service';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { NotificationService } from '../ui/notification.service';

describe('WorkflowStorageService', () => {
  let service: WorkflowStorageService;
  let systemSettingsChanged$: Subject<SettingsChangeEvent>;
  let backendSwitched$: Subject<string>;
  let mockApiClient: {
    invoke: ReturnType<typeof vi.fn>;
  };
  let backendWorkflows: WorkflowDefinition[] = [];

  beforeEach(() => {
    backendWorkflows = [];

    mockApiClient = {
      invoke: vi.fn().mockImplementation((command: string, args?: Record<string, unknown>) => {
        if (command === 'list_workflows') {
          return Promise.resolve([...backendWorkflows]);
        }
        if (command === 'create_workflow') {
          const wf = args?.['workflow'] as WorkflowDefinition;
          const created = { ...wf, id: wf.id || `wf-${Date.now()}` };
          backendWorkflows.push(created);
          return Promise.resolve(created);
        }
        if (command === 'update_workflow') {
          const wf = args?.['workflow'] as WorkflowDefinition;
          const idx = backendWorkflows.findIndex(w => w.id === wf.id);
          if (idx >= 0) backendWorkflows[idx] = wf;
          else backendWorkflows.push(wf);
          return Promise.resolve(wf);
        }
        if (command === 'delete_workflow') {
          const id = args?.['workflowId'] as string;
          backendWorkflows = backendWorkflows.filter(w => w.id !== id);
          return Promise.resolve();
        }
        if (command === 'duplicate_workflow') {
          const id = args?.['workflowId'] as string;
          const src = backendWorkflows.find(w => w.id === id);
          const copy = {
            ...(src || ({} as WorkflowDefinition)),
            id: `wf-dup-${Date.now()}`,
            name: `${src?.name || ''} (Copy)`,
          };
          backendWorkflows.push(copy);
          return Promise.resolve(copy);
        }
        return Promise.resolve(null);
      }),
    };

    systemSettingsChanged$ = new Subject<SettingsChangeEvent>();
    backendSwitched$ = new Subject<string>();

    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        WorkflowStorageService,
        { provide: ApiClientService, useValue: mockApiClient },
        {
          provide: EventListenersService,
          useValue: {
            listenToSystemSettingsChanged: (): Observable<SettingsChangeEvent> =>
              systemSettingsChanged$.asObservable(),
            listenToSettingsCategory: (cat: string): Observable<SettingsChangeEvent> =>
              systemSettingsChanged$.pipe(filter(e => e.category === '*' || e.category === cat)),
            listenToBackendSwitched: (): Observable<string> => backendSwitched$.asObservable(),
          },
        },
      ],
    });
    service = TestBed.inject(WorkflowStorageService);
  });

  it('loads templates and provides preset templates', async () => {
    expect(service.presetTemplates()).toEqual([]);
    const templates = await service.loadPresetTemplates();
    expect(service.presetTemplates()).toBe(templates);
    expect(await service.loadPresetTemplates()).toBe(templates);
    expect(templates.length).toBeGreaterThan(0);
    expect(templates.some(t => t.id === 'tpl-daily-backup-notify')).toBe(true);

    const instantiated = service.instantiateTemplate(templates[0]);
    expect(instantiated.id).toMatch(/^wf-/);
    expect(instantiated.name).toBe(templates[0].nameKey);
  });

  it('names a copy of a template in the language of the interface', async () => {
    const [template] = await service.loadPresetTemplates();
    vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation(key =>
      key === template.nameKey ? 'Localized name' : String(key)
    );

    expect(service.instantiateTemplate(template).name).toBe('Localized name');
  });

  it('copies the text a template keeps as keys, in the language of the interface', async () => {
    const templates = await service.loadPresetTemplates();
    const template = templates.find(t => t.id === 'tpl-daily-backup-notify');
    if (!template) throw new Error('template missing');
    vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation(key =>
      String(key).startsWith('flow.workflow.recipes.') ? `T(${key})` : String(key)
    );

    const copy = service.instantiateTemplate(template);

    const notify = copy.nodes.find(n => n.type === 'notification');
    expect(notify?.config['title']).toMatch(/^T\(flow\.workflow\.recipes\.dailyBackup\.nodes\./);
    expect(notify?.config['message']).toMatch(/^T\(/);
    // settings that are not text for people stay as they are
    expect(notify?.config['severity']).toBe(
      template.definition.nodes.find(n => n.id === notify?.id)?.config['severity']
    );
    // a node is titled by its type, as a node taken from the palette is
    expect(notify?.title).toBe(notify?.titleKey);
    expect(copy.description).toBe(`T(${template.descriptionKey})`);
    // the template itself is not changed
    expect(
      String(template.definition.nodes.find(n => n.id === notify?.id)?.config['title'])
    ).toMatch(/^flow\.workflow\.recipes\./);
  });

  it('publishes the same templates for concurrent explicit loads', async () => {
    const [first, second] = await Promise.all([
      service.loadPresetTemplates(),
      service.loadPresetTemplates(),
    ]);
    expect(first).toBe(second);
    expect(service.presetTemplates()).toBe(first);
  });

  it('rejects template IDs before templates have been loaded', () => {
    expect(service.presetTemplates()).toEqual([]);
    expect(() => service.instantiateTemplate('missing-template')).toThrow(
      'Template not loaded: missing-template'
    );
    expect(service.presetTemplates()).toEqual([]);
  });

  it('asks the backend which workflows use a remote, as a list of one', async () => {
    const used = [{ id: 'wf-1', name: 'Backup' }];
    mockApiClient.invoke.mockImplementation((command: string) =>
      Promise.resolve(command === 'list_workflows_using_remotes' ? { drive: used } : [])
    );
    expect(await service.listWorkflowsUsingRemote('drive')).toEqual(used);
    expect(mockApiClient.invoke).toHaveBeenCalledWith('list_workflows_using_remotes', {
      remoteNames: ['drive'],
    });
  });

  it('asks the backend for the workflows of several remotes in one call', async () => {
    const used = { drive: [{ id: 'wf-1', name: 'Backup' }], s3: [] };
    mockApiClient.invoke.mockImplementation((command: string) =>
      Promise.resolve(command === 'list_workflows_using_remotes' ? used : [])
    );
    expect(await service.listWorkflowsUsingRemotes(['drive', 's3'])).toEqual(used);
    expect(mockApiClient.invoke).toHaveBeenCalledWith('list_workflows_using_remotes', {
      remoteNames: ['drive', 's3'],
    });
  });

  it('reloads workflows when SYSTEM_SETTINGS_CHANGED emits wildcard', () => {
    const loadSpy = vi.spyOn(service, 'loadAllWorkflows');
    systemSettingsChanged$.next({ category: '*', key: '*', value: null });
    expect(loadSpy).toHaveBeenCalled();
  });

  it('reloads workflows when SYSTEM_SETTINGS_CHANGED emits workflows category', () => {
    const loadSpy = vi.spyOn(service, 'loadAllWorkflows');
    systemSettingsChanged$.next({ category: 'workflows', key: 'wf-1', value: null });
    expect(loadSpy).toHaveBeenCalled();
  });

  it('reloads workflows when the active backend changes', () => {
    const loadSpy = vi.spyOn(service, 'loadAllWorkflows');
    backendSwitched$.next('NAS');
    expect(loadSpy).toHaveBeenCalledTimes(1);
  });

  it('should coalesce concurrent loadAllWorkflows calls and execute a trailing load', async () => {
    let resolveFirst!: (v: WorkflowDefinition[]) => void;
    let callCount = 0;

    mockApiClient.invoke.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return new Promise<WorkflowDefinition[]>(res => {
          resolveFirst = res;
        });
      }
      return Promise.resolve([]);
    });

    const p1 = service.loadAllWorkflows();
    const p2 = service.loadAllWorkflows();
    const p3 = service.loadAllWorkflows();

    expect(callCount).toBe(1);

    resolveFirst([]);
    await Promise.all([p1, p2, p3]);

    expect(callCount).toBe(2);
  });

  it('saves and updates a workflow via backend', async () => {
    const wf: WorkflowDefinition = {
      id: 'custom-wf',
      name: 'Custom Flow',
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    };

    await service.saveWorkflow(wf);
    expect(service.workflows().some(w => w.id === 'custom-wf')).toBe(true);

    const updated = await service.saveWorkflow({ ...wf, name: 'Custom Flow 2' });
    expect(updated.name).toBe('Custom Flow 2');
    expect(service.workflows().find(w => w.id === 'custom-wf')?.name).toBe('Custom Flow 2');
  });

  it('deletes a workflow via backend', async () => {
    const wf: WorkflowDefinition = {
      id: 'to-delete',
      name: 'Delete Me',
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    };
    await service.saveWorkflow(wf);
    expect(service.workflows().some(w => w.id === 'to-delete')).toBe(true);

    await service.deleteWorkflow('to-delete');
    expect(service.workflows().some(w => w.id === 'to-delete')).toBe(false);
  });

  it('duplicates an existing workflow with a unique name', async () => {
    const wf: WorkflowDefinition = {
      id: 'orig-wf',
      name: 'Original Flow',
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    };
    await service.saveWorkflow(wf);
    const duplicated = await service.duplicateWorkflow('orig-wf');

    expect(duplicated).not.toBeNull();
    expect(duplicated?.id).not.toBe('orig-wf');
    expect(duplicated?.name).toBe('Original Flow (Copy)');
  });

  it('keeps the loaded list and canvas unchanged when saving fails', async () => {
    await service.loadAllWorkflows();
    const state = TestBed.inject(WorkflowStateService);
    const workflow = state.createNewWorkflow('Arşiv & 旅行');
    await service.saveWorkflow(workflow);
    const loaded = service.workflows();
    const canvas = state.currentWorkflow();
    mockApiClient.invoke.mockRejectedValueOnce(new Error('vault locked'));

    await expect(service.saveWorkflow({ ...workflow, name: 'Updated' })).rejects.toThrow(
      'vault locked'
    );
    expect(service.workflows()).toBe(loaded);
    expect(state.currentWorkflow()).toBe(canvas);
  });

  it('duplicateAndOpenWorkflow duplicates and loads workflow into state', async () => {
    const wf: WorkflowDefinition = {
      id: 'wf-orig',
      name: 'Original Flow',
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    };
    await service.saveWorkflow(wf);

    const dup = await service.duplicateAndOpenWorkflow('wf-orig');
    expect(dup).not.toBeNull();
    expect(dup?.name).toContain('Original Flow (Copy)');
  });

  it('promptAndDeleteWorkflow deletes when confirmed', async () => {
    const wf: WorkflowDefinition = {
      id: 'wf-del',
      name: 'To Delete',
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    };
    await service.saveWorkflow(wf);
    expect(service.workflows().some(w => w.id === 'wf-del')).toBe(true);

    const notificationService = TestBed.inject(NotificationService);
    vi.spyOn(notificationService, 'confirmModal').mockResolvedValue(true);

    const result = await service.promptAndDeleteWorkflow('wf-del');
    expect(result).toBe(true);
    expect(service.workflows().some(w => w.id === 'wf-del')).toBe(false);
  });

  it('promptAndDeleteWorkflow aborts when not confirmed', async () => {
    const wf: WorkflowDefinition = {
      id: 'wf-keep',
      name: 'To Keep',
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    };
    await service.saveWorkflow(wf);

    const notificationService = TestBed.inject(NotificationService);
    vi.spyOn(notificationService, 'confirmModal').mockResolvedValue(false);

    const result = await service.promptAndDeleteWorkflow('wf-keep');
    expect(result).toBe(false);
    expect(service.workflows().some(w => w.id === 'wf-keep')).toBe(true);
  });

  it('returns empty array when backend has no workflows', async () => {
    backendWorkflows = [];

    const list = await service.loadAllWorkflows();
    expect(list).toEqual([]);
    expect(service.workflows()).toEqual([]);
    expect(mockApiClient.invoke).not.toHaveBeenCalledWith('create_workflow', expect.anything());
  });

  it('automatically loads the first workflow when workflows exist and none is active', async () => {
    const stateService = TestBed.inject(WorkflowStateService);
    stateService.currentWorkflow.set(null);

    const wf1: WorkflowDefinition = {
      id: 'wf-auto-1',
      name: 'Flow Auto 1',
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    };
    const wf2: WorkflowDefinition = {
      id: 'wf-auto-2',
      name: 'Flow Auto 2',
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    };
    backendWorkflows = [wf1, wf2];

    await service.loadAllWorkflows();
    expect(stateService.currentWorkflow()?.id).toBe('wf-auto-1');
  });

  it('sets currentWorkflow to null when workflows are empty', async () => {
    const stateService = TestBed.inject(WorkflowStateService);
    backendWorkflows = [];

    await service.loadAllWorkflows();
    expect(stateService.currentWorkflow()).toBeNull();
  });
  describe('saving from the canvas', () => {
    const workflow = (id = 'wf-canvas'): WorkflowDefinition => ({
      id,
      name: 'Canvas Flow',
      nodes: [
        {
          id: 'n1',
          type: 'delay',
          category: 'logic',
          title: 'Wait',
          x: 0,
          y: 0,
          inputs: [],
          outputs: [],
          config: { delaySeconds: 1 },
          state: 'success',
          lastOutput: { waited: 1 },
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    });

    it('stores the workflow without what its last run left on the nodes', async () => {
      const state = TestBed.inject(WorkflowStateService);
      state.loadWorkflow(workflow());

      expect(await service.saveCurrentWorkflow()).toBe(true);

      const stored = backendWorkflows.find(w => w.id === 'wf-canvas');
      expect(stored?.nodes[0].config).toEqual({ delaySeconds: 1 });
      expect('lastOutput' in (stored?.nodes[0] ?? {})).toBe(false);
      expect('state' in (stored?.nodes[0] ?? {})).toBe(false);
      // The canvas keeps what it shows.
      expect(state.currentWorkflow()?.nodes[0].lastOutput).toEqual({ waited: 1 });
    });

    it('marks the canvas saved, and tells the user when saving fails', async () => {
      const state = TestBed.inject(WorkflowStateService);
      const notifications = TestBed.inject(NotificationService);
      const showError = vi.spyOn(notifications, 'showError').mockImplementation(() => undefined);
      state.loadWorkflow(workflow());
      state.updateWorkflowMetadata({ name: 'Edited' });
      expect(state.hasUnsavedChanges()).toBe(true);

      await service.saveCurrentWorkflow();
      expect(state.hasUnsavedChanges()).toBe(false);

      state.updateWorkflowMetadata({ name: 'Edited again' });
      mockApiClient.invoke.mockRejectedValueOnce(new Error('disk full'));
      expect(await service.saveCurrentWorkflow()).toBe(false);
      expect(showError).toHaveBeenCalledWith(expect.stringContaining('disk full'));
      expect(state.hasUnsavedChanges()).toBe(true);
      expect(service.isSaving()).toBe(false);
    });

    it('starts a blank workflow and stores it', async () => {
      const state = TestBed.inject(WorkflowStateService);

      await service.createAndOpenWorkflow();

      expect(state.currentWorkflow()).not.toBeNull();
      expect(backendWorkflows.map(w => w.id)).toContain(state.currentWorkflow()?.id);
    });

    describe('a template on the canvas', () => {
      let state: WorkflowStateService;

      beforeEach(async () => {
        state = TestBed.inject(WorkflowStateService);
        const [template] = await service.loadPresetTemplates();
        await service.openTemplate(template.id);
        expect(state.currentWorkflow()?.name).toBe(template.nameKey);
      });

      it('is a draft at its first task, stored only when the user saves it', async () => {
        const stored = (): boolean =>
          backendWorkflows.some(w => w.id === state.currentWorkflow()?.id);
        expect(stored()).toBe(false);
        expect(state.hasUnsavedChanges()).toBe(true);
        expect(state.selectedNodeIds()).toEqual(new Set(['node-task-sync']));

        expect(await service.saveCurrentWorkflow()).toBe(true);
        expect(stored()).toBe(true);
        expect(state.hasUnsavedChanges()).toBe(false);
      });

      it('stays when the list of workflows is read again', async () => {
        const id = state.currentWorkflowId();
        await service.loadAllWorkflows();
        backendWorkflows = [workflow()];
        await service.loadAllWorkflows();
        expect(state.currentWorkflowId()).toBe(id);
      });

      it('is deleted without asking the backend, which does not know it', async () => {
        vi.spyOn(TestBed.inject(NotificationService), 'confirmModal').mockResolvedValue(true);
        const id = state.currentWorkflowId() ?? '';
        mockApiClient.invoke.mockClear();
        expect(await service.promptAndDeleteWorkflow(id)).toBe(true);
        expect(mockApiClient.invoke).not.toHaveBeenCalledWith('delete_workflow', expect.anything());
        expect(state.currentWorkflow()).toBeNull();
        // The next list is shown again.
        backendWorkflows = [workflow()];
        await service.loadAllWorkflows();
        expect(state.currentWorkflowId()).toBe('wf-canvas');
      });

      it('is stored before it is duplicated', async () => {
        const id = state.currentWorkflowId() ?? '';
        await service.duplicateAndOpenWorkflow(id);
        expect(backendWorkflows.map(w => w.id)).toContain(id);
        expect(state.currentWorkflowId()).not.toBe(id);
      });
    });

    it('stores only the tray setting, leaving edits on the canvas unsaved', async () => {
      const state = TestBed.inject(WorkflowStateService);
      backendWorkflows = [workflow()];
      await service.loadAllWorkflows();
      state.loadWorkflow(workflow());
      state.updateWorkflowMetadata({ name: 'Unsaved name' });

      await service.saveShowOnTray('wf-canvas', true);

      const stored = backendWorkflows.find(w => w.id === 'wf-canvas');
      expect(stored?.showOnTray).toBe(true);
      expect(stored?.name).toBe('Canvas Flow');
      expect(state.hasUnsavedChanges()).toBe(true);
    });

    it('stores the view the canvas was left in', async () => {
      const state = TestBed.inject(WorkflowStateService);
      state.loadWorkflow(workflow());
      state.setPan(30, -20);
      state.setZoom(2);

      await service.saveCurrentWorkflow();

      const stored = backendWorkflows.find(w => w.id === 'wf-canvas');
      expect(stored?.viewport).toEqual(state.viewport());
    });
  });

  describe('replacing the workflow on the canvas', () => {
    const stored = (id: string): WorkflowDefinition => ({
      id,
      name: id,
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    });
    let state: WorkflowStateService;
    let confirm: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      state = TestBed.inject(WorkflowStateService);
      confirm = vi.spyOn(TestBed.inject(NotificationService), 'confirmModal');
      state.loadWorkflow(stored('wf-a'));
    });

    it('opens another workflow without asking when nothing is unsaved', async () => {
      expect(await service.openWorkflow(stored('wf-b'))).toBe(true);
      expect(confirm).not.toHaveBeenCalled();
      expect(state.currentWorkflowId()).toBe('wf-b');
    });

    it('asks first when there are unsaved changes, and keeps them when the user declines', async () => {
      state.setWorkflowName('Edited');
      confirm.mockResolvedValue(false);

      expect(await service.openWorkflow(stored('wf-b'))).toBe(false);
      expect(state.currentWorkflowId()).toBe('wf-a');
      expect(state.currentWorkflow()?.name).toBe('Edited');
    });

    it('discards the unsaved changes when the user agrees', async () => {
      state.setWorkflowName('Edited');
      confirm.mockResolvedValue(true);

      expect(await service.openWorkflow(stored('wf-b'))).toBe(true);
      expect(state.currentWorkflowId()).toBe('wf-b');
    });

    it('leaves the open workflow and its edits alone when it is opened again', async () => {
      state.setWorkflowName('Edited');

      expect(await service.openWorkflow(stored('wf-a'))).toBe(true);
      expect(confirm).not.toHaveBeenCalled();
      expect(state.currentWorkflow()?.name).toBe('Edited');
    });

    it('asks before a new workflow, a template or a duplicate replaces unsaved edits', async () => {
      state.setWorkflowName('Edited');
      confirm.mockResolvedValue(false);
      const [template] = await service.loadPresetTemplates();

      await service.createAndOpenWorkflow();
      await service.openTemplate(template.id);
      expect(await service.duplicateAndOpenWorkflow('wf-a')).toBeNull();

      expect(confirm).toHaveBeenCalledTimes(3);
      expect(state.currentWorkflowId()).toBe('wf-a');
      expect(backendWorkflows).toEqual([]);
    });
  });

  describe('the list of workflows after a change', () => {
    const listCalls = (): number =>
      mockApiClient.invoke.mock.calls.filter(c => c[0] === 'list_workflows').length;
    const wf = (id: string, name: string): WorkflowDefinition => ({
      id,
      name,
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    });

    beforeEach(async () => {
      backendWorkflows = [wf('wf-a', 'Alpha'), wf('wf-c', 'charlie')];
      await service.loadAllWorkflows();
    });

    it('takes a saved workflow in, kept in the backend order, without fetching the list again', async () => {
      const before = listCalls();

      await service.saveWorkflow(wf('wf-b', 'Bravo'));
      await service.saveWorkflow({ ...wf('wf-a', 'Zulu') });

      expect(service.workflows().map(w => w.name)).toEqual(['Bravo', 'charlie', 'Zulu']);
      expect(listCalls()).toBe(before);
    });

    it('drops a deleted workflow and takes in a duplicate without fetching the list again', async () => {
      const before = listCalls();

      await service.deleteWorkflow('wf-c');
      expect(service.workflows().map(w => w.id)).toEqual(['wf-a']);

      const copy = await service.duplicateWorkflow('wf-a');
      expect(service.workflows().map(w => w.id)).toEqual(['wf-a', copy?.id]);
      expect(listCalls()).toBe(before);
    });
  });

  describe('checking a workflow', () => {
    it('asks the backend with the stored shape and returns its messages translated', async () => {
      mockApiClient.invoke.mockImplementation((command: string) =>
        command === 'validate_workflow'
          ? Promise.resolve({ valid: false, errors: ['plain error'], warnings: ['plain warning'] })
          : Promise.resolve([])
      );
      const checks = await service.validateWorkflow({
        id: 'wf-x',
        name: 'X',
        nodes: [
          {
            id: 'n',
            type: 'manual',
            category: 'trigger',
            title: 'Start',
            x: 0,
            y: 0,
            inputs: [],
            outputs: [],
            config: {},
            state: 'success',
          },
        ],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        showOnTray: false,
      });

      expect(checks).toEqual({ errors: ['plain error'], warnings: ['plain warning'] });
      const call = mockApiClient.invoke.mock.calls.find(c => c[0] === 'validate_workflow');
      expect(call).toBeDefined();
      expect('state' in (call?.[1].workflow.nodes[0] ?? {})).toBe(false);
    });
  });
});
