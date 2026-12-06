import { NavigationHistoryService } from '../navigation-history.service';
import { inject, Injectable, signal, computed, effect, type Signal } from '@angular/core';
import { platform } from '@tauri-apps/plugin-os';
import {
  AppTab,
  Remote,
  APP_TABS,
  MainView,
  CardDisplayMode,
  FlowSubMode,
  PrimaryActionType,
} from '@app/types';
import { isServerMode } from 'src/app/services/infrastructure/platform/api-client.service';
import { WindowService } from 'src/app/services/ui/window.service';
import { LocalStorageService } from './local-storage.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';

/** Shape each sidebar-owning component passes to registerMobileSidebar. */
export interface MobileSidebarRegistration {
  /** View identifier so the service knows which registration is topmost. */
  view: MainView;
  /** Signal that is `true` when the sidebar drawer uses 'over' mode (mobile). */
  isOver: Signal<boolean>;
  /** Signal that is `true` when the sidebar drawer is open. */
  isOpen: Signal<boolean>;
  close: () => void;
}

/** Configuration and callbacks for active layout editing mode */
export interface LayoutEditContext {
  /** Identifier of the active overview (e.g. 'general', 'mount', 'quick_run') */
  overviewId: string;
  /** Optional callback to reset layout to default */
  onReset?: () => void;
  /** Whether this overview supports toggling compact/detailed card mode */
  hasViewToggle?: boolean;
}

/**
 * Service for managing UI state with focus on viewport settings
 */
/** The profile of a remote to open: its operation decides the tab's operation, its name the card. */
export interface ProfileRequest {
  readonly remoteName: string;
  readonly operationType: PrimaryActionType;
  readonly profile: string;
}

@Injectable({
  providedIn: 'root',
})
export class UiStateService {
  private readonly navigationHistory = inject(NavigationHistoryService);
  private readonly sidebarHistory = new Map<MainView, () => void>();
  private windowService = inject(WindowService);
  private localStorage = inject(LocalStorageService);
  private appSettingsService = inject(AppSettingsService);

  public isMaximized = this.windowService.isMaximized;
  public readonly platform: string;

  private readonly _currentTab = signal<AppTab>(this.getInitialTab());
  public readonly currentTab = this._currentTab.asReadonly();

  private readonly _profileRequest = signal<ProfileRequest | null>(null);
  /** A profile some other part of the app wants the remote's page to open; taken once. */
  readonly profileRequest = this._profileRequest.asReadonly();

  private readonly _flowSubMode = signal<FlowSubMode>(
    this.localStorage.get<string>('ui.flowActiveSubMode', 'quick_run') === 'builder'
      ? 'builder'
      : 'quick_run'
  );
  readonly flowSubMode = this._flowSubMode.asReadonly();

  setFlowSubMode(mode: FlowSubMode): void {
    this._flowSubMode.set(mode);
    this.localStorage.set('ui.flowActiveSubMode', mode);
  }

  // JSON Editor mode state
  private readonly _showJsonMode = signal<boolean>(
    this.localStorage.get<boolean>('ui.showJsonMode', false)
  );
  public readonly showJsonMode = this._showJsonMode.asReadonly();

  // Layout editing state
  private readonly _activeEditContext = signal<LayoutEditContext | null>(null);
  public readonly activeEditContext = this._activeEditContext.asReadonly();
  public readonly isEditingLayout = computed(() => this._activeEditContext() !== null);

  // Card display mode centrally synchronized with settings
  public readonly cardDisplayMode = computed<CardDisplayMode>(() => {
    const val = this.appSettingsService.options()?.['runtime.dashboard_card_variant']
      ?.value as CardDisplayMode;
    return val || 'compact';
  });

  // Tray feature availability centrally synchronized with platform and settings
  public readonly isTrayAvailable = this.appSettingsService.isTrayAvailable;

  // Selected remote: its name only, so a remote that went away is not shown from a stale copy.
  // `RemoteFacadeService.selectedRemote` is the remote itself, when it still exists.
  private readonly _selectedRemoteName = signal<string | null>(null);
  public readonly selectedRemoteName = this._selectedRemoteName.asReadonly();

  // Main view state ('main_menu' | 'nautilus' | 'flow')
  private readonly _defaultView = signal<MainView>('main_menu');
  public readonly defaultView = this._defaultView.asReadonly();

  private readonly _selectedMainView = signal<MainView>('main_menu');
  public readonly selectedMainView = this._selectedMainView.asReadonly();

  // Mobile Sidebar registrations
  private readonly _mobileSidebarRegistrations = signal<Map<MainView, MobileSidebarRegistration>>(
    new Map()
  );

  private readonly overlaySignals = signal<{
    mainOverlay: Signal<boolean>;
    flowOverlay: Signal<boolean>;
    nautilusOverlay: Signal<boolean>;
  } | null>(null);

  readonly activeWorkspace = computed((): MainView => {
    const overlays = this.overlaySignals();
    if (overlays?.nautilusOverlay()) return 'nautilus';
    if (overlays?.flowOverlay()) return 'flow';
    if (overlays?.mainOverlay()) return 'main_menu';
    return this.selectedMainView();
  });

