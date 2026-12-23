import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { OPERATION_REGISTRY } from '@app/types';
import {
  getShortcutsForContext,
  ShortcutContext,
} from 'src/app/shared/models/shortcut-definitions';
import { getGoal, WizardGoalId } from 'src/app/shared/utils/wizard.util';
import { AlertService } from '../alerts/alert.service';
import { RemoteFacadeService } from '../facade/remote-facade.service';
import { QuickRunService } from '../flow/quick-run.service';
import { WorkflowStorageService } from '../flow/workflow-storage.service';
import { isMobile, isServerMode } from '../infrastructure/platform/api-client.service';
import { BackendService } from '../infrastructure/system/backend.service';
import { AutomationService } from '../operations/automation.service';
import { UserTemplateService } from '../remote/user-template.service';
import { VaultService } from '../security/vault.service';
import { AppSettingsService } from '../settings/app-settings.service';
import { AppNavigationService } from './app-navigation.service';
import { ModalService } from './modal.service';
import { NautilusService } from './nautilus.service';
import { NotificationService } from './notification.service';
import { LocalStorageService } from './state/local-storage.service';
import { UiStateService } from './state/ui-state.service';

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
}

const SEEN_KEY = 'tia.seenTips';
const LAST_DAY_KEY = 'tia.lastTipDay';

/**
 * What Tia has to tell. A tip is about something the user has not set up yet, read from the live
 * stores, so it goes away once it is done. By itself Tia tells at most one new tip a day.
 */
@Injectable({ providedIn: 'root' })
export class TiaTipsService {
  private readonly translate = inject(TranslateService);
  private readonly settings = inject(AppSettingsService);
  private readonly storage = inject(LocalStorageService);
  private readonly remotes = inject(RemoteFacadeService);
  private readonly quickRuns = inject(QuickRunService);
  private readonly workflows = inject(WorkflowStorageService);
  private readonly automations = inject(AutomationService);
  private readonly alerts = inject(AlertService);
  private readonly templates = inject(UserTemplateService);
  private readonly vault = inject(VaultService);
  private readonly backend = inject(BackendService);
  private readonly modal = inject(ModalService);
  private readonly nautilus = inject(NautilusService);
  private readonly navigation = inject(AppNavigationService);
  private readonly ui = inject(UiStateService);
  private readonly notifications = inject(NotificationService);

