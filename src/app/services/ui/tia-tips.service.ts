import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { AppTab, MainView, OPERATION_REGISTRY } from '@app/types';
import {
  getShortcutsForContext,
  ShortcutContext,
} from 'src/app/shared/models/shortcut-definitions';
import { getGoal, isChainable, WizardGoalId } from 'src/app/shared/utils/wizard.util';
import { AlertService } from '../alerts/alert.service';
import { RemoteFacadeService } from '../facade/remote-facade.service';
import { QuickRunService } from '../flow/quick-run.service';
import { WorkflowStateService } from '../flow/workflow-state.service';
import { WorkflowStorageService } from '../flow/workflow-storage.service';
import { isMobile, isServerMode } from '../infrastructure/platform/api-client.service';
import { BackendService } from '../infrastructure/system/backend.service';
import { AutomationService } from '../operations/automation.service';
import { UserTemplateService } from '../remote/user-template.service';
import { VaultService } from '../security/vault.service';
import { AppSettingsService, MascotTalk } from '../settings/app-settings.service';
import { AppNavigationService } from './app-navigation.service';
import { GuideStep, TiaGuideService } from './tia-guide.service';
import { ModalService } from './modal.service';
import { NautilusService } from './nautilus.service';
import { NavigationDispatcherService } from './navigation-dispatcher.service';
import { NotificationService } from './notification.service';
import { LocalStorageService } from './state/local-storage.service';
import { UiStateService } from './state/ui-state.service';

/** Where the user is: a tab of the main menu, the Quick Runs or the preferences. */
export type TipPlace = AppTab | 'quick_run' | 'settings';

/** Something Tia can tell, with the button that leads there. */
export interface TiaTip {
  readonly id: string;
  /** Translation key and its parameters. */
  readonly text: string;
  readonly params?: Record<string, unknown>;
  /** A second line, already translated. */
  readonly reason?: string;
  readonly icon: string;
  /** Translation key of the button: the name of the place it opens. */
  readonly action: string;
  readonly open: () => unknown;
  /** Where it is about what is on the screen; anywhere without it. */
  readonly places?: readonly TipPlace[];
  /** What Tia points at there. */
  readonly guide?: GuideStep;
  /** The preference it is about, by its translated name. */
  readonly setting?: string;
}

const SPEED_SETTING = 'core.bandwidth_limit';
const SEEN_KEY = 'tia.seenTips';
const LAST_DAY_KEY = 'tia.lastTipDay';
const LAST_SETTINGS_DAY_KEY = 'tia.lastSettingsTipDay';
/** Long enough to read where Tia can be brought back. */
const HIDDEN_MESSAGE_MS = 10000;

const fits = ({ places }: TiaTip, place: TipPlace | null): boolean =>
  !!place && (!places || places.includes(place));

/**
 * What Tia has to tell. A tip is about something the user has not set up yet, read from the live
 * stores, so it goes away once it is done. By itself Tia tells at most one new tip a day, and only
 * one that fits the place the user is in; the preferences have one of their own.
 */
@Injectable({ providedIn: 'root' })
export class TiaTipsService {
  private readonly translate = inject(TranslateService);
  private readonly settings = inject(AppSettingsService);
  private readonly storage = inject(LocalStorageService);
  private readonly remotes = inject(RemoteFacadeService);
  private readonly quickRuns = inject(QuickRunService);
  private readonly workflows = inject(WorkflowStorageService);
  private readonly canvas = inject(WorkflowStateService);
  private readonly automations = inject(AutomationService);
  private readonly alerts = inject(AlertService);
  private readonly templates = inject(UserTemplateService);
  private readonly vault = inject(VaultService);
  private readonly backend = inject(BackendService);
  private readonly modal = inject(ModalService);
  private readonly nautilus = inject(NautilusService);
  private readonly navigation = inject(AppNavigationService);
  private readonly dispatcher = inject(NavigationDispatcherService);
  private readonly ui = inject(UiStateService);
  private readonly notifications = inject(NotificationService);
  private readonly guide = inject(TiaGuideService);

