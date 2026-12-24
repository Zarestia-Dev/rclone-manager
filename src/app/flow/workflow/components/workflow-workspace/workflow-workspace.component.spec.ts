import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { WorkflowWorkspaceComponent } from './workflow-workspace.component';
import { WorkflowStateService } from '../../../../services/flow/workflow-state.service';
import { WorkflowEngineService } from '../../../../services/flow/workflow-engine.service';
import { WorkflowStorageService } from '../../../../services/flow/workflow-storage.service';
import { RemoteFacadeService } from '../../../../services/facade/remote-facade.service';
import { AppSettingsService } from '../../../../services/settings/app-settings.service';
import { NotificationService } from '../../../../services/ui/notification.service';
import { ModalService } from '../../../../services/ui/modal.service';
import { provideTranslateService } from '@ngx-translate/core';
import { WorkflowDefinition, WorkflowTemplate } from '../../types/workflow.types';
import { BUILTIN_WORKFLOW_TEMPLATES } from '../../../../services/flow/recipes/workflow-recipes';

describe('WorkflowWorkspaceComponent', () => {
  let fixture: ComponentFixture<WorkflowWorkspaceComponent>;
  let component: WorkflowWorkspaceComponent;
  let stateService: WorkflowStateService;
  let storageService: WorkflowStorageService;
  let notificationService: NotificationService;
  let presets: ReturnType<typeof signal<WorkflowTemplate[]>>;
  let executing: ReturnType<typeof signal<boolean>>;
  const mascotShown = signal(false);

  beforeEach(async () => {
    presets = signal<WorkflowTemplate[]>([]);
    executing = signal(false);
    await TestBed.configureTestingModule({
      imports: [WorkflowWorkspaceComponent],
      providers: [
        provideTranslateService(),
        WorkflowStateService,
        {
          provide: WorkflowEngineService,
          useValue: {
            isExecuting: executing.asReadonly(),
            runView: (): undefined => undefined,
            isDryRun: (): boolean => false,
            executionProgress: (): null => null,
            activeEdgeIds: (): Set<string> => new Set(),
            executeWorkflow: (): Promise<boolean> => Promise.resolve(true),
            stopWorkflow: vi.fn(),
          },
        },
        {
          provide: WorkflowStorageService,
          useValue: {
            workflows: (): WorkflowDefinition[] => [],
            presetTemplates: presets.asReadonly(),
            loadPresetTemplates: vi.fn().mockResolvedValue([]),
            isSaving: signal(false),
            saveWorkflow: vi.fn().mockResolvedValue({}),
            // The real behaviour is covered by the storage service spec; here it stands in for it.
            saveCurrentWorkflow: vi.fn().mockImplementation(async () => {
              const state = TestBed.inject(WorkflowStateService);
              const storage = TestBed.inject(WorkflowStorageService);
              const current = state.currentWorkflow();
              if (!current) return false;
              try {
                await storage.saveWorkflow(current);
                state.markSaved(current);
                return true;
              } catch {
                TestBed.inject(NotificationService).showError('error');
                return false;
              }
            }),
            createAndOpenWorkflow: vi.fn().mockImplementation(async () => {
              const created = TestBed.inject(WorkflowStateService).createNewWorkflow();
              await TestBed.inject(WorkflowStorageService).saveWorkflow(created);
            }),
            openTemplate: vi.fn(),
            deleteWorkflow: vi.fn(),
            duplicateWorkflow: vi.fn(),
            instantiateTemplate: (): WorkflowDefinition => ({
              id: 'wf-1',
              name: 'Init Flow',
              nodes: [],
              edges: [],
              viewport: { x: 0, y: 0, zoom: 1 },
              showOnTray: false,
            }),
          },
        },
        {
          provide: RemoteFacadeService,
          useValue: {
            orderedVisibleRemotes: (): unknown[] => [],
          },
        },
        {
          provide: NotificationService,
          useValue: {
            showSuccess: vi.fn(),
            showError: vi.fn(),
            confirmModal: vi.fn().mockResolvedValue(true),
          },
        },
      ],
    }).compileComponents();

    stateService = TestBed.inject(WorkflowStateService);
    storageService = TestBed.inject(WorkflowStorageService);
    notificationService = TestBed.inject(NotificationService);
    Object.assign(TestBed.inject(AppSettingsService), { isMascotShown: mascotShown });
    fixture = TestBed.createComponent(WorkflowWorkspaceComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => vi.restoreAllMocks());

  it('loads templates on opening and renders late results without loading on reads', async () => {
    expect(storageService.loadPresetTemplates).toHaveBeenCalledOnce();
    const recipe = { ...BUILTIN_WORKFLOW_TEMPLATES[0], nameKey: 'Arşiv & 旅行' };
    presets.set([recipe]);
    await fixture.whenStable();
    fixture.detectChanges();

    const pills = (fixture.nativeElement as HTMLElement).querySelector(
      '.workflow-empty-state-pill-group'
    );
    expect(pills?.textContent).toContain(recipe.nameKey);
    fixture.detectChanges();
    expect(storageService.loadPresetTemplates).toHaveBeenCalledOnce();
  });

  it('is greeted by Tia, or by the workflow icon without it', () => {
    const empty = fixture.nativeElement.querySelector('.workflow-empty-state') as HTMLElement;
    expect(empty.querySelector('app-mascot')).toBeNull();
    expect(empty.querySelector('.workflow-empty-state-icon-ring')).toBeTruthy();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    mascotShown.set(true);
    fixture.detectChanges();
    expect(empty.querySelector('app-mascot')).toBeTruthy();
    expect(empty.querySelector('.workflow-empty-state-icon-ring')).toBeNull();
    mascotShown.set(false);
    vi.unstubAllGlobals();
  });

  it('keeps manual workflow creation available when template loading fails', async () => {
    const error = new Error('recipe chunk unavailable');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(storageService.loadPresetTemplates).mockRejectedValueOnce(error);
    fixture.destroy();
    fixture = TestBed.createComponent(WorkflowWorkspaceComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();

    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith(
        '[WorkflowWorkspace] Failed to load preset templates:',
        error
      )
    );
    expect(fixture.nativeElement.querySelector('.workflow-empty-state')).toBeTruthy();
    component.createNewWorkflow();
    expect(stateService.currentWorkflow()).not.toBeNull();
    expect(storageService.saveWorkflow).toHaveBeenCalled();
  });

  it('renders empty state when no workflow is loaded', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.workflow-empty-state')).toBeTruthy();
    expect(el.querySelector('app-workflow-toolbar')).toBeNull();
    expect(el.querySelector('app-workflow-canvas')).toBeNull();
  });

  it('renders workspace layout with toolbar and canvas when workflow is loaded', () => {
    stateService.createNewWorkflow('Test Flow');
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.workflow-empty-state')).toBeNull();
    expect(el.querySelector('app-workflow-toolbar')).toBeTruthy();
    expect(el.querySelector('app-workflow-canvas')).toBeTruthy();
  });

  it('renders palette sidenav at start and inspector sidenav at end when workflow is loaded', () => {
    stateService.createNewWorkflow('Test Flow');
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const paletteSidenav = el.querySelector('mat-sidenav.palette-sidenav');
    const inspectorSidenav = el.querySelector('mat-sidenav.inspector-sidenav');

    expect(paletteSidenav).toBeTruthy();
    expect(paletteSidenav?.getAttribute('position')).toBe('start');
    expect(inspectorSidenav).toBeTruthy();
    expect(inspectorSidenav?.getAttribute('position')).toBe('end');
    expect(inspectorSidenav?.querySelector('app-workflow-inspector')).toBeTruthy();
  });

  it('toggles palette visibility', () => {
    expect(component.isPaletteOpen()).toBe(true);
    component.togglePalette();
    expect(component.isPaletteOpen()).toBe(false);
  });

  it('renders floating palette-open-trigger when palette is closed and clicking it opens palette', () => {
    stateService.createNewWorkflow('Test Flow');
    component.isPaletteOpen.set(false);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const trigger = el.querySelector('.palette-open-trigger') as HTMLButtonElement;
    expect(trigger).toBeTruthy();

    trigger.click();
    fixture.detectChanges();
    expect(component.isPaletteOpen()).toBe(true);
    expect(el.querySelector('.palette-open-trigger')).toBeNull();
  });

  it('toggles inspector visibility', () => {
    expect(component.isInspectorOpen()).toBe(true);
    component.toggleInspector();
    expect(component.isInspectorOpen()).toBe(false);
    component.toggleInspector();
    expect(component.isInspectorOpen()).toBe(true);
  });

  it('toggles the summary of the latest run', () => {
    stateService.createNewWorkflow('Test Flow');
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-workflow-run-summary')).toBeNull();

    component.toggleRun();
    fixture.detectChanges();
    expect(el.querySelector('app-workflow-run-summary')).toBeTruthy();

    component.toggleRun();
    fixture.detectChanges();
    expect(el.querySelector('app-workflow-run-summary')).toBeNull();
  });

  it('opens the summary when a run starts, and keeps the step that is selected', () => {
    stateService.createNewWorkflow('Test Flow');
    const node = stateService.addNode('manual', 'trigger', 'Start', 0, 0);
    stateService.selectNode(node.id, false);
    fixture.detectChanges();
    expect(component.isRunOpen()).toBe(false);

    executing.set(true);
    fixture.detectChanges();

    expect(component.isRunOpen()).toBe(true);
    expect(stateService.selectedNode()?.id).toBe(node.id);
  });

  it('renders floating inspector-open-trigger when inspector is closed and clicking it opens inspector', () => {
    stateService.createNewWorkflow('Test Flow');
    component.isInspectorOpen.set(false);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const trigger = el.querySelector('.inspector-open-trigger') as HTMLButtonElement;
    expect(trigger).toBeTruthy();

    trigger.click();
    fixture.detectChanges();
    expect(component.isInspectorOpen()).toBe(true);
    expect(el.querySelector('.inspector-open-trigger')).toBeNull();
  });

  it('does not render unsaved changes banner when workflow has no changes', () => {
    stateService.createNewWorkflow('Clean Flow');
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.workflow-unsaved-banner')).toBeNull();
  });

  it('renders floating unsaved changes banner when workflow is modified and saves on click', async () => {
    stateService.createNewWorkflow('Dirty Flow');
    fixture.detectChanges();

    // Modify workflow to make it dirty
    stateService.addNode('sync', 'task', 'New Task', 100, 100);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const banner = el.querySelector('.workflow-unsaved-banner') as HTMLElement;
    expect(banner).toBeTruthy();
    expect(banner.querySelector('.unsaved-indicator-dot')).toBeTruthy();
    expect(banner.querySelector('.unsaved-label')).toBeTruthy();

    const saveBtn = banner.querySelector('.unsaved-save-btn') as HTMLButtonElement;
    expect(saveBtn).toBeTruthy();

    // Click save button
    saveBtn.click();
    await new Promise(resolve => setTimeout(resolve, 50));
    fixture.detectChanges();

    expect(storageService.saveWorkflow).toHaveBeenCalled();
    expect(stateService.hasUnsavedChanges()).toBe(false);
  });

  it('handles Ctrl+S keyboard shortcut to save dirty workflow', () => {
    stateService.createNewWorkflow('Keyboard Flow');
    stateService.addNode('sync', 'task', 'New Task', 100, 100);
    fixture.detectChanges();

    const saveSpy = vi.spyOn(component, 'saveWorkflow');
    const event = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true });
    window.dispatchEvent(event);

    expect(saveSpy).toHaveBeenCalled();
  });

  it('handles Ctrl+Z keyboard shortcut to trigger undo when canUndo is true', () => {
    stateService.createNewWorkflow('Undo Flow');
    stateService.addNode('sync', 'task', 'New Task', 100, 100);
    fixture.detectChanges();

    const undoSpy = vi.spyOn(stateService, 'undo');
    const event = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, cancelable: true });
    window.dispatchEvent(event);

    expect(undoSpy).toHaveBeenCalled();
  });

  it('handles Ctrl+Y and Ctrl+Shift+Z keyboard shortcuts to trigger redo', () => {
    stateService.createNewWorkflow('Redo Flow');
    stateService.addNode('sync', 'task', 'New Task', 100, 100);
    stateService.undo();
    fixture.detectChanges();

    const redoSpy = vi.spyOn(stateService, 'redo');
    const ctrlYEvent = new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, cancelable: true });
    window.dispatchEvent(ctrlYEvent);
    expect(redoSpy).toHaveBeenCalledTimes(1);

    stateService.undo();
    fixture.detectChanges();

    const ctrlShiftZEvent = new KeyboardEvent('keydown', {
      key: 'Z',
      ctrlKey: true,
      shiftKey: true,
      cancelable: true,
    });
    window.dispatchEvent(ctrlShiftZEvent);
    expect(redoSpy).toHaveBeenCalledTimes(2);
  });

  it('does not trigger shortcuts when target is an input', () => {
    stateService.createNewWorkflow('Input Flow');
    stateService.addNode('sync', 'task', 'New Task', 100, 100);
    fixture.detectChanges();

    const undoSpy = vi.spyOn(stateService, 'undo');
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();

    const event = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, cancelable: true });
    input.dispatchEvent(event);

    expect(undoSpy).not.toHaveBeenCalled();
    input.remove();
  });

  it('shows error notification when saveWorkflow rejects', async () => {
    stateService.createNewWorkflow('Error Flow');
    stateService.addNode('sync', 'task', 'New Task', 100, 100);
    fixture.detectChanges();

    vi.spyOn(storageService, 'saveWorkflow').mockRejectedValueOnce(new Error('Save failed'));
    await component.saveWorkflow();

    expect(notificationService.showError).toHaveBeenCalled();
  });

  it('creates new workflow from empty state', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.workflow-empty-state')).toBeTruthy();

    component.createNewWorkflow();
    fixture.detectChanges();

    expect(stateService.currentWorkflow()).toBeTruthy();
    expect(el.querySelector('.workflow-empty-state')).toBeNull();
    expect(el.querySelector('app-workflow-toolbar')).toBeTruthy();
  });

  describe('getTemplateTone', () => {
    it('returns primary for backup category', () => {
      expect(component.getTemplateTone('backup')).toBe('primary');
    });

    it('returns orange for automation category', () => {
      expect(component.getTemplateTone('automation')).toBe('orange');
    });

    it('returns accent for sync category', () => {
      expect(component.getTemplateTone('sync')).toBe('accent');
    });

    it('returns purple for utility category', () => {
      expect(component.getTemplateTone('utility')).toBe('purple');
    });

    it('returns accent for unknown categories as fallback', () => {
      expect(component.getTemplateTone('custom')).toBe('accent');
    });
  });

  describe('Responsive & Mobile Sidenav Behavior', () => {
    it('initializes sidebarMode to side by default', () => {
      expect(component.sidebarMode()).toBe('side');
      expect(component.isSidebarOver()).toBe(false);
    });

    it('coordinates palette and inspector in over mode so only one opens at a time', () => {
      component.sidebarMode.set('over');
      expect(component.isSidebarOver()).toBe(true);

      // Open palette
      component.openPalette();
      expect(component.isPaletteOpen()).toBe(true);
      expect(component.isInspectorOpen()).toBe(false);

      // Open inspector -> closes palette
      component.openInspector();
      expect(component.isInspectorOpen()).toBe(true);
      expect(component.isPaletteOpen()).toBe(false);

      // Toggle palette back open -> closes inspector
      component.togglePalette();
      expect(component.isPaletteOpen()).toBe(true);
      expect(component.isInspectorOpen()).toBe(false);
    });

    it('closes palette on nodeAdded when in over mode', () => {
      component.sidebarMode.set('over');
      component.isPaletteOpen.set(true);

      component.onNodeAdded();
      expect(component.isPaletteOpen()).toBe(false);
    });

    it('does not close palette on nodeAdded when in side mode', () => {
      component.sidebarMode.set('side');
      component.isPaletteOpen.set(true);

      component.onNodeAdded();
      expect(component.isPaletteOpen()).toBe(true);
    });

    it('does not auto-open inspector in over mode when a node is selected or dragged', () => {
      stateService.createNewWorkflow('Mobile Select Test');
      const node = stateService.addNode('sync', 'task', 'Node 1', 10, 10);
      component.sidebarMode.set('over');
      component.isPaletteOpen.set(true);
      component.isInspectorOpen.set(false);

      stateService.selectNode(node.id);
      TestBed.tick();

      expect(component.isInspectorOpen()).toBe(false);
    });

    it('opens inspector when openInspector is explicitly triggered from canvas inspectNode', () => {
      component.sidebarMode.set('over');
      component.isPaletteOpen.set(true);
      component.isInspectorOpen.set(false);

      component.openInspector();

      expect(component.isInspectorOpen()).toBe(true);
      expect(component.isPaletteOpen()).toBe(false);
    });
  });

  it('offers to put jobs in a row while there is no workflow', () => {
    const openWizard = vi
      .spyOn(TestBed.inject(ModalService), 'openWizard')
      .mockReturnValue({} as never);
    fixture.detectChanges();
    const buttons = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
      '.workflow-empty-state-actions button'
    );
    buttons[1].click();
    expect(openWizard).toHaveBeenCalledExactlyOnceWith({ goal: 'chain' });
    const openTia = vi.spyOn(TestBed.inject(ModalService), 'openTia').mockImplementation(vi.fn());
    buttons[2].click();
    expect(openTia).toHaveBeenCalledOnce();
  });
});
