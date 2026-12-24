import { TestBed } from '@angular/core/testing';
import { NavigationDispatcherService } from './navigation-dispatcher.service';
import { UiStateService } from './state/ui-state.service';
import { AppNavigationService } from './app-navigation.service';
import { RemoteFacadeService } from '../facade/remote-facade.service';
import { PathService } from '../infrastructure/platform/path.service';
import { QuickRunService } from '../flow/quick-run.service';
import { WorkflowStorageService } from '../flow/workflow-storage.service';
import { Remote, ServeListItem, MountedRemote, Automation, QuickRun, Starter } from '@app/types';
import { WorkflowDefinition } from '../../flow/workflow/types/workflow.types';
import { vi, describe, beforeEach, it, expect } from 'vitest';

describe('NavigationDispatcherService', () => {
  let service: NavigationDispatcherService;
  let mockUiStateService: {
    setFlowSubMode: ReturnType<typeof vi.fn>;
    setTab: ReturnType<typeof vi.fn>;
    setSelectedRemote: ReturnType<typeof vi.fn>;
    requestProfile: ReturnType<typeof vi.fn>;
  };
  let mockNavigation: { openWorkspace: ReturnType<typeof vi.fn> };
  let mockRemoteFacade: { getRemote: ReturnType<typeof vi.fn> };
  let mockPathService: { getRemoteNameFromFs: ReturnType<typeof vi.fn> };
  let mockQuickRunService: {
    quickRuns: ReturnType<typeof vi.fn>;
    select: ReturnType<typeof vi.fn>;
  };
  let mockWorkflowStorageService: {
    workflows: ReturnType<typeof vi.fn>;
    openWorkflow: ReturnType<typeof vi.fn>;
  };

  const mockRemote = {
    name: 'test-remote',
    type: 'drive',
  } as unknown as Remote;

  const mockQuickRun = {
    id: 'qr-1',
    name: 'Sync Drive',
    backendName: 'Local',
    remoteName: 'test-remote',
    operationType: 'sync',
    sourcePaths: ['/local'],
    destinationPaths: ['test-remote:/backup'],
    createdAt: '2026-01-01',
  } as unknown as QuickRun;

  const mockWorkflow = {
    id: 'wf-1',
    name: 'Nightly Sync',
    nodes: [],
    edges: [],
  } as unknown as WorkflowDefinition;

  beforeEach((): void => {
    mockUiStateService = {
      setFlowSubMode: vi.fn(),
      setTab: vi.fn(),
      setSelectedRemote: vi.fn(),
      requestProfile: vi.fn(),
    };
    mockNavigation = { openWorkspace: vi.fn().mockResolvedValue(undefined) };
    mockRemoteFacade = {
      getRemote: vi.fn((name: string) => (name === mockRemote.name ? mockRemote : undefined)),
    };
    mockPathService = {
      getRemoteNameFromFs: vi.fn(),
    };
    mockQuickRunService = {
      quickRuns: vi.fn().mockReturnValue([mockQuickRun]),
      select: vi.fn(),
    };
    mockWorkflowStorageService = {
      workflows: vi.fn().mockReturnValue([mockWorkflow]),
      openWorkflow: vi.fn().mockResolvedValue(true),
    };

    TestBed.configureTestingModule({
      providers: [
        NavigationDispatcherService,
        { provide: UiStateService, useValue: mockUiStateService },
        { provide: AppNavigationService, useValue: mockNavigation },
        { provide: RemoteFacadeService, useValue: mockRemoteFacade },
        { provide: PathService, useValue: mockPathService },
        { provide: QuickRunService, useValue: mockQuickRunService },
        { provide: WorkflowStorageService, useValue: mockWorkflowStorageService },
      ],
    });

    service = TestBed.inject(NavigationDispatcherService);
  });

  it('should be created', (): void => {
    expect(service).toBeTruthy();
  });

  it('shows a workspace through the shared navigation and never replaces the base view', () => {
    service.navigateToQuickRun('qr-1');
    service.navigateToRemote(mockRemote.name, 'mount');
    expect(mockNavigation.openWorkspace.mock.calls).toEqual([['flow'], ['main_menu']]);
    expect(mockUiStateService).not.toHaveProperty('setMainView');
  });

  it('reports a workspace that could not be opened instead of failing the click', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockNavigation.openWorkspace.mockRejectedValue(new Error('chunk failed'));
    service.navigateToQuickRun('qr-1');
    await Promise.resolve();
    await Promise.resolve();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  describe('navigateToWorkflow', () => {
    it('loads a workflow by its ID', () => {
      service.navigateToWorkflow('wf-1');
      expect(mockNavigation.openWorkspace).toHaveBeenCalledWith('flow');
      expect(mockUiStateService.setFlowSubMode).toHaveBeenCalledWith('builder');
      expect(mockWorkflowStorageService.openWorkflow).toHaveBeenCalledWith(mockWorkflow);
    });

    it('does not take another workflow for one that has the same name', () => {
      mockWorkflowStorageService.workflows.mockReturnValue([
        { ...mockWorkflow, id: 'wf-2' },
        mockWorkflow,
      ]);
      service.navigateToWorkflow('wf-1');
      expect(mockWorkflowStorageService.openWorkflow).toHaveBeenCalledWith(mockWorkflow);
    });

    it('opens the builder without replacing the canvas when no workflow matches', () => {
      service.navigateToWorkflow('missing');
      expect(mockNavigation.openWorkspace).toHaveBeenCalledWith('flow');
      expect(mockUiStateService.setFlowSubMode).toHaveBeenCalledWith('builder');
      expect(mockWorkflowStorageService.openWorkflow).not.toHaveBeenCalled();
    });
  });

  describe('navigateToRemote', () => {
    it.each(['operations', 'mount', 'serve'] as const)('selects the %s tab', tab => {
      service.navigateToRemote(mockRemote.name, tab);
      expect(mockNavigation.openWorkspace).toHaveBeenCalledWith('main_menu');
      expect(mockUiStateService.setTab).toHaveBeenCalledWith(tab);
      expect(mockUiStateService.setSelectedRemote).toHaveBeenCalledWith(mockRemote);
    });

    it('asks the remote page to open a profile before it selects the remote', () => {
      service.navigateToRemote(mockRemote.name, 'operations', {
        operationType: 'bisync',
        name: 'Notes',
      });
      expect(mockUiStateService.requestProfile).toHaveBeenCalledWith({
        remoteName: 'test-remote',
        operationType: 'bisync',
        profile: 'Notes',
      });
      expect(mockUiStateService.requestProfile.mock.invocationCallOrder[0]).toBeLessThan(
        mockUiStateService.setSelectedRemote.mock.invocationCallOrder[0]
      );
    });

    it('asks for no profile when none is given', () => {
      service.navigateToRemote(mockRemote.name, 'mount');
      expect(mockUiStateService.requestProfile).not.toHaveBeenCalled();
    });

    it('does not ask for a profile of a remote it cannot open', () => {
      service.navigateToRemote('missing', 'mount', { operationType: 'mount', name: 'X' });
      expect(mockUiStateService.requestProfile).not.toHaveBeenCalled();
    });

    it.each(['', 'missing'])('keeps the current view when remote %s is unavailable', name => {
      service.navigateToRemote(name);
      expect(mockNavigation.openWorkspace).not.toHaveBeenCalled();
      expect(mockUiStateService.setTab).not.toHaveBeenCalled();
      expect(mockUiStateService.setSelectedRemote).not.toHaveBeenCalled();
    });
  });

  describe('navigateToServe', () => {
    it('should navigate to serve tab when remote is found from fs', (): void => {
      mockPathService.getRemoteNameFromFs.mockReturnValue('test-remote');
      const serve: ServeListItem = {
        id: 'serve-1',
        addr: 'localhost:8080',
        params: { fs: 'test-remote:path', type: 'http' },
      };

      service.navigateToServe(serve);

      expect(mockNavigation.openWorkspace).toHaveBeenCalledWith('main_menu');
      expect(mockUiStateService.setTab).toHaveBeenCalledWith('serve');
      expect(mockUiStateService.setSelectedRemote).toHaveBeenCalledWith(mockRemote);
    });
  });

  describe('navigateToOwner', () => {
    const mountWith = (starter?: MountedRemote['starter']): MountedRemote => ({
      fs: 'test-remote:path',
      mount_point: '/mnt/test',
      starter,
    });

    it('should navigate to the mount tab of the remote', (): void => {
      mockPathService.getRemoteNameFromFs.mockReturnValue('test-remote');

      service.navigateToOwner(mountWith({ kind: 'profile', name: 'work' }), 'test-remote', 'mount');

      expect(mockNavigation.openWorkspace).toHaveBeenCalledWith('main_menu');
      expect(mockUiStateService.setTab).toHaveBeenCalledWith('mount');
      expect(mockUiStateService.setSelectedRemote).toHaveBeenCalledWith(mockRemote);
    });

    it('opens the profile that started the mount, or none when no profile did', (): void => {
      service.navigateToOwner(mountWith({ kind: 'profile', name: 'work' }), 'test-remote', 'mount');
      expect(mockUiStateService.requestProfile).toHaveBeenCalledWith({
        remoteName: 'test-remote',
        operationType: 'mount',
        profile: 'work',
      });

      mockUiStateService.requestProfile.mockClear();
      service.navigateToOwner(mountWith(), 'test-remote', 'mount');
      expect(mockUiStateService.requestProfile).not.toHaveBeenCalled();
    });

    it('should navigate to the Quick Run that started the mount', (): void => {
      service.navigateToOwner(
        mountWith({ kind: 'quick_run', id: 'qr-1', name: 'Sync Drive' }),
        'test-remote',
        'mount'
      );

      expect(mockNavigation.openWorkspace).toHaveBeenCalledWith('flow');
      expect(mockQuickRunService.select).toHaveBeenCalledWith('qr-1');
      expect(mockUiStateService.setTab).not.toHaveBeenCalled();
    });

    it('should do nothing when the remote is unknown', (): void => {
      mockPathService.getRemoteNameFromFs.mockReturnValue('gone');
      mockRemoteFacade.getRemote.mockReturnValue(undefined);

      service.navigateToOwner(mountWith(), 'test-remote', 'mount');

      expect(mockUiStateService.setSelectedRemote).not.toHaveBeenCalled();
    });
  });

  describe('serves and mounts started by a Quick Run or a workflow', () => {
    const quickRun: Starter = { kind: 'quick_run', id: 'qr-1', name: 'Sync Drive' };
    const workflow: Starter = {
      kind: 'workflow',
      workflowId: 'wf-1',
      workflowName: 'Nightly Sync',
      nodeId: 'n1',
      ancestors: [],
    };
    const serve = (starter: ServeListItem['starter']): ServeListItem => ({
      id: 'serve-1',
      addr: 'localhost:8080',
      starter,
      params: { fs: 'test-remote:path', type: 'http' },
    });
    const mount = (starter: MountedRemote['starter']): MountedRemote => ({
      fs: 'test-remote:path',
      mount_point: '/mnt/test',
      starter,
    });

    beforeEach((): void => {
      mockPathService.getRemoteNameFromFs.mockReturnValue('test-remote');
    });

    it.each([
      ['serve', (): void => service.navigateToServe(serve(quickRun))],
      ['mount', (): void => service.navigateToOwner(mount(quickRun), 'test-remote', 'mount')],
    ])('opens the Quick Run of a %s even when its remote is known', (_name, navigate) => {
      navigate();
      expect(mockQuickRunService.select).toHaveBeenCalledWith('qr-1');
      expect(mockUiStateService.setTab).not.toHaveBeenCalled();
    });

    it.each([
      ['serve', (): void => service.navigateToServe(serve(workflow))],
      ['mount', (): void => service.navigateToOwner(mount(workflow), 'test-remote', 'mount')],
    ])('opens the workflow of a %s even when its remote is known', (_name, navigate) => {
      navigate();
      expect(mockUiStateService.setFlowSubMode).toHaveBeenCalledWith('builder');
      expect(mockWorkflowStorageService.openWorkflow).toHaveBeenCalledWith(mockWorkflow);
      expect(mockUiStateService.setTab).not.toHaveBeenCalled();
    });

    it('opens the workflow, not the Quick Run, of work a workflow node started through one', () => {
      const throughQuickRun: Starter = {
        ...quickRun,
        workflow: { workflowId: 'wf-1', workflowName: 'Nightly Sync', nodeId: 'n1', ancestors: [] },
      };
      service.navigateToServe(serve(throughQuickRun));
      expect(mockWorkflowStorageService.openWorkflow).toHaveBeenCalledWith(mockWorkflow);
      expect(mockQuickRunService.select).not.toHaveBeenCalled();
    });

    it('stays on the remote for a serve started by one of its profiles', () => {
      service.navigateToServe(serve({ kind: 'profile', name: 'work' }));
      expect(mockUiStateService.setTab).toHaveBeenCalledWith('serve');
      expect(mockQuickRunService.select).not.toHaveBeenCalled();
    });
  });

  describe('navigateToAutomation', () => {
    it('should navigate to operations tab for remote automation', (): void => {
      const automation = {
        id: 'auto-1',
        automationType: 'sync',
        remoteName: 'test-remote',
        profileName: 'default',
        status: 'enabled',
        backendName: 'Local',
        args: {
          srcPaths: ['/src'],
          dstPaths: ['/dst'],
          remoteName: 'test-remote',
          profileName: 'default',
        },
        createdAt: '2026-01-01',
        runCount: 0,
        successCount: 0,
        failureCount: 0,
        stoppedCount: 0,
      } as unknown as Automation;

      service.navigateToAutomation(automation);

      expect(mockNavigation.openWorkspace).toHaveBeenCalledWith('main_menu');
      expect(mockUiStateService.setTab).toHaveBeenCalledWith('operations');
      expect(mockUiStateService.setSelectedRemote).toHaveBeenCalledWith(mockRemote);
      expect(mockUiStateService.requestProfile).toHaveBeenCalledWith({
        remoteName: 'test-remote',
        operationType: 'sync',
        profile: 'default',
      });
    });

    it.each(['mount', 'serve'] as const)(
      'should open the %s tab for its automation, not operations',
      (type): void => {
        const automation = {
          id: 'auto-2',
          automationType: type,
          remoteName: 'test-remote',
          profileName: 'default',
          args: { source: 'dashboard', srcPaths: [], dstPaths: [] },
        } as unknown as Automation;

        service.navigateToAutomation(automation);

        expect(mockUiStateService.setTab).toHaveBeenCalledWith(type);
        expect(mockUiStateService.requestProfile).toHaveBeenCalledWith({
          remoteName: 'test-remote',
          operationType: type,
          profile: 'default',
        });
      }
    );

    it('should navigate to flow and load workflow when automation source is flow', (): void => {
      const automation = {
        id: 'wf-1',
        automationType: 'sync',
        remoteName: 'Workflow',
        profileName: 'Nightly Sync',
        status: 'enabled',
        backendName: 'Local',
        args: {
          source: 'workflow',
          srcPaths: ['Nightly Sync'],
          dstPaths: [],
          remoteName: 'Workflow',
          profileName: 'Nightly Sync',
        },
      } as unknown as Automation;

      service.navigateToAutomation(automation);

      expect(mockNavigation.openWorkspace).toHaveBeenCalledWith('flow');
      expect(mockUiStateService.setFlowSubMode).toHaveBeenCalledWith('builder');
      expect(mockWorkflowStorageService.openWorkflow).toHaveBeenCalledWith(mockWorkflow);
    });

    it('should open the Quick Run by id, not the remote it works on', (): void => {
      const automation = {
        id: 'qr-1',
        automationType: 'sync',
        remoteName: 'test-remote',
        profileName: 'Renamed Since',
        args: { source: 'quickrun', srcPaths: [], dstPaths: [] },
        status: 'enabled',
        backendName: 'Local',
        createdAt: '2026-01-01',
        runCount: 0,
        successCount: 0,
        failureCount: 0,
        stoppedCount: 0,
      } as unknown as Automation;

      service.navigateToAutomation(automation);

      expect(mockNavigation.openWorkspace).toHaveBeenCalledWith('flow');
      expect(mockUiStateService.setFlowSubMode).toHaveBeenCalledWith('quick_run');
      expect(mockQuickRunService.select).toHaveBeenCalledWith('qr-1');
    });
  });

  describe('navigateToQuickRun', () => {
    it('should set main view to flow, set flow sub-mode to quick_run, and select quick run', (): void => {
      service.navigateToQuickRun('qr-1');

      expect(mockNavigation.openWorkspace).toHaveBeenCalledWith('flow');
      expect(mockUiStateService.setFlowSubMode).toHaveBeenCalledWith('quick_run');
      expect(mockQuickRunService.select).toHaveBeenCalledWith('qr-1');
    });
  });

  describe('navigateToServe without a remote', () => {
    const serveWith = (starter: ServeListItem['starter']): ServeListItem => ({
      id: 'serve-2',
      addr: 'localhost:8080',
      starter,
      params: { fs: 'remote:path', type: 'http' },
    });

    it('should navigate to the Quick Run that started the serve', (): void => {
      mockPathService.getRemoteNameFromFs.mockReturnValue(null);

      service.navigateToServe(serveWith({ kind: 'quick_run', id: 'qr-1', name: 'Sync Drive' }));

      expect(mockNavigation.openWorkspace).toHaveBeenCalledWith('flow');
      expect(mockUiStateService.setFlowSubMode).toHaveBeenCalledWith('quick_run');
      expect(mockQuickRunService.select).toHaveBeenCalledWith('qr-1');
    });

    it('should not treat a profile as a Quick Run of the same name', (): void => {
      mockPathService.getRemoteNameFromFs.mockReturnValue(null);

      service.navigateToServe(serveWith({ kind: 'profile', name: 'Sync Drive' }));

      expect(mockQuickRunService.select).not.toHaveBeenCalled();
    });
  });

  it('shows the builder of workflows', async () => {
    await service.openBuilder();
    expect(mockUiStateService.setFlowSubMode).toHaveBeenCalledExactlyOnceWith('builder');
    expect(mockNavigation.openWorkspace).toHaveBeenCalledExactlyOnceWith('flow');
  });
});