  /** The tips that fit this setup, the most useful first. */
  readonly tips = computed<readonly TiaTip[]>(() => {
    const remotes = this.remotes.orderedVisibleRemotes();
    if (!remotes.length) return [];

    // About the remote the user is looking at, if it can be.
    const here = this.navigation.remoteHere();
    const remote = remotes.find(({ name }) => name === here) ?? remotes[0];
    const profiles = this.profiles();
    const jobs = profiles.filter(({ isSyncType }) => isSyncType);
    const profile = jobs.find(job => job.remote.name === here) ?? jobs[0];
    // A copy deletes nothing, so nobody has to try it out.
    const tryOut = jobs.find(({ type }) => type === 'sync' || type === 'bisync');
    /** What a profile or a Quick Run does already. */
    const used = new Set<string>([
      ...profiles.map(({ type }) => type),
      ...this.quickRuns.quickRuns().map(({ operationType }) => operationType),
    ]);
    const automated = this.automations.automations().length > 0;
    const sharing = [remote, ...remotes].find(({ features }) => features?.PublicLink);
    const phone = isMobile();
    // The browser of a server shows neither this computer's folders nor its other programs.
    const app = !isServerMode();
    const startSetting = phone ? 'general.start_on_boot' : 'general.start_on_startup';

    const setting = this.settings.options()?.[startSetting];
    const speed = this.settings.options()?.[SPEED_SETTING];

    const tips: (Omit<TiaTip, 'text'> | false | undefined)[] = [
      {
        id: 'search',
        reason: this.keys('main', 'app.openTia'),
        icon: 'search',
        action: 'modals.tia.title',
        open: () => this.modal.openTia(),
      },
      !used.size && {
        id: 'setUp',
        params: { remote: remote.name },
        icon: 'wand',
        action: 'modals.tia.tips.start',
        open: () => this.modal.openWizard({ remoteName: remote.name }),
      },
      {
        id: 'write',
        params: {
          example: this.translate.instant('modals.tia.plan.examples.backup', {
            remote: remote.name,
          }),
        },
        icon: 'message',
        action: 'modals.tia.plan.write',
        open: () => this.modal.openTia(),
      },
      app &&
        automated &&
        setting?.value === false && {
          id: 'startup',
          places: ['general', 'settings'],
          icon: 'power-off',
          action: 'titlebar.menu.preferences',
          setting: setting.metadata?.label && this.translate.instant(setting.metadata.label),
          open: () => this.openSetting(startSetting),
        },
      sharing && {
        id: 'link',
        places: ['general'],
        params: {
          remote: sharing.name,
          action: this.translate.instant('nautilus.contextMenu.copyPublicLink'),
        },
        icon: 'folder-open',
        action: 'overviews.remoteCard.browse',
        // A phone has no right button.
        guide: phone
          ? undefined
          : this.mark('app-nautilus-view-pane [data-item-key]', 'link', {
              action: 'nautilus.contextMenu.copyPublicLink',
            }),
        open: () => this.nautilus.newNautilusWindow(sharing.name, null),
      },
      profile &&
        !automated && {
          id: 'automation',
          places: ['general', 'operations'],
          params: { profile: profile.name },
          icon: 'clock',
          action: 'detailShared.settings.edit',
          guide: this.mark('[data-tia="schedule"]', 'schedule'),
          open: () =>
            this.modal.openRemoteConfig({
              remoteName: profile.remote.name,
              remoteType: profile.remote.type,
              editTarget: profile.type,
              targetProfile: profile.name,
            }),
        },
      app &&
        used.size > 0 &&
        !used.has('mount') &&
        this.goalTip(phone ? 'filesApp' : 'drive', ['general', 'mount'], 'access', remote.name),
      tryOut && {
        id: 'dryRun',
        places: ['operations'],
        params: {
          profile: tryOut.name,
          action: this.translate.instant('dashboard.appDetail.dryRun'),
        },
        icon: 'eye',
        action: 'modals.tia.plan.exists.open',
        guide: this.mark('[data-tia="try-run"]', 'flow.dryRun'),
        open: () =>
          this.dispatcher.navigateToRemote(tryOut.remote.name, 'operations', {
            operationType: tryOut.type,
            name: tryOut.name,
          }),
      },
      this.alerts.actions().every(({ kind }) => kind === 'os_toast') && {
        id: 'alerts',
        places: ['general', 'operations', 'quick_run'],
        icon: 'bell',
        action: 'alerts.title',
        guide: this.mark('[data-tia="new-alert-action"]', 'alerts', { rules: 'alerts.rules' }),
        open: () => this.modal.openAlerts({ tab: 'actions' }),
      },
      (used.has('copy') || used.has('sync')) &&
        !used.has('check') &&
        this.goalTip('compare', ['operations'], 'explore', (profile?.remote ?? remote).name),
      used.size > 0 &&
        !used.has('bisync') &&
        this.goalTip('devices', ['operations'], 'devices', remote.name),
      used.size > 0 && !used.has('serve') && this.goalTip('tv', ['serve'], 'share', remote.name),
      app &&
        phone && {
          id: 'share',
          places: ['general'],
          icon: 'folder-open',
          action: 'overviews.remoteCard.browse',
          open: () => this.nautilus.newNautilusWindow(remote.name, null),
        },
      !phone &&
        remotes.length > 1 && {
          id: 'split',
          places: ['general'],
          params: {
            menu: this.translate.instant('nautilus.view.viewOptions'),
            action: this.translate.instant('nautilus.contextMenu.toggleSplit'),
          },
          reason: this.keys('nautilus', 'nautilus.toggleSplit'),
          icon: 'folder-open',
          action: 'titlebar.menu.fileBrowser',
          guide: this.mark('[data-tia="view-options"]', 'split', {
            action: 'nautilus.contextMenu.toggleSplit',
          }),
          open: () => this.nautilus.newNautilusWindow(remote.name, null),
        },
      app &&
        !phone && {
          id: 'sendTo',
          places: ['general'],
          params: { action: this.translate.instant('nautilus.contextMenu.addToSendTo') },
          icon: 'folder-open',
          action: 'titlebar.menu.fileBrowser',
          guide: this.mark('[data-tia="path-options"]', 'sendTo', {
            action: 'nautilus.contextMenu.addToSendTo',
          }),
          open: () => this.nautilus.newNautilusWindow(remote.name, null),
        },
      jobs.length + this.quickRuns.quickRuns().filter(isChainable).length > 1 &&
        !this.workflows.workflows().length &&
        this.goalTip('flow', ['operations', 'quick_run'], 'chain', remote.name),
      jobs.length > 0 &&
        speed?.value === '' && {
          id: 'speed',
          places: ['operations', 'settings'],
          icon: 'tune',
          action: 'titlebar.menu.preferences',
          setting: speed.metadata?.label && this.translate.instant(speed.metadata.label),
          open: () => this.openSetting(SPEED_SETTING),
        },
      profiles.length > 1 &&
        !this.templates.userTemplates().length && {
          id: 'templates',
          places: ['operations', 'mount', 'serve'],
          icon: 'note-sticky',
          action: 'titlebar.menu.templateManager',
          open: () => this.modal.openTemplateManager({ mode: 'manage' }),
        },
      !this.remotes.orderedRemotes().some(({ type }) => type === 'crypt') && {
        id: 'crypt',
        places: ['general'],
        icon: 'crypt',
        action: 'modals.remoteConfig.title.add',
        guide: this.mark('[data-option="remote"]', 'crypt'),
        open: () => this.modal.openRemoteConfig({ remoteType: 'crypt' }),
      },
      // Nothing runs by itself while the vault is locked, so it is no advice for an automation.
      !automated &&
        !this.vault.isVaultEnabled() && {
          id: 'vault',
          places: ['general', 'settings'],
          icon: 'lock',
          action: 'titlebar.menu.vault',
          open: () => this.modal.openVault(),
        },
      {
        id: 'backup',
        places: ['general', 'settings'],
        icon: 'export',
        action: 'titlebar.menu.export',
        open: () => this.modal.openExport(),
      },
      this.backend.backends().length === 1 && {
        id: 'backends',
        places: ['general', 'settings'],
        icon: 'server',
        action: 'modals.backend.title',
        open: () => this.modal.openBackend(),
      },
    ];
    return tips.filter(tip => !!tip).map(tip => ({ ...tip, text: `modals.tia.tips.${tip.id}` }));
  });

