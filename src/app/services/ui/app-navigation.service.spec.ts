import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { AppTab, FlowSubMode, MainView, Remote, WorkflowDefinition } from '@app/types';
import { NautilusService, ShownFolder } from './nautilus.service';
import { FlowOverlayService } from './flow-overlay.service';
import { MainUiOverlayService } from './main-ui-overlay.service';
import { WorkflowStateService } from '../flow/workflow-state.service';
import { WorkflowStorageService } from '../flow/workflow-storage.service';
import { AppNavigationService } from './app-navigation.service';
import { MainNavigation, NavigationHistoryService } from './navigation-history.service';
import { UiStateService } from './state/ui-state.service';
import { QuickRunService } from '../flow/quick-run.service';
import { RemoteFacadeService } from '../facade/remote-facade.service';

const home: MainNavigation = {
  view: 'main_menu',
  tab: 'general',
  remote: null,
  quickRun: null,
  flowMode: 'quick_run',
  workflow: null,
};

/** Lets the overlay of a restored workspace finish loading. */
const flush = (): Promise<void> => new Promise(resolve => setTimeout(resolve));

describe('AppNavigationService', () => {
  const view = signal<MainView>('main_menu');
  const defaultView = signal<MainView>('main_menu');
  const tab = signal<AppTab>('general');
  const mode = signal<FlowSubMode>('quick_run');
  const remote = signal<Remote | null>(null);
  const quickRun = signal<string | null>(null);
  const openQuickRun = signal<{ remoteName: string } | null>(null);
  const remotes = signal<Remote[]>([]);
  let restored: Subject<{ main: MainNavigation }>;
  let service: AppNavigationService;
  const updateMain = vi.fn();
  const shownRemote = signal<string | null>(null);
  const shownFolder = signal<ShownFolder | null>(null);
  const workflows = signal<WorkflowDefinition[]>([]);
  const currentWorkflow = signal<WorkflowDefinition | null>(null);
  const nautilusOpen = signal(false);
  const flowOpen = signal(false);
  const history = {
    closeTopLayer: vi.fn(() => false),
    canGoBackInView: vi.fn(() => false),
    back: vi.fn(),
  };
  const loadWorkflow = vi.fn((workflow: WorkflowDefinition) => currentWorkflow.set(workflow));
  const chosen: WorkflowDefinition = {
    id: 'chosen',
    name: 'Chosen',
    showOnTray: false,
    nodes: [],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };

  beforeEach(() => {
    TestBed.resetTestingModule();
    view.set('main_menu');
    defaultView.set('main_menu');
    tab.set('general');
    mode.set('quick_run');
    remote.set(null);
    quickRun.set(null);
    openQuickRun.set(null);
    remotes.set([]);
    updateMain.mockClear();
    workflows.set([]);
    currentWorkflow.set(null);
    loadWorkflow.mockClear();
    nautilusOpen.set(false);
    flowOpen.set(false);
    history.closeTopLayer.mockReset().mockReturnValue(false);
    history.canGoBackInView.mockReset().mockReturnValue(false);
    history.back.mockReset();
    restored = new Subject();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: NautilusService,
          useValue: {
            shownRemote,
            shownFolder,
            isBrowserOverlayOpen: nautilusOpen,
            closeBrowserOverlay: vi.fn(),
            openBrowserOverlay: vi.fn(() => view.set('nautilus')),
          },
        },
        {
          provide: FlowOverlayService,
          useValue: {
            isOpen: flowOpen,
            closeOverlay: vi.fn(),
            openOverlay: vi.fn(() => view.set('flow')),
          },
        },
        {
          provide: MainUiOverlayService,
          useValue: {
            isOpen: signal(false),
            closeOverlay: vi.fn(),
            openOverlay: vi.fn(() => view.set('main_menu')),
          },
        },
        {
          provide: WorkflowStateService,
          useValue: { currentWorkflow, loadWorkflow },
        },
        { provide: WorkflowStorageService, useValue: { workflows } },
        {
          provide: NavigationHistoryService,
          useValue: { ...history, restored$: restored, updateMain, initialize: vi.fn() },
        },
        {
          provide: UiStateService,
          useValue: {
            selectedMainView: view,
            defaultView,
            activeWorkspace: view,
            currentTab: tab,
            selectedRemoteName: computed(() => remote()?.name ?? null),
            flowSubMode: mode,
            setMainView: view.set,
            setDefaultView: defaultView.set,
            setTab: tab.set,
            setSelectedRemote: remote.set,
            resetSelectedRemote: (): void => remote.set(null),
            setFlowSubMode: mode.set,
          },
        },
        {
          provide: QuickRunService,
          useValue: { selectedId: quickRun, selected: openQuickRun, select: quickRun.set },
        },
        {
          provide: RemoteFacadeService,
          useValue: {
            getRemote: (name: string): Remote | undefined => remotes().find(r => r.name === name),
          },
        },
      ],
    });
    service = TestBed.inject(AppNavigationService);
  });

  it('waits for initialization and captures a compound navigation as a single snapshot', () => {
    TestBed.tick();
    expect(updateMain).not.toHaveBeenCalled();
    service.initialize(null);
    TestBed.tick();
    updateMain.mockClear();
    view.set('flow');
    quickRun.set('qr-1');
    mode.set('quick_run');
    TestBed.tick();
    expect(updateMain).toHaveBeenCalledExactlyOnceWith({ ...home, view: 'flow', quickRun: 'qr-1' });
  });

  it('restores Main UI remote and tab, Quickrun selection, and Flow sub-mode', () => {
    const selected = { name: 'drive' } as Remote;
    remotes.set([selected]);
    service.initialize(null);
    restored.next({
      main: {
        ...home,
        view: 'flow',
        tab: 'operations',
        remote: 'drive',
        quickRun: 'qr-1',
        flowMode: 'builder',
      },
    });
    expect(view()).toBe('flow');
    expect(tab()).toBe('operations');
    expect(remote()).toBe(selected);
    expect(quickRun()).toBe('qr-1');
    expect(mode()).toBe('builder');
    restored.next({ main: home });
    expect(remote()).toBeNull();
    expect(quickRun()).toBeNull();
  });

  it('resolves a deep-linked remote when data arrives without losing its name', () => {
    service.initialize(null);
    restored.next({ main: { ...home, remote: 'late' } });
    TestBed.tick();
    expect(updateMain).toHaveBeenLastCalledWith({ ...home, remote: 'late' });
    const selected = { name: 'late' } as Remote;
    remotes.set([selected]);
    TestBed.tick();
    expect(remote()).toBe(selected);
    expect(updateMain).toHaveBeenLastCalledWith({ ...home, remote: 'late' });
  });
  it('does not let a delayed deep link overwrite a newer remote selection', () => {
    service.initialize(null);
    restored.next({ main: { ...home, remote: 'late' } });
    TestBed.tick();
    const selected = { name: 'chosen' } as Remote;
    remote.set(selected);
    remotes.set([selected, { name: 'late' } as Remote]);
    TestBed.tick();
    expect(remote()).toBe(selected);
    remote.set(null);
    TestBed.tick();
    expect(remote()).toBeNull();
    expect(updateMain).toHaveBeenLastCalledWith(home);
  });

  it('a user workflow selection supersedes an unresolved deep link', async () => {
    service.initialize(null);
    restored.next({ main: { ...home, view: 'flow', flowMode: 'builder', workflow: 'missing' } });
    await flush();
    TestBed.tick();
    const state = TestBed.inject(WorkflowStateService);
    state.currentWorkflow.set(chosen);
    workflows.set([{ ...chosen, id: 'missing' }]);
    TestBed.tick();
    expect(updateMain).toHaveBeenLastCalledWith(expect.objectContaining({ workflow: 'chosen' }));
    expect(loadWorkflow).not.toHaveBeenCalled();
    expect(currentWorkflow()).toBe(chosen);
    currentWorkflow.set(null);
    TestBed.tick();
    expect(loadWorkflow).not.toHaveBeenCalled();
    expect(updateMain).toHaveBeenLastCalledWith(expect.objectContaining({ workflow: null }));
  });

  it('waits for a deep-linked workflow after clearing the previous selection', async () => {
    service.initialize(null);
    currentWorkflow.set(chosen);
    restored.next({ main: { ...home, view: 'flow', flowMode: 'builder', workflow: 'late' } });
    await flush();
    TestBed.tick();
    expect(currentWorkflow()).toBeNull();
    expect(updateMain).toHaveBeenLastCalledWith(expect.objectContaining({ workflow: 'late' }));
    const late = { ...chosen, id: 'late' };
    workflows.set([late]);
    TestBed.tick();
    expect(loadWorkflow).toHaveBeenCalledExactlyOnceWith(late);
    expect(currentWorkflow()).toBe(late);
  });

  it('cancels a pending workflow when history restores an empty selection', async () => {
    service.initialize(null);
    restored.next({ main: { ...home, view: 'flow', workflow: 'late' } });
    await Promise.resolve();
    TestBed.tick();
    restored.next({ main: home });
    await Promise.resolve();
    workflows.set([{ ...chosen, id: 'late' }]);
    TestBed.tick();
    expect(loadWorkflow).not.toHaveBeenCalled();
    expect(currentWorkflow()).toBeNull();
    expect(updateMain).toHaveBeenLastCalledWith(home);
  });

  describe('openWorkspace', () => {
    const overlays = (): {
      nautilus: NautilusService;
      flow: FlowOverlayService;
      main: MainUiOverlayService;
    } => ({
      nautilus: TestBed.inject(NautilusService),
      flow: TestBed.inject(FlowOverlayService),
      main: TestBed.inject(MainUiOverlayService),
    });

    it('shows the base view by closing every overlay, whatever replaced the base before', async () => {
      defaultView.set('main_menu');
      view.set('flow');
      service.initialize(null);
      const { nautilus, flow, main } = overlays();

      await service.openWorkspace('main_menu');

      expect(nautilus.closeBrowserOverlay).toHaveBeenCalled();
      expect(flow.closeOverlay).toHaveBeenCalled();
      expect(main.closeOverlay).toHaveBeenCalled();
      expect(view()).toBe('main_menu');
    });

    it('opens any other workspace as an overlay and leaves the base view alone', async () => {
      defaultView.set('main_menu');
      service.initialize(null);
      const { flow } = overlays();
      const setMainView = vi.spyOn(TestBed.inject(UiStateService), 'setMainView');

      await service.openWorkspace('flow');

      expect(flow.openOverlay).toHaveBeenCalledOnce();
      expect(setMainView).not.toHaveBeenCalled();
    });

    it('keeps the old workspace visible until the requested overlay has loaded', async () => {
      service.initialize(null);
      let finish!: () => void;
      const loading = new Promise<void>(resolve => {
        finish = resolve;
      });
      const { nautilus, flow } = overlays();
      vi.spyOn(flow, 'openOverlay').mockReturnValue(loading);

      const opening = service.openWorkspace('flow');
      expect(nautilus.closeBrowserOverlay).not.toHaveBeenCalled();
      finish();
      await opening;

      expect(nautilus.closeBrowserOverlay).toHaveBeenCalledOnce();
      expect(flow.closeOverlay).not.toHaveBeenCalled();
    });

    it('lets the last request win when an earlier overlay finishes loading later', async () => {
      defaultView.set('main_menu');
      service.initialize(null);
      let finish!: () => void;
      const loading = new Promise<void>(resolve => {
        finish = resolve;
      });
      const { nautilus, flow } = overlays();
      vi.spyOn(nautilus, 'openBrowserOverlay').mockReturnValue(loading);

      const slow = service.openWorkspace('nautilus');
      await service.openWorkspace('flow');
      const closedForFlow = vi.mocked(flow.closeOverlay).mock.calls.length;
      finish();
      await slow;

      // The slow request must not close the Flow overlay the newer one opened.
      expect(flow.closeOverlay).toHaveBeenCalledTimes(closedForFlow);
    });

    it('treats the workspace a standalone window was opened for as its base view', async () => {
      defaultView.set('main_menu');
      service.initialize('flow');
      const { flow } = overlays();

      await service.openWorkspace('flow');

      expect(flow.openOverlay).not.toHaveBeenCalled();
      expect(flow.closeOverlay).toHaveBeenCalled();
    });
  });

  it.each(['nautilus', 'flow', 'main_menu'] as const)(
    'drops only the overlay of %s when that becomes the default view',
    target => {
      const nautilus = TestBed.inject(NautilusService);
      const flow = TestBed.inject(FlowOverlayService);
      const main = TestBed.inject(MainUiOverlayService);
      const close = {
        nautilus: nautilus.closeBrowserOverlay,
        flow: flow.closeOverlay,
        main_menu: main.closeOverlay,
      };

      service.changeDefaultView(target);

      expect(defaultView()).toBe(target);
      for (const [name, spy] of Object.entries(close)) {
        if (name === target) expect(spy).toHaveBeenCalledExactlyOnceWith(false);
        else expect(spy).not.toHaveBeenCalled();
      }
    }
  );

  it('leaves a workspace alone that history restores while it is shown', () => {
    service.initialize(null);
    view.set('nautilus');
    restored.next({ main: { ...home, view: 'nautilus' } });
    // Flow stays behind a file browser that was opened from it.
    expect(TestBed.inject(FlowOverlayService).closeOverlay).not.toHaveBeenCalled();
  });

  describe('the back button of a phone', () => {
    /** True when the app took the press, so Android does not put it in the background. */
    const press = (): boolean =>
      !window.dispatchEvent(new CustomEvent('android-back', { cancelable: true }));

    it('closes what is on top before anything else', () => {
      remote.set({ name: 'drive' } as Remote);
      history.closeTopLayer.mockReturnValue(true);
      expect(press()).toBe(true);
      expect(remote()).not.toBeNull();
    });

    it('goes from a remote to the overview and then to the background', () => {
      remote.set({ name: 'drive' } as Remote);
      expect(press()).toBe(true);
      expect(remote()).toBeNull();
      expect(press()).toBe(false);
      expect(history.back).not.toHaveBeenCalled();
    });

    it('leaves the folders of the file browser, then the file browser', () => {
      const nautilus = TestBed.inject(NautilusService);
      view.set('nautilus');
      nautilusOpen.set(true);
      history.canGoBackInView.mockReturnValue(true);
      expect(press()).toBe(true);
      expect(history.back).toHaveBeenCalledOnce();
      expect(nautilus.closeBrowserOverlay).not.toHaveBeenCalled();
      history.canGoBackInView.mockReturnValue(false);
      expect(press()).toBe(true);
      expect(nautilus.closeBrowserOverlay).toHaveBeenCalledOnce();
    });

    it('leaves an open Quick Run, then Flow; the workflow builder at once', () => {
      const flow = TestBed.inject(FlowOverlayService);
      view.set('flow');
      flowOpen.set(true);
      quickRun.set('qr-1');
      expect(press()).toBe(true);
      expect(quickRun()).toBeNull();
      expect(press()).toBe(true);
      expect(flow.closeOverlay).toHaveBeenCalledOnce();

      mode.set('builder');
      quickRun.set('qr-1');
      expect(press()).toBe(true);
      expect(flow.closeOverlay).toHaveBeenCalledTimes(2);
    });
  });

  it('knows the remote on the screen of each workspace', () => {
    expect(service.remoteHere()).toBeNull();
    remote.set({ name: 'drive' } as Remote);
    shownRemote.set('nas');
    expect(service.remoteHere()).toBe('drive');
    view.set('nautilus');
    expect(service.remoteHere()).toBe('nas');
    view.set('flow');
    expect(service.remoteHere()).toBe('drive');
    openQuickRun.set({ remoteName: 'box' });
    expect(service.remoteHere()).toBe('box');
    mode.set('builder');
    expect(service.remoteHere()).toBeNull();
  });

  it('knows the open folder only in the file browser', () => {
    shownFolder.set({ localPath: '/home/me/Projects' });
    expect(service.folderHere()).toBeNull();
    view.set('nautilus');
    expect(service.folderHere()).toEqual({ localPath: '/home/me/Projects' });
  });

  it('tells the wizard about the remote and the workflow of the place', () => {
    remote.set({ name: 'drive' } as Remote);
    expect(service.wizardContext()).toEqual({ remoteName: 'drive' });
    view.set('flow');
    mode.set('builder');
    expect(service.wizardContext()).toEqual({ workflow: 'new' });
    currentWorkflow.set(chosen);
    expect(service.wizardContext()).toEqual({ workflow: 'open' });
  });
});