  setOverlaySignals(signals: NonNullable<ReturnType<typeof this.overlaySignals>>): void {
    this.overlaySignals.set(signals);
  }

  readonly mobileSidebarOpen = computed(() => {
    const registrations = this._mobileSidebarRegistrations();
    const topView = this.activeWorkspace();
    const reg = registrations.get(topView);
    if (!reg) return false;
    return reg.isOver() && reg.isOpen();
  });

  private getInitialTab(): AppTab {
    const stored = this.localStorage.get<string>('ui.currentTab', 'general');
    if (APP_TABS.includes(stored as AppTab)) {
      return stored as AppTab;
    }
    if (stored === 'sync') {
      return 'operations';
    }
    return 'general';
  }

  /**
   * Register a sidebar-owning component so the mobile-sidebar computation
   * can track its drawer state. Call from the component constructor.
   */
  registerMobileSidebar(reg: MobileSidebarRegistration): void {
    this._mobileSidebarRegistrations.update(m => {
      const next = new Map(m);
      next.set(reg.view, reg);
      return next;
    });
  }

  /**
   * Unregister when the component is destroyed. Call from `destroyRef.onDestroy`.
   */
  unregisterMobileSidebar(view: MainView): void {
    this.sidebarHistory.get(view)?.();
    this.sidebarHistory.delete(view);
    this._mobileSidebarRegistrations.update(m => {
      const next = new Map(m);
      next.delete(view);
      return next;
    });
  }

  // Viewport settings configuration
  private viewportSettings = {
    maximized: {
      radii: {
        app: '0px',
      },
    },
    default: {
      radii: {
        app: '16px',
      },
    },
  };

  constructor() {
    this.platform = this.initializePlatform();

    effect(() => {
      for (const [view, sidebar] of this._mobileSidebarRegistrations()) {
        if (sidebar.isOver() && sidebar.isOpen()) {
          if (!this.sidebarHistory.has(view)) {
            this.sidebarHistory.set(
              view,
              this.navigationHistory.openLayer(sidebar.close, { preserveNavigationOnClose: true })
            );
          }
        } else {
          this.sidebarHistory.get(view)?.();
          this.sidebarHistory.delete(view);
        }
      }
    });

    effect(() => {
      this.applyViewportSettings(this.windowService.isMaximized());
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Escape' && this.isEditingLayout()) {
          this.endLayoutEdit();
        }
      });
    }
  }

  private initializePlatform(): string {
    if (isServerMode()) {
      return 'web';
    }
    try {
      return platform();
    } catch (error) {
      console.warn('Failed to detect platform, falling back to linux:', error);
      return 'linux';
    }
  }

  // === Layout Editing Management ===
  isEditingOverview(overviewId: string): boolean {
    return this._activeEditContext()?.overviewId === overviewId;
  }

  toggleLayoutEdit(context: LayoutEditContext): void {
    if (this._activeEditContext()?.overviewId === context.overviewId) {
      this.endLayoutEdit();
    } else {
      this._activeEditContext.set(context);
    }
  }

  endLayoutEdit(): void {
    this._activeEditContext.set(null);
  }

  resetLayout(): void {
    this._activeEditContext()?.onReset?.();
  }

  toggleCardDisplayMode(): void {
    const next: CardDisplayMode = this.cardDisplayMode() === 'compact' ? 'detailed' : 'compact';
    void this.appSettingsService.saveSetting('runtime', 'dashboard_card_variant', next);
  }

  // === Main View Management ===
  setDefaultView(view: MainView): void {
    this.endLayoutEdit();
    this._defaultView.set(view);
    this._selectedMainView.set(view);
  }

  setMainView(view: MainView): void {
    if (view !== this._selectedMainView()) {
      for (const [key, sidebar] of this._mobileSidebarRegistrations()) {
        sidebar.close();
        this.sidebarHistory.get(key)?.();
      }
      this.sidebarHistory.clear();
    }
    this.endLayoutEdit();
    this._selectedMainView.set(view);
  }

  // === Tab Management ===
  setTab(tab: AppTab): void {
    this.endLayoutEdit();
    this._currentTab.set(tab);
    this.localStorage.set('ui.currentTab', tab);
  }

  // === JSON Editor Mode ===
  setShowJsonMode(value: boolean): void {
    this._showJsonMode.set(value);
    this.localStorage.set('ui.showJsonMode', value);
  }

  toggleShowJsonMode(): void {
    this.setShowJsonMode(!this._showJsonMode());
  }

  // === Remote Selection ===
  setSelectedRemote(remote: Pick<Remote, 'name'> | null): void {
    this._selectedRemoteName.set(remote?.name ?? null);
  }

  requestProfile(request: ProfileRequest): void {
    this._profileRequest.set(request);
  }

  clearProfileRequest(): void {
    this._profileRequest.set(null);
  }

  resetSelectedRemote(): void {
    this._selectedRemoteName.set(null);
  }

  // === Viewport Management ===

  private applyViewportSettings(isMaximized: boolean): void {
    const shouldBeMaximized = this.platform === 'macos' || this.platform === 'web' || isMaximized;
    const settings = shouldBeMaximized
      ? this.viewportSettings.maximized
      : this.viewportSettings.default;

    document.documentElement.style.setProperty('--app-border-radius', settings.radii.app);
  }
}