  private readonly profiles = computed(() =>
    this.remotes.orderedRemotes().flatMap(remote =>
      OPERATION_REGISTRY.flatMap(({ key: type, isSyncType }) =>
        (remote.status[type].configuredProfiles ?? []).map(name => ({
          remote,
          type,
          isSyncType,
          name,
        }))
      )
    )
  );

  readonly seen = signal<ReadonlySet<string>>(new Set(this.storage.get<string[]>(SEEN_KEY, [])));
  /** The tip told last; it stays known after the balloon closes, so the next one follows it. */
  private readonly currentId = signal<string | null>(null);
  /** By itself, for the place it fits; or because the user asked, wherever they go. */
  private readonly telling = signal<'offered' | 'asked' | null>(null);
  private readonly happy = signal(false);

  /** Where the user is among the places Tia has a corner in; null in the others. */
  readonly place = computed<TipPlace | null>(() => {
    switch (this.ui.activeWorkspace()) {
      case 'main_menu':
        return this.ui.currentTab();
      case 'flow':
        return this.ui.flowSubMode() === 'quick_run' ? 'quick_run' : null;
      case 'nautilus':
        return null;
    }
  });

  /** The workspace on the screen, if there is something in it to show around. */
  readonly tourPlace = computed<MainView | null>(() => {
    const workspace = this.ui.activeWorkspace();
    switch (workspace) {
      case 'main_menu':
        return this.remotes.orderedVisibleRemotes().length ? workspace : null;
      case 'flow':
        return this.ui.flowSubMode() === 'builder' && this.canvas.currentWorkflow()
          ? workspace
          : null;
      case 'nautilus':
        return workspace;
    }
  });

