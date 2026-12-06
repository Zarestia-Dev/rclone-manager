import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideTranslateService } from '@ngx-translate/core';
import { SidebarComponent } from './sidebar.component';
import { IconService } from 'src/app/services/ui/icon.service';
import { RemoteStatusService } from 'src/app/services/remote/remote-status.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { QuickRunService } from 'src/app/services/flow/quick-run.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { WorkflowStateService } from 'src/app/services/flow/workflow-state.service';
import { WorkflowEngineService } from 'src/app/services/flow/workflow-engine.service';
import { WorkflowDefinition } from 'src/app/flow/workflow/types/workflow.types';
import { QuickRun, Remote } from '@app/types';
import { axeViolations } from 'src/testing/axe';

describe('SidebarComponent', () => {
  let fixture: ComponentFixture<SidebarComponent>;
  let component: SidebarComponent;

  const mockWorkflows = signal<WorkflowDefinition[]>([
    {
      id: 'wf-1',
      name: 'Backup Workflow',
      description: 'Daily backup job',
      nodes: [
        {
          id: 'node-1',
          type: 'cron',
          category: 'trigger',
          title: 'Daily Schedule',
          x: 0,
          y: 0,
          inputs: [],
          outputs: [],
          config: { cronExpression: '0 0 * * *' },
        },
        {
          id: 'node-2',
          type: 'sync',
          category: 'task',
          title: 'Sync Files',
          x: 100,
          y: 100,
          inputs: [],
          outputs: [],
          config: {},
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    },
    {
      id: 'wf-2',
      name: 'Watch Workflow',
      nodes: [
        {
          id: 'node-w',
          type: 'watcher',
          category: 'trigger',
          title: 'Folder Watcher',
          x: 0,
          y: 0,
          inputs: [],
          outputs: [],
          config: {},
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    },
  ]);

  const mockQuickRuns = signal<QuickRun[]>([
    {
      id: 'qr-1',
      name: 'Quick Sync',
      remoteName: 'my-drive',
      operationType: 'sync',
      config: {
        rclone: { srcFs: 'local:', dstFs: 'drive:' },
        app: {
          autoStart: false,
          cronEnabled: false,
          cronExpression: '',
          watchEnabled: false,
        },
      },
    },
  ]);

  const mockSelectedQuickRunId = signal<string | null>(null);
  const mockCurrentWorkflow = signal<WorkflowDefinition | null>(null);
  const mockRunningIds = signal<ReadonlySet<string>>(new Set());
  const mockOpenWorkflow = vi.fn();
  const mockSelectedRemoteName = signal<string | null>(null);
  const mockSetSelectedRemote = vi.fn();
  const mockSelectQuickRun = vi.fn();

  beforeEach(async () => {
    mockSelectedQuickRunId.set(null);
    mockCurrentWorkflow.set(null);
    mockRunningIds.set(new Set());
    mockOpenWorkflow.mockClear().mockResolvedValue(true);
    mockSelectedRemoteName.set(null);
    mockSetSelectedRemote.mockClear();
    mockSelectQuickRun.mockClear();

    await TestBed.configureTestingModule({
      imports: [SidebarComponent],
      providers: [
        provideTranslateService(),
        {
          provide: IconService,
          useValue: {
            getIconName: (): string => 'folder',
          },
        },
        {
          provide: RemoteStatusService,
          useValue: {
            getMountProfileCount: (): number => 0,
            getSyncProfileCount: (): number => 0,
            getActiveSyncOperationType: (): string => 'sync',
            getActiveSyncOperationIcon: (): string => 'sync',
            getServeProfileCount: (): number => 0,
            getMountTooltip: (): string => 'Not mounted',
            getSyncOperationsTooltip: (): string => 'Available',
            getServeTooltip: (): string => 'Serving',
          },
        },
        {
          provide: UiStateService,
          useValue: {
            selectedRemoteName: mockSelectedRemoteName,
            setSelectedRemote: mockSetSelectedRemote,
          },
        },
        {
          provide: RemoteFacadeService,
          useValue: {
            loading: signal(false),
            hiddenRemoteNames: signal([]),
          },
        },
        {
          provide: QuickRunService,
          useValue: {
            quickRuns: mockQuickRuns,
            selectedId: mockSelectedQuickRunId,
            runningIds: signal(new Set<string>()),
            isLoading: signal(false),
            select: mockSelectQuickRun,
          },
        },
        {
          provide: WorkflowStorageService,
          useValue: {
            workflows: mockWorkflows,
            isLoading: signal(false),
            openWorkflow: mockOpenWorkflow,
          },
        },
        {
          provide: WorkflowStateService,
          useValue: {
            currentWorkflow: mockCurrentWorkflow,
            currentWorkflowId: computed(() => mockCurrentWorkflow()?.id),
          },
        },
        {
          provide: WorkflowEngineService,
          useValue: {
            isRunning: (id: string): boolean => mockRunningIds().has(id),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SidebarComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('mode', 'flow');
    fixture.detectChanges();
  });

  it('initializes and computes hasAny as true when workflows or quick runs exist', () => {
    expect(component.hasAny()).toBe(true);
    expect(component.filteredWorkflows().length).toBe(2);
    expect(component.filteredQuickRuns().length).toBe(1);
  });

  it('filters workflows based on search term', () => {
    component.onSearchTextChange('backup');
    expect(component.filteredWorkflows().length).toBe(1);
    expect(component.filteredWorkflows()[0].name).toBe('Backup Workflow');

    component.onSearchTextChange('watcher');
    expect(component.filteredWorkflows().length).toBe(1);
    expect(component.filteredWorkflows()[0].name).toBe('Watch Workflow');

    component.onSearchTextChange('nonexistent');
    expect(component.filteredWorkflows().length).toBe(0);
  });

  it('selects workflow and emits events', async () => {
    const wf = mockWorkflows()[0];
    const wfSpy = vi.fn();
    const itemSpy = vi.fn();
    component.workflowSelected.subscribe(wfSpy);
    component.itemSelected.subscribe(itemSpy);

    await component.selectWorkflow(wf);

    expect(mockOpenWorkflow).toHaveBeenCalledWith(wf);
    expect(wfSpy).toHaveBeenCalledWith(wf);
    expect(itemSpy).toHaveBeenCalled();
  });

  it('stays on the current workflow when the user keeps its unsaved changes', async () => {
    mockOpenWorkflow.mockResolvedValue(false);
    const wfSpy = vi.fn();
    const itemSpy = vi.fn();
    component.workflowSelected.subscribe(wfSpy);
    component.itemSelected.subscribe(itemSpy);

    await component.selectWorkflow(mockWorkflows()[0]);

    expect(wfSpy).not.toHaveBeenCalled();
    expect(itemSpy).not.toHaveBeenCalled();
  });

  it('detects watcher node properly with hasWatcherNode', () => {
    expect(component.hasWatcherNode(mockWorkflows()[0])).toBe(false);
    expect(component.hasWatcherNode(mockWorkflows()[1])).toBe(true);
  });

  it('returns trigger summary with getWorkflowTriggerSummary', () => {
    expect(component.getWorkflowTriggerSummary(mockWorkflows()[0])).toBe('0 0 * * *');
    expect(component.getWorkflowTriggerSummary(mockWorkflows()[1])).toBe('Folder Watcher');
  });

  it('returns trigger tooltip with getWorkflowTriggerTooltip', () => {
    expect(component.getWorkflowTriggerTooltip(mockWorkflows()[0])).toContain('0 0 * * *');
    expect(component.getWorkflowTriggerTooltip(mockWorkflows()[1])).toBe('Folder Watcher');

    const manualWf: WorkflowDefinition = {
      id: 'wf-m',
      name: 'Manual Flow',
      nodes: [
        {
          id: 'node-m',
          type: 'manual',
          category: 'trigger',
          title: 'Manual Trigger',
          x: 0,
          y: 0,
          inputs: [],
          outputs: [],
          config: {},
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    };
    expect(component.getWorkflowTriggerTooltip(manualWf)).toBeTruthy();
  });

  it('detects cron node properly with getWorkflowCron and hasCronNode', () => {
    expect(component.hasCronNode(mockWorkflows()[0])).toBe(true);
    expect(component.getWorkflowCron(mockWorkflows()[0])).toBe('0 0 * * *');

    const wfWithCronNodeOnly: WorkflowDefinition = {
      id: 'wf-cron-only',
      name: 'Cron Only Flow',
      nodes: [
        {
          id: 'node-cron',
          type: 'cron',
          category: 'trigger',
          title: 'Cron Node',
          x: 0,
          y: 0,
          inputs: [],
          outputs: [],
          config: { cronExpression: '0 3 * * *' },
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    };
    expect(component.hasCronNode(wfWithCronNodeOnly)).toBe(true);
    expect(component.getWorkflowCron(wfWithCronNodeOnly)).toBe('0 3 * * *');
  });

  it('detects autostart workflow properly with hasAutoStartNode', () => {
    const wfDefault = mockWorkflows()[0];
    expect(component.hasAutoStartNode(wfDefault)).toBe(false);

    const wfWithAppStartNode: WorkflowDefinition = {
      id: 'wf-app-start',
      name: 'App Start Flow',
      nodes: [
        {
          id: 'node-start',
          type: 'app_start',
          category: 'trigger',
          title: 'On App Launch',
          x: 0,
          y: 0,
          inputs: [],
          outputs: [],
          config: { delaySeconds: 5 },
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    };
    expect(component.hasAutoStartNode(wfWithAppStartNode)).toBe(true);
  });

  it('returns correct workflow trigger icon via getWorkflowTriggerIcon', () => {
    expect(component.getWorkflowTriggerIcon(mockWorkflows()[0])).toBe('clock');
    expect(component.getWorkflowTriggerIcon(mockWorkflows()[1])).toBe('sync');

    const wfManual: WorkflowDefinition = {
      id: 'wf-manual',
      name: 'Manual Flow',
      nodes: [
        {
          id: 'node-m',
          type: 'manual',
          category: 'trigger',
          title: 'Manual Trigger',
          x: 0,
          y: 0,
          inputs: [],
          outputs: [],
          config: {},
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      showOnTray: false,
    };
    expect(component.getWorkflowTriggerIcon(wfManual)).toBe('play');
  });

  it('renders flow section headers and marks active section based on flowSubMode', () => {
    fixture.componentRef.setInput('flowSubMode', 'quick_run');
    fixture.detectChanges();

    const headers = fixture.nativeElement.querySelectorAll('.flow-section-header');
    expect(headers.length).toBe(2);
    expect(headers[0].classList.contains('active-section')).toBe(true);
    expect(headers[1].classList.contains('active-section')).toBe(false);

    fixture.componentRef.setInput('flowSubMode', 'builder');
    fixture.detectChanges();

    expect(headers[0].classList.contains('active-section')).toBe(false);
    expect(headers[1].classList.contains('active-section')).toBe(true);
  });

  it('distinguishes panel selection mutually exclusively based on flowSubMode', () => {
    // Both services have an active/loaded entity
    mockSelectedQuickRunId.set('qr-1');
    mockCurrentWorkflow.set(mockWorkflows()[0]); // id: 'wf-1'

    // When flowSubMode is 'quick_run', ONLY quick run is selected
    fixture.componentRef.setInput('flowSubMode', 'quick_run');
    fixture.detectChanges();

    expect(component.isQuickRunSelected('qr-1')).toBe(true);
    expect(component.isWorkflowSelected('wf-1')).toBe(false);

    const cards = fixture.nativeElement.querySelectorAll('.sidebar-card');
    // First card is quick run 'qr-1'
    expect(cards[0].classList.contains('selected')).toBe(true);
    // Second card is workflow 'wf-1'
    expect(cards[1].classList.contains('selected')).toBe(false);

    // When switching to 'builder' (workflow), ONLY workflow is selected
    fixture.componentRef.setInput('flowSubMode', 'builder');
    fixture.detectChanges();

    expect(component.isQuickRunSelected('qr-1')).toBe(false);
    expect(component.isWorkflowSelected('wf-1')).toBe(true);

    expect(cards[0].classList.contains('selected')).toBe(false);
    expect(cards[1].classList.contains('selected')).toBe(true);
  });

  describe('keyboard and assistive tech', () => {
    const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
    const mainActions = (): HTMLButtonElement[] => [
      ...el().querySelectorAll<HTMLButtonElement>('.sidebar-card > button.card-primary-action'),
    ];
    const names = (): (string | null)[] => mainActions().map(b => b.getAttribute('aria-label'));
    const current = (): (string | null)[] =>
      mainActions()
        .filter(b => b.getAttribute('aria-current') === 'true')
        .map(b => b.getAttribute('aria-label'));

    const remote = (name: string, mounted = false): Remote =>
      ({
        name,
        type: 'drive',
        status: {
          mount: mounted ? { active: true, activeProfiles: { default: true } } : undefined,
          serve: { active: false },
        },
      }) as unknown as Remote;

    describe('remotes', () => {
      beforeEach(() => {
        fixture.componentRef.setInput('mode', 'remotes');
        fixture.componentRef.setInput('remotes', [remote('gdrive', true), remote('photos')]);
        fixture.detectChanges();
      });

      it('gives every remote card a keyboard-reachable main action named after it', () => {
        expect(names()).toEqual(['gdrive', 'photos']);
        expect(mainActions().every(b => b.type === 'button' && b.tabIndex === 0)).toBe(true);
      });

      it('puts the sidebar title and the remote names under the page heading', () => {
        const levels = [...el().querySelectorAll('h1, h2, h3, h4, h5, h6')].map(h => h.tagName);
        expect(levels).toEqual(['H2', 'H3', 'H3']);
      });

      it('selects the remote when its main action is activated', () => {
        mainActions()[1].click();

        expect(mockSetSelectedRemote).toHaveBeenCalledWith(
          expect.objectContaining({ name: 'photos' })
        );
      });

      it('marks only the selected remote as current', () => {
        expect(current()).toEqual([]);

        mockSelectedRemoteName.set('photos');
        fixture.detectChanges();
        expect(current()).toEqual(['photos']);
      });

      it('names each status dot after the state it shows', () => {
        const dots = [...el().querySelectorAll<HTMLElement>('.sidebar-card .status-dot')];
        const first = dots.filter(
          d => d.closest('.sidebar-card') === el().querySelector('.sidebar-card')
        );

        expect(first.map(d => [d.getAttribute('role'), d.getAttribute('aria-label')])).toEqual([
          ['img', 'sidebar.aria.mountStatus: Not mounted'],
          ['img', 'sidebar.aria.syncStatus: Available'],
        ]);
      });

      it('has no axe violations', async () => {
        mockSelectedRemoteName.set('gdrive');
        fixture.detectChanges();
        expect(await axeViolations(el())).toEqual([]);
      });
    });

    describe('flow', () => {
      it('gives every Quick Run and workflow card a main action named after it', () => {
        expect(names()).toEqual(['Quick Sync', 'Backup Workflow', 'Watch Workflow']);
      });

      it('selects the Quick Run or workflow when its main action is activated', async () => {
        mainActions()[0].click();
        expect(mockSelectQuickRun).toHaveBeenCalledWith('qr-1');

        mainActions()[2].click();
        await fixture.whenStable();
        expect(mockOpenWorkflow).toHaveBeenCalledWith(mockWorkflows()[1]);
      });

      it('marks the selected Quick Run or workflow as current, following the sub-mode', () => {
        mockSelectedQuickRunId.set('qr-1');
        mockCurrentWorkflow.set(mockWorkflows()[0]);
        fixture.componentRef.setInput('flowSubMode', 'quick_run');
        fixture.detectChanges();
        expect(current()).toEqual(['Quick Sync']);

        fixture.componentRef.setInput('flowSubMode', 'builder');
        fixture.detectChanges();
        expect(current()).toEqual(['Backup Workflow']);
      });

      it('exposes the schedule, watcher and running badges to screen readers', () => {
        mockRunningIds.set(new Set(['wf-1']));
        fixture.detectChanges();

        const cards = [...el().querySelectorAll<HTMLElement>('.sidebar-card')];
        const badges = (card: HTMLElement): (string | null)[] =>
          [...card.querySelectorAll<HTMLElement>('.status-indicators > *')]
            .filter(b => b.getAttribute('aria-hidden') !== 'true')
            .map(b => b.getAttribute('aria-label'));

        expect(badges(cards[1])).toEqual([
          component.getWorkflowTriggerTooltip(mockWorkflows()[0]),
          'flow.workflow.status.running',
        ]);
        expect(badges(cards[2])).toEqual(['flow.quickRun.badges.watcher']);
      });

      it('has no axe violations', async () => {
        mockSelectedQuickRunId.set('qr-1');
        fixture.detectChanges();
        expect(await axeViolations(el())).toEqual([]);
      });
    });
  });
});
