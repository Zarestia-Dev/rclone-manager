import { Injectable, computed, inject, linkedSignal, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { JOB_STATUS } from '@app/types';
import * as pathUtils from 'src/app/shared/utils/path.utils';
import { NavigationDispatcherService } from 'src/app/services/ui/navigation-dispatcher.service';
import { TiaGuideService } from 'src/app/services/ui/tia-guide.service';
import {
  WizardApplyResult,
  SetupIdentity,
  WizardService,
  UploadsWaitingError,
} from 'src/app/services/flow/wizard.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { TiaPlanService } from '../tia/tia-plan.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { displayFolder, displayName } from 'src/app/shared/utils/wizard.util';
import { WizardState } from './wizard.state';

/** The last screen of the wizard: how it went, where to go from here, and taking it back. */
@Injectable()
export class WizardDone {
  private readonly state = inject(WizardState);
  private readonly plans = inject(TiaPlanService);
  private readonly service = inject(WizardService);
  private readonly navigation = inject(NavigationDispatcherService);
  private readonly modalService = inject(ModalService);
  private readonly notifications = inject(NotificationService);
  private readonly guide = inject(TiaGuideService);
  private readonly translate = inject(TranslateService);
  private readonly backendTranslation = inject(BackendTranslationService);

  /** Taking back what was set up: working, gone, or not possible. A new result starts over. */
  readonly undoState = linkedSignal<
    WizardApplyResult | null,
    'idle' | 'working' | 'removed' | 'failed' | 'uploading'
  >({ source: this.state.result, computation: () => 'idle' });

  /** Why it could not be taken back, in the words of the app's language; empty when it is not known. */
  readonly undoReason = signal('');

  /** `modals.wizard.done.<key>` */
  readonly doneKey = computed(() => {
    const p = this.state.plan();
    const result = this.state.result();
    if (!p) return 'started';
    // Its first run is a part of setting it up, so it is never only saved.
    if (p.flow === 'twoWay') return result?.firstRunDone ? 'twoWayReady' : 'twoWayFailed';
    const { watch, cron, startup } = this.state.when.schedule();
    const planned = watch || cron || startup;
    if (!result?.execution) return planned ? 'savedPlanned' : 'saved';
    switch (p.flow) {
      case 'stream':
        return this.state.streamKey();
      case 'compare':
      case 'cloudCompare':
        return 'checkStarted';
      case 'share':
        if (p.serveType === 'dlna') return 'shareDlna';
        if (!this.state.shareLinks().length) return 'noAddress';
        return p.serveType === 'http' ? 'shareHttp' : 'shareWebdav';
      default:
        switch (this.resultJob()?.status) {
          case JOB_STATUS.Completed:
            return planned ? 'finishedPlanned' : 'finished';
          case JOB_STATUS.Failed:
            return 'runFailed';
          default:
            return planned ? 'startedPlanned' : 'started';
        }
    }
  });

  readonly failed = computed(() => ['twoWayFailed', 'runFailed'].includes(this.doneKey()));

  /** Why the first run stopped, as rclone reported it; null when it did not fail or said nothing. */
  readonly failureReason = computed(() => {
    const id = this.state.result()?.execution?.executeId;
    if (!this.failed() || !id) return null;
    const error = this.service.job(id)?.error?.trim();
    return error ? this.backendTranslation.translateBackendMessage(error) : null;
  });

  /** The local folder the result lives in, which the file manager can open. */
  readonly openablePath = computed(() => {
    const p = this.state.plan();
    const env = this.state.env();
    // What was only saved has put nothing in the folder yet.
    if (!p || env?.isRemoteHost || !this.state.result()?.execution) return null;
    // A mount in the Files app has no folder of its own: the app opens its documents root.
    if (p.flow === 'stream' && this.state.usesSaf()) {
      return `saf://${this.state.remoteName()}`;
    }
    if (env?.isAndroid) return null;
    if (p.flow === 'stream') {
      const folder =
        this.state.localPath() === pathUtils.AUTOMATIC_DRIVE ? '' : this.state.localPath();
      return this.state.result()?.execution?.mountPoint || folder || null;
    }
    if (p.flow === 'download' || p.flow === 'twoWay') return this.state.localPath() || null;
    return null;
  });

  /** What the cloud button opens, in words: `drive › Docs`; empty where there is nothing to browse. */
  readonly browseLabel = computed(() => {
    const target = this.state.browseTarget();
    return target ? displayName(target.remote, displayFolder(target.path)) : '';
  });

  /** The run the wizard started, for flows that run once and have a result to look at. */
  readonly resultJob = computed(() => {
    const id = this.state.result()?.execution?.executeId;
    const flow = this.state.plan()?.flow;
    if (!id || flow === 'stream' || flow === 'share') return undefined;
    return this.service.job(id);
  });

  /** The action the done screen leads with: the folder, else the run, else where it is kept. */
  readonly doneMain = computed<'folder' | 'run' | 'where'>(() =>
    this.openablePath() ? 'folder' : this.resultJob() ? 'run' : 'where'
  );

  async openFolder(): Promise<void> {
    const path = this.openablePath();
    if (path) await this.service.openFolder(path);
  }

  /** Opens the page the result lives on: its profile in the main menu or its Quick Run. */
  async showWhere(): Promise<void> {
    const result = this.state.result();
    const p = this.state.plan();
    if (!result || !p?.operationType) return;
    await this.state.closeFirst();
    if (result.destination === 'profile') {
      this.state.openProfile(this.state.remoteName(), p.operationType, result.name);
    } else if (result.quickRun) {
      this.navigation.navigateToQuickRun(result.quickRun.id);
    }
    const { name } = result;
    this.guide.show({
      target: '[data-tia="run"]',
      text: this.translate.instant('modals.tia.guide.made', { name }),
    });
  }

  openRun(): void {
    const job = this.resultJob();
    if (!job) return;
    this.state.close();
    this.modalService.openJobDetail(job);
  }

  /** Stops what the wizard set up and deletes it; the user's files are not touched. */
  async undo(): Promise<void> {
    const result = this.state.result();
    const operationType = this.state.plan()?.operationType;
    if (!result || !operationType) return;
    const identity: SetupIdentity = {
      kind: result.quickRun ? 'quick_run' : 'profile',
      id: result.quickRun?.id,
      name: result.name,
      remoteName: this.state.remoteName(),
    };
    if (!(await this.confirmRemoval(identity))) return;
    this.undoState.set('working');
    this.undoReason.set('');
    try {
      await this.service.undo(result, this.state.remoteName(), operationType);
      this.undoState.set('removed');
      void this.plans.loadSetups();
    } catch (error) {
      if (error instanceof UploadsWaitingError) {
        this.undoState.set('uploading');
        return;
      }
      console.error('[Wizard] Could not remove the setup:', error);
      this.undoReason.set(this.backendTranslation.translateBackendMessage(error));
      this.undoState.set('failed');
    }
  }

  /** Asks in the app's confirmation dialog before something that was set up is taken back. */
  private confirmRemoval(setup: SetupIdentity): Promise<boolean> {
    return this.notifications.confirmModal(
      this.translate.instant('modals.wizard.undo.title'),
      this.translate.instant('modals.wizard.undo.confirm', { name: setup.name }),
      'modals.wizard.undo.remove',
      'common.cancel',
      { icon: 'trash', color: 'warn' }
    );
  }
}