  /** The tip in the balloon. One that was offered waits while the user is where it does not fit. */
  readonly current = computed(() => {
    const telling = this.telling();
    const tip = telling && this.tips().find(({ id }) => id === this.currentId());
    return tip && (telling === 'asked' || fits(tip, this.place())) ? tip : null;
  });
  /** A tip was followed, or the first remote was added; until Tia tells something again. */
  readonly pleased = this.happy.asReadonly();

  constructor() {
    // Whoever opened the search once needs no tip about it.
    effect(() => {
      if (this.modal.isTiaOpen()) untracked(() => this.markSeen('search'));
    });
    // The first time in the file browser or on the canvas, Tia shows what is where.
    effect(() => {
      const place = this.tourPlace();
      if (!place || place === 'main_menu' || !this.tipsOn() || !this.isNew(place)) return;
      if (this.seen().has(`tour:${place}`) || this.guide.steps().length) return;
      untracked(() => {
        this.markSeen(`tour:${place}`);
        this.guide.tour(place);
      });
    });
    let before: number | null = null;
    effect(() => {
      if (this.remotes.loading()) return;
      const count = this.remotes.orderedRemotes().length;
      if (before === 0 && count === 1) this.happy.set(true);
      before = count;
    });
  }

  /** Tells a new tip that fits the place, unless tips are off or one was told today. */
  offer(): void {
    const tip = this.newTip(LAST_DAY_KEY, this.place());
    if (tip) this.tell(tip, 'offered');
  }

  /** A new tip about the preferences, for Tia to tell in them; one a day like the others. */
  offerInSettings(): TiaTip | null {
    return this.newTip(LAST_SETTINGS_DAY_KEY, 'settings', true);
  }

  private newTip(dayKey: string, place: TipPlace | null, only = false): TiaTip | null {
    const today = new Date().toDateString();
    if (!this.tipsOn() || this.storage.get(dayKey, '') === today) return null;
    const tip = this.tips().find(
      candidate =>
        !this.seen().has(candidate.id) && fits(candidate, place) && (!only || !!candidate.places)
    );
    if (tip) this.storage.set(dayKey, today);
    return tip ?? null;
  }