  /** The tips that fit this setup, the most useful first. */
  readonly tips = computed<readonly TiaTip[]>(() => {
    const remotes = this.remotes.orderedVisibleRemotes();
    if (!remotes.length) return [];

    const profiles = this.profiles();
    const profile = profiles.find(({ isSyncType }) => isSyncType);
    /** What a profile or a Quick Run does already. */
    const used = new Set<string>([
      ...profiles.map(({ type }) => type),
      ...this.quickRuns.quickRuns().map(({ operationType }) => operationType),
    ]);
    const automated = this.automations.automations().length > 0;
    const sharing = remotes.find(remote => remote.features?.PublicLink);
    const phone = isMobile();
    // The browser of a server shows neither this computer's folders nor its other programs.
    const app = !isServerMode();
    const startSetting = phone ? 'general.start_on_boot' : 'general.start_on_startup';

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
        params: { remote: remotes[0].name },
        icon: 'wand',
        action: 'modals.tia.tips.start',
        open: () => this.modal.openWizard({ remoteName: remotes[0].name }),
      },
      app &&
        automated &&
        this.settings.options()?.[startSetting]?.value === false && {
          id: 'startup',
          icon: 'power-off',
          action: 'titlebar.menu.preferences',
          open: () => this.openSetting(startSetting),
        },
      sharing && {
        id: 'link',
        params: {
          remote: sharing.name,
          action: this.translate.instant('nautilus.contextMenu.copyPublicLink'),
        },
        icon: 'folder-open',
        action: 'overviews.remoteCard.browse',
        open: () => this.nautilus.newNautilusWindow(sharing.name, null),
      },
      profile &&
        !automated && {
          id: 'automation',
          params: { profile: profile.name },
          icon: 'clock',
          action: 'detailShared.settings.edit',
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
        this.goalTip(phone ? 'filesApp' : 'drive', 'access', remotes[0].name),
      this.alerts.actions().every(({ kind }) => kind === 'os_toast') && {
        id: 'alerts',
        icon: 'bell',
        action: 'alerts.title',
        open: () => this.modal.openAlerts({ tab: 'actions' }),
      },
      (used.has('copy') || used.has('sync')) &&
        !used.has('check') &&
        this.goalTip('compare', 'explore', (profile?.remote ?? remotes[0]).name),
      used.size > 0 && !used.has('bisync') && this.goalTip('devices', 'devices', remotes[0].name),
      used.size > 0 && !used.has('serve') && this.goalTip('tv', 'share', remotes[0].name),
      app &&
        phone && {
          id: 'share',
          icon: 'folder-open',
          action: 'overviews.remoteCard.browse',
          open: () => this.nautilus.newNautilusWindow(remotes[0].name, null),
        },
      !phone &&
        remotes.length > 1 && {
          id: 'split',
          params: {
            menu: this.translate.instant('nautilus.view.viewOptions'),
            action: this.translate.instant('nautilus.contextMenu.toggleSplit'),
          },
          reason: this.keys('nautilus', 'nautilus.toggleSplit'),
          icon: 'folder-open',
          action: 'titlebar.menu.fileBrowser',
          open: () => this.nautilus.newNautilusWindow(remotes[0].name, null),
        },
      app &&
        !phone && {
          id: 'sendTo',
          params: { action: this.translate.instant('nautilus.contextMenu.addToSendTo') },
          icon: 'folder-open',
          action: 'titlebar.menu.fileBrowser',
          open: () => this.nautilus.newNautilusWindow(remotes[0].name, null),
        },
      used.size > 0 &&
        !this.workflows.workflows().length && {
          id: 'flow',
          icon: 'flow',
          action: 'titlebar.menu.flowWorkspace',
          open: (): Promise<void> => {
            this.ui.setFlowSubMode('builder');
            return this.navigation.openWorkspace('flow');
          },
        },
      profiles.length > 1 &&
        !this.templates.userTemplates().length && {
          id: 'templates',
          icon: 'note-sticky',
          action: 'titlebar.menu.templateManager',
          open: () => this.modal.openTemplateManager({ mode: 'manage' }),
        },
      !this.remotes.orderedRemotes().some(({ type }) => type === 'crypt') && {
        id: 'crypt',
        icon: 'crypt',
        action: 'modals.remoteConfig.title.add',
        open: () => this.modal.openRemoteConfig({ remoteType: 'crypt' }),
      },
      // Nothing runs by itself while the vault is locked, so it is no advice for an automation.
      !automated &&
        !this.vault.isVaultEnabled() && {
          id: 'vault',
          icon: 'lock',
          action: 'titlebar.menu.vault',
          open: () => this.modal.openVault(),
        },
      {
        id: 'backup',
        icon: 'export',
        action: 'titlebar.menu.export',
        open: () => this.modal.openExport(),
      },
      this.backend.backends().length === 1 && {
        id: 'backends',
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

  private readonly seen = signal(new Set(this.storage.get<string[]>(SEEN_KEY, [])));
  /** The tip told last; it stays known after the balloon closes, so the next one follows it. */
  private readonly currentId = signal<string | null>(null);
  private readonly telling = signal(false);
  private readonly happy = signal(false);

  /** The tip in the balloon. */
  readonly current = computed(() =>
    this.telling() ? (this.tips().find(tip => tip.id === this.currentId()) ?? null) : null
  );
  /** A tip was followed, or the first remote was added; until Tia tells something again. */
  readonly pleased = this.happy.asReadonly();

  constructor() {
    // Whoever opened the search once needs no tip about it.
    effect(() => {
      if (this.modal.isTiaOpen()) untracked(() => this.markSeen('search'));
    });
    let before: number | null = null;
    effect(() => {
      if (this.remotes.loading()) return;
      const count = this.remotes.orderedRemotes().length;
      if (before === 0 && count === 1) this.happy.set(true);
      before = count;
    });
  }

  /** Tells a new tip, unless tips are off or one was told today. */
  offer(): void {
    const today = new Date().toDateString();
    if (!this.tipsOn() || this.storage.get(LAST_DAY_KEY, '') === today) return;
    const tip = this.tips().find(({ id }) => !this.seen().has(id));
    if (!tip) return;
    this.storage.set(LAST_DAY_KEY, today);
    this.tell(tip);
  }

  /** The tip after this one: a new one if there is any, otherwise round from the start. */
  next(): void {
    this.dismiss();
    const tips = this.tips();
    const after = tips.findIndex(({ id }) => id === this.currentId()) + 1;
    const others = [...tips.slice(after), ...tips.slice(0, after)];
    const tip = others.find(({ id }) => !this.seen().has(id)) ?? others[0];
    if (tip) this.tell(tip);
  }

  /** Goes where the tip leads. */
  follow(tip: TiaTip): void {
    this.dismiss();
    this.happy.set(true);
    void tip.open();
  }

  dismiss(): void {
    const tip = this.current();
    if (tip) this.markSeen(tip.id);
    this.telling.set(false);
  }

  turnOff(): void {
    this.dismiss();
    this.save('show_mascot_tips');
  }

  hideMascot(): void {
    this.dismiss();
    this.save('show_mascot');
  }

  private tell(tip: TiaTip): void {
    this.happy.set(false);
    this.currentId.set(tip.id);
    this.telling.set(true);
  }

  private markSeen(id: string): void {
    if (this.seen().has(id)) return;
    this.seen.update(seen => new Set(seen).add(id));
    this.storage.set(SEEN_KEY, [...this.seen()]);
  }

  /** Something the wizard sets up. */
  private goalTip(id: string, goal: WizardGoalId, remoteName: string): Omit<TiaTip, 'text'> {
    return {
      id,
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
    return this.settings.options()?.['general.show_mascot_tips']?.value === true;
  }

  private save(key: 'show_mascot_tips' | 'show_mascot'): void {
    this.settings
      .saveSetting('general', key, false)
      .catch(error => this.notifications.showError(error));
  }
}