  /** The tip after this one: a new one that fits the place if there is any, otherwise round. */
  next(): void {
    this.dismiss();
    const tips = this.tips();
    const after = tips.findIndex(({ id }) => id === this.currentId()) + 1;
    const others = [...tips.slice(after), ...tips.slice(0, after)];
    const fresh = others.filter(({ id }) => !this.seen().has(id));
    const tip = fresh.find(candidate => fits(candidate, this.place())) ?? fresh[0] ?? others[0];
    if (tip) this.tell(tip, 'asked');
  }

  /** Goes where the tip leads. */
  follow(tip: TiaTip): void {
    this.dismiss();
    this.markSeen(tip.id);
    this.happy.set(true);
    if (tip.guide) this.guide.show(tip.guide);
    void tip.open();
  }

  dismiss(): void {
    const tip = this.current();
    if (tip) this.markSeen(tip.id);
    this.telling.set(null);
  }

  /** Tia tells less by itself from now on. */
  quieten(talk: 'problems' | 'nothing'): void {
    this.dismiss();
    void this.save('mascot_talk', talk);
  }

  async hideMascot(): Promise<void> {
    this.dismiss();
    if (!(await this.save('show_mascot', false))) return;
    // Tia is the one who would tell where it went.
    this.notifications.showInfo(
      this.translate.instant('modals.tia.tips.hidden'),
      this.translate.instant('common.ok'),
      HIDDEN_MESSAGE_MS
    );
  }

  openTiaSettings(): void {
    this.modal.openPreferences(undefined, this.translate.instant('modals.preferences.tiaGroup'));
  }

  private tell(tip: TiaTip, why: 'offered' | 'asked'): void {
    this.happy.set(false);
    this.currentId.set(tip.id);
    this.telling.set(why);
  }

  /** The tip is not told again by itself. */
  markSeen(id: string): void {
    if (this.seen().has(id)) return;
    this.seen.update(seen => new Set(seen).add(id));
    this.storage.set(SEEN_KEY, [...this.seen()]);
  }

  /** Whoever has set up more than one of its kind knows the place without being shown. */
  private isNew(place: 'nautilus' | 'flow'): boolean {
    return place === 'flow'
      ? this.workflows.workflows().length < 2
      : !this.remotes.loading() && this.remotes.orderedRemotes().length < 2;
  }

  /** What to point at after a tip; the parameters are names in the app, by their keys. */
  private mark(target: string, key: string, names: Record<string, string> = {}): GuideStep {
    const params = Object.fromEntries(
      Object.entries(names).map(([name, label]) => [name, this.translate.instant(label)])
    );
    return { target, text: this.translate.instant(`modals.tia.guide.${key}`, params) };
  }

  /** Something the wizard sets up. */
  private goalTip(
    id: string,
    places: readonly TipPlace[],
    goal: WizardGoalId,
    remoteName: string
  ): Omit<TiaTip, 'text'> {
    return {
      id,
      places,
      icon: getGoal(goal).icon,
      action: 'modals.tia.tips.start',
      open: () => this.modal.openWizard({ goal, remoteName }),
    };
  }

  private openSetting(key: string): void {
    const label = this.settings.options()?.[key]?.metadata?.label;
    this.modal.openPreferences(undefined, label && this.translate.instant(label));
  }

  /** The line about the keys that do the same; a phone has none to press. */
  private keys(context: ShortcutContext, actionId: string): string | undefined {
    if (isMobile()) return undefined;
    const shortcut = getShortcutsForContext(context).find(s => s.actionId === actionId)?.keys;
    return this.translate.instant('modals.tia.tips.keys', { shortcut });
  }

  private tipsOn(): boolean {
    return this.settings.isMascotShown() && this.settings.mascotTalk() === 'all';
  }

  /** Whether it was saved. */
  private async save(
    key: 'mascot_talk' | 'show_mascot',
    value: MascotTalk | false
  ): Promise<boolean> {
    try {
      await this.settings.saveSetting('general', key, value);
      return true;
    } catch (error) {
      this.notifications.showError(error);
      return false;
    }
  }
}
