import { HeaderControlsDirective } from '../../directives/header-controls.directive';
import * as pathUtils from 'src/app/shared/utils/path.utils';
import {
  Component,
  ChangeDetectionStrategy,
  inject,
  input,
  computed,
  effect,
  DestroyRef,
  signal,
  linkedSignal,
  untracked,
} from '@angular/core';

import { NgTemplateOutlet } from '@angular/common';
import { merge } from 'rxjs';
import {
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  FormArray,
  FormControl,
} from '@angular/forms';

import { MatButtonModule } from '@angular/material/button';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatExpansionModule } from '@angular/material/expansion';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import {
  CronValidationResponse,
  EditTarget,
  CORE_SYNC_OPS,
  MOUNT_NETWORK_MODE_KEYS,
  MOUNT_VOLUME_NAME_KEYS,
  type PathGroup,
  type DefaultPathOp,
  isSourceOnlyOperation,
  operationHas,
  type OperationFlag,
} from '@app/types';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { PathSelectionService } from 'src/app/services/remote/path-selection.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { WindowsMountTargetService } from 'src/app/services/operations/windows-mount-target.service';
import { PathInspectionService } from 'src/app/services/infrastructure/platform/path-inspection.service';
import { CronInputComponent } from 'src/app/shared/remote-config/cron-input/cron-input.component';
import { NumberInputComponent } from 'src/app/shared/components/number-input/number-input.component';
import { SettingGroupComponent } from 'src/app/shared/components/setting-group/setting-group.component';
import { SettingRowComponent } from 'src/app/shared/components/setting-row/setting-row.component';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { PathFieldComponent } from 'src/app/shared/components/path-field/path-field.component';
import {
  WindowsVssService,
  type VssProfile,
  type VssReview,
} from 'src/app/services/operations/windows-vss.service';
import { formatCronHumanReadable } from 'src/app/services/i18n/cron-locale.mapper';
import { UrlPreviewComponent } from 'src/app/shared/components/url-preview/url-preview.component';
import { ConfigSearchService } from 'src/app/services/remote/config-search.service';
import { createPathFormGroup } from 'src/app/services/remote/utils/config-form.utils';

import { WindowsMountTargetComponent } from '../windows-mount-target/windows-mount-target.component';
import { PillDirective } from '../../directives/pill.directive';
type PathType = 'local' | 'currentRemote' | 'otherRemote';
type PathDirection = 'source' | 'dest';

interface PathItem {
  control: FormGroup;
  index: number;
  group: PathDirection;
  type: PathType;
  remoteName: string;
  pathControl: FormControl;
  typeControl: FormControl;
}

@Component({
  selector: 'app-operation-config',
  imports: [
    NgTemplateOutlet,
    HeaderControlsDirective,
    ReactiveFormsModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatButtonModule,
    MatIconModule,
    MatExpansionModule,
    CronInputComponent,
    NumberInputComponent,
    SettingGroupComponent,
    SettingRowComponent,
    TranslatePipe,
    AlertBannerComponent,
    PathFieldComponent,
    UrlPreviewComponent,
    PillDirective,
    WindowsMountTargetComponent,
  ],
  providers: [PathSelectionService],
  templateUrl: './app-operation-config.component.html',
  // The shared row first: the container rules of the component's own file must come after it.
  styleUrls: ['./operation-path-row.scss', './app-operation-config.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OperationConfigComponent {
  readonly opFormGroup = input.required<FormGroup>();
  readonly operationType = input.required<EditTarget>();
  readonly currentRemoteName = input.required<string>();
  readonly currentProfileName = input<string | null>(null);
  /** The Quick Run being edited, so that its own folders do not count as taken. */
  readonly currentQuickRunId = input<string | null>(null);
  readonly existingRemotes = input<string[]>([]);
  readonly mountProfiles = input<Record<string, unknown>>();
  readonly description = input('');
  readonly isNewRemote = input(true);
  readonly showAutomations = input(true);
  readonly searchQuery = input('');

  // Services
  private readonly fileSystemService = inject(FileSystemService);
  private readonly pathService = inject(PathService);
  private readonly pathInspectionService = inject(PathInspectionService);
  private readonly windowsMountTarget = inject(WindowsMountTargetService);
  private readonly notificationService = inject(NotificationService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly backendService = inject(BackendService);
  private readonly configSearch = inject(ConfigSearchService);
  private readonly fb = inject(FormBuilder);

  readonly fullDestPath = computed(() => {
    this.formVersion();
    const dest = this.destItem();
    if (!dest) return '';
    const pathVal = (dest.pathControl?.value || '').trim();
    if (dest.type === 'local') {
      return pathVal;
    }
    const remote = dest.remoteName || this.currentRemoteName();
    return remote ? (pathVal ? `${remote}:${pathVal}` : `${remote}:`) : pathVal;
  });

  readonly cronPanelExpanded = linkedSignal<boolean>(() => {
    this.formVersion();
    return !!this.opFormGroup().get('cronEnabled')?.value;
  });
  readonly autoStartPanelExpanded = linkedSignal<boolean>(() => {
    this.formVersion();
    return !!this.opFormGroup().get('autoStart')?.value;
  });
  readonly isAutoStartEnabled = computed(() => {
    this.formVersion();
    return !!this.opFormGroup().get('autoStart')?.value;
  });
  readonly autoStartDelayValue = computed(() => {
    this.formVersion();
    return Number(this.opFormGroup().get('autoStartDelay')?.value) || 0;
  });
  readonly watchPanelExpanded = linkedSignal<boolean>(() => {
    this.formVersion();
    return !!this.opFormGroup().get('watchEnabled')?.value;
  });
  readonly cronExpression = computed(() => {
    this.formVersion();
    return this.opFormGroup().get('cronExpression')?.value;
  });
  readonly cronHumanDescription = computed(() => {
    const cron = this.cronExpression();
    if (!cron) return null;
    return formatCronHumanReadable(cron, this.translate.currentLang());
  });
  readonly isWatchEnabled = computed(() => {
    this.formVersion();
    return !!this.opFormGroup().get('watchEnabled')?.value;
  });
  readonly isWatchChangedOnly = computed(() => {
    this.formVersion();
    return !!this.opFormGroup().get('watchChangedOnly')?.value;
  });
  readonly watchDelayValue = computed(() => {
    this.formVersion();
    return this.opFormGroup().get('watchDelay')?.value;
  });

  readonly isMount = computed(() => this.operationType() === 'mount');
  protected readonly isWindowsMount = computed(
    () => this.isMount() && this.backendService.isWindows()
  );
  protected readonly canSelectDriveLetter = computed(
    () => this.isMount() && this.fileSystemService.canSelectDriveLetter()
  );
  protected readonly networkModeControl = computed(() =>
    this.mountOptionControl(MOUNT_NETWORK_MODE_KEYS)
  );
  protected readonly volumeNameControl = computed(() =>
    this.mountOptionControl(MOUNT_VOLUME_NAME_KEYS)
  );
  readonly vss = inject(WindowsVssService);
  readonly isServe = computed(() => this.operationType() === 'serve');
  readonly isCoreCommandOp = computed(() => this.hasFlag('coreCommand'));
  readonly otherRemotes = computed(() =>
    this.existingRemotes().filter(r => r !== this.currentRemoteName())
  );

  private readonly canConfigureVss = computed(
    () =>
      this.opFormGroup().contains('useVss') && ['sync', 'copy'].includes(this.operationType() ?? '')
  );

  readonly showVss = computed(
    () =>
      this.canConfigureVss() &&
      this.vss.supported() &&
      this.matchesSearch(['vss', 'snapshot', 'locked', 'backup'], ['wizards.appOperation.vssTitle'])
  );

  /** How to set up the helper matters once the profile uses VSS: its jobs fail without it. */
  protected readonly showVssSetup = computed(() => {
    this.formVersion();
    return this.opFormGroup().get('useVss')?.value === true && !this.vss.status()?.ready;
  });

  readonly showVssReview = computed(() => {
    this.formVersion();
    return (
      this.showVss() && this.opFormGroup().get('useVss')?.value === true && !this.hasLocalDest()
    );
  });

  readonly vssReview = signal<VssReview | null>(null);
  readonly reviewError = signal('');
  private reviewGeneration = 0;

  private savedProfile(): VssProfile | null {
    const operation = this.operationType();
    const profile = this.currentProfileName();
    if (!profile || (operation !== 'sync' && operation !== 'copy')) return null;
    // The schedule editor marks the group dirty even when it initializes a saved cron.
    // Compare paths with the saved review and only block unsaved routing changes here.
    const form = this.opFormGroup();
    if (form.get('runtimeRemoteProfile')?.dirty || form.root.get('runtimeRemoteConfig')?.dirty)
      return null;
    return { operation, profile, remote: this.currentRemoteName() };
  }

  async refreshVssReview(approval?: string): Promise<void> {
    if (this.vss.pending()) return;
    const profile = this.savedProfile();
    const generation = ++this.reviewGeneration;
    if (!profile) {
      this.vssReview.set(null);
      this.reviewError.set('');
      return;
    }
    const result = await this.vss.review(profile, approval);
    if (generation !== this.reviewGeneration) return;
    const normalize = (path: string): string => path.replaceAll('/', '\\');
    const sources = this.sourceItems();
    const matches =
      result &&
      typeof result !== 'string' &&
      result.destination === this.fullDestPath() &&
      result.sources.length === sources.length &&
      sources.every(
        (s, i) => s.type === 'local' && normalize(s.pathControl.value || '') === result.sources[i]
      );
    this.vssReview.set(matches ? result : null);
    this.reviewError.set(typeof result === 'string' ? result : '');
  }

  async enableVssHelper(): Promise<void> {
    try {
      await this.vss.enable();
    } catch {
      /* The service displays the translated error. */
    }
  }

  private readonly formVersion = signal<number>(0);

  private mountOptionControl(keys: readonly string[]): FormControl | null {
    this.formVersion();
    const options = this.opFormGroup().get('options');
    const key = keys.find(name => options?.get(name));
    return (key ? options?.get(key) : null) as FormControl | null;
  }
  private readonly pathVersion = signal(0);

  readonly isWatchSupported = computed(
    () => this.backendService.isLocalBackend() && this.hasFlag('watchable')
  );

  readonly sourceItems = computed(() => {
    this.pathVersion();
    this.opFormGroup();
    return this.getPathItems('source');
  });

  readonly destItem = computed(() => {
    this.pathVersion();
    this.opFormGroup();
    return this.getPathItems('dest')[0] ?? null;
  });

  readonly hasLocalSource = computed(() => this.sourceItems().some(i => i.type === 'local'));
  readonly hasLocalDest = computed(() => this.destItem()?.type === 'local');
  readonly hasRemoteSource = computed(() => this.sourceItems().some(i => i.type !== 'local'));

  readonly isWatchPossible = computed(() =>
    this.operationType() === 'bisync'
      ? this.hasLocalSource() || this.hasLocalDest()
      : this.hasLocalSource()
  );

  readonly hasMixedSources = computed(
    () => this.isOperationInList(CORE_SYNC_OPS) && this.hasLocalSource() && this.hasRemoteSource()
  );

  private pathResolveToken = 0;
  private readonly generatedDefaultPaths = new WeakMap<
    FormControl,
    { path: string; context: string }
  >();
  private matchesSearch(keywords: string[], translationKeys: string[] = []): boolean {
    return this.configSearch.matchesText(this.searchQuery(), keywords, translationKeys);
  }

  readonly showAutoStart = computed(
    () =>
      this.showAutomations() &&
      this.matchesSearch(
        ['auto', 'start', 'enable', 'delay'],
        ['wizards.appOperation.enableAutoStart', 'wizards.appOperation.autoStartDelay']
      )
  );
  readonly showCronSection = computed(
    () =>
      this.showAutomations() &&
      this.matchesSearch(
        [
          'cron',
          'schedule',
          'automation',
          'watch',
          'real-time',
          'realtime',
          'monitor',
          'filesystem',
        ],
        [
          'wizards.appOperation.enableScheduled',
          'wizards.appOperation.scheduleSubtitle',
          'wizards.appOperation.scheduleDescription',
          'wizards.appOperation.enableWatch',
          'wizards.appOperation.watchDelay',
          'wizards.appOperation.watchMaxWait',
          'wizards.appOperation.watchChangedOnly',
        ]
      )
  );
  readonly selectedMountType = computed(() => {
    this.formVersion();
    const fg = this.opFormGroup();
    const val = fg.get('options.mountType')?.value ?? fg.get('mountType')?.value;
    if (val) return String(val).toLowerCase();
    const destPath = String(fg.get('dest.path')?.value ?? '');
    return destPath.startsWith('saf://') ? 'saf' : 'mount';
  });
  readonly isAndroidSafMount = computed(
    () => this.backendService.isAndroid() && this.selectedMountType() === 'saf'
  );
  readonly isAndroidNonSafMount = computed(
    () => this.backendService.isAndroid() && this.selectedMountType() !== 'saf'
  );
  readonly showWatchSection = computed(() => this.isWatchSupported() && this.showCronSection());
  readonly showSourcePath = computed(() =>
    this.matchesSearch(
      ['source', 'path', 'origin'],
      ['wizards.appOperation.sourcePaths', 'wizards.appOperation.remotePathServe']
    )
  );
  readonly showDestPath = computed(
    () =>
      this.operationType() !== 'serve' &&
      !isSourceOnlyOperation(this.operationType() as string) &&
      !(this.isMount() && this.isAndroidSafMount()) &&
      (this.matchesSearch(
        ['dest', 'destination', 'path', 'output', 'target'],
        ['wizards.appOperation.destinationPath']
      ) ||
        (this.canSelectDriveLetter() &&
          this.matchesSearch(
            [...MOUNT_VOLUME_NAME_KEYS, ...MOUNT_NETWORK_MODE_KEYS, 'network mode'],
            [
              'volname.title',
              'network_mode.title',
              'wizards.appOperation.mountDiskName',
              'wizards.appOperation.mountNetworkName',
              'wizards.appOperation.mountWindowsAppearance',
              'wizards.appOperation.mountLocalDrive',
              'wizards.appOperation.mountNetworkDrive',
            ]
          )))
  );

  readonly canAddSource = computed(() => this.hasFlag('multiSource'));
  readonly supportsFileSource = computed(() => this.hasFlag('fileSource'));

  /** The message a delay field shows once the user has touched it, or an empty string. */
  delayError(name: 'autoStartDelay' | 'watchDelay' | 'watchMaxWait'): string {
    const control = this.opFormGroup().get(name);
    if (!control?.touched) return '';
    if (control.hasError('required')) return this.translate.instant('shared.validation.required');
    if (control.hasError('min')) return this.translate.instant('shared.validation.min', { val: 0 });
    return '';
  }

  isItemPickerDisabled(item: PathItem): boolean {
    if (!this.isNewRemote()) return false;
    return item.type === 'currentRemote' && !item.pathControl.value;
  }

  readonly autoFilenameControl = computed(() => {
    return this.opFormGroup().get('options.autoFilename') as FormControl | null;
  });

  readonly warningBanners = computed(() => {
    const banners: string[] = [];
    // While searching, only the notes of a section that matched stay.
    const general = !this.searchQuery().trim();
    if (general && this.isNewRemote()) {
      banners.push('wizards.appOperation.completionNote');
    }
    if (general && this.isMount() && this.isAndroidNonSafMount()) {
      banners.push('mount.androidRootWarning');
    }
    if (this.showWatchSection() && !this.isWatchPossible()) {
      banners.push(
        this.operationType() === 'bisync'
          ? 'wizards.appOperation.watchRequiresLocal'
          : 'wizards.appOperation.watchRequiresLocalSource'
      );
    }
    return banners;
  });

  readonly infoBanners = computed(() => {
    const banners: string[] = [];
    const general = !this.searchQuery().trim();
    if (general && this.isMount() && this.isAndroidSafMount()) {
      banners.push('wizards.appOperation.mobileSafMountNote');
    }
    if (general && this.isCoreCommandOp()) {
      banners.push('wizards.appOperation.coreCommandNote');
    }
    if (general && this.operationType() === 'copyurl') {
      banners.push('wizards.appOperation.copyUrlFileSettingsWarning');
    }
    if (this.showWatchSection() && this.isWatchPossible()) {
      banners.push('wizards.appOperation.watchFilterNote');
      if (this.hasMixedSources()) {
        banners.push('wizards.appOperation.watchMixedSourcesNote');
      }
    }
    const type = this.operationType();
    if (general && (type === 'check' || type === 'cryptcheck') && this.sourceItems().length > 1) {
      banners.push('wizards.appOperation.multiSourceOneWayInfo');
    }
    if (general && type === 'sync' && this.sourceItems().length > 1) {
      banners.push('wizards.appOperation.multiSourceSyncInfo');
      if (this.isWatchEnabled() && this.isWatchPossible() && this.isWatchChangedOnly()) {
        banners.push('wizards.appOperation.multiSourceSyncChangedOnlyNote');
      }
    }
    if (general && (type === 'copy' || type === 'move') && this.sourceItems().length > 1) {
      banners.push(
        type === 'copy'
          ? 'wizards.appOperation.multiSourceCopyInfo'
          : 'wizards.appOperation.multiSourceMoveInfo'
      );
    }
    return banners;
  });

  constructor() {
    // Checking a saved profile is read-only. Only the button may authorize a probe.
    effect(onCleanup => {
      this.formVersion();
      this.currentRemoteName();
      this.currentProfileName();
      this.operationType();
      this.vssReview.set(null);
      this.reviewError.set('');
      if (!this.showVssReview()) return;
      untracked(() => void this.refreshVssReview());
      const timer = setInterval(() => void this.refreshVssReview(), 30000);
      onCleanup(() => {
        ++this.reviewGeneration;
        clearInterval(timer);
      });
    });
    effect(() => {
      if (this.canConfigureVss()) void this.vss.refresh();
    });
    effect(onCleanup => {
      const form = this.opFormGroup();
      const sub = form.valueChanges.subscribe(() => this.formVersion.update((v: number) => v + 1));
      onCleanup(() => sub.unsubscribe());
    });
    effect(onCleanup => {
      const form = this.opFormGroup();
      const paths = ['source', 'dest'].flatMap(key => {
        const control = form.get(key);
        return control ? [control.valueChanges] : [];
      });
      const sub = merge(...paths).subscribe(() => this.pathVersion.update(v => v + 1));
      onCleanup(() => sub.unsubscribe());
    });
    effect(() => {
      if (this.isMount() && this.isAndroidSafMount()) {
        const dest = this.destItem();
        if (dest && (!dest.pathControl.value || dest.pathControl.value === '')) {
          dest.pathControl.setValue(`saf://${this.currentRemoteName()}`, { emitEvent: false });
        }
      }
    });

    effect(() => {
      const type = this.operationType();
      const rName = this.currentRemoteName()?.trim();
      const form = this.opFormGroup();
      const dest = this.destItem();
      const token = ++this.pathResolveToken;

      if (
        !rName ||
        form.disabled ||
        dest?.type !== 'local' ||
        (type !== 'mount' && type !== 'bisync')
      ) {
        return;
      }

      const isMobileSaf = type === 'mount' && untracked(() => this.isAndroidSafMount());
      if (isMobileSaf) {
        return;
      }

      const dstCtrl = form.get('dest') as FormGroup | null;
      const pathCtrl = dstCtrl?.get('path') as FormControl | null;
      if (
        !dstCtrl ||
        !pathCtrl ||
        !pathCtrl.pristine ||
        (pathCtrl.value && this.generatedDefaultPaths.get(pathCtrl)?.path !== pathCtrl.value)
      ) {
        return;
      }

      const context = `${type}:${rName}`;
      if (pathCtrl.value && this.generatedDefaultPaths.get(pathCtrl)?.context === context) return;
      // A mount on Windows starts on a free drive letter; the folder default is the fallback.
      const folderDefault = (): Promise<string> =>
        this.pathInspectionService.resolveDefaultPath(rName, type as 'mount' | 'bisync');
      (type === 'mount' && untracked(() => this.canSelectDriveLetter())
        ? this.windowsMountTarget
            .defaultDriveLetter(
              rName,
              untracked(() => this.currentQuickRunId())
            )
            .then(letter => letter ?? folderDefault())
        : folderDefault()
      )
        .then(defaultPath => {
          if (token !== this.pathResolveToken) return;
          if (
            !this.destroyRef.destroyed &&
            !form.disabled &&
            pathCtrl.pristine &&
            (!pathCtrl.value || this.generatedDefaultPaths.get(pathCtrl)?.path === pathCtrl.value)
          ) {
            this.generatedDefaultPaths.set(pathCtrl, { path: defaultPath, context });
            if (pathCtrl.value !== defaultPath)
              dstCtrl.patchValue({ type: 'local', path: defaultPath });
          }
        })
        .catch(err => console.warn(`[OperationConfig] resolveDefaultPath(${type}) failed:`, err));
    });

    effect(() => {
      const watchEnabledCtrl = this.opFormGroup().get('watchEnabled');
      const watchChangedOnlyCtrl = this.opFormGroup().get('watchChangedOnly');
      if (!watchEnabledCtrl) return;

      if (this.isWatchPossible()) {
        watchEnabledCtrl.enable({ emitEvent: false });
        watchChangedOnlyCtrl?.enable({ emitEvent: false });
      } else {
        if (watchEnabledCtrl.value) watchEnabledCtrl.setValue(false);
        if (watchChangedOnlyCtrl?.value) watchChangedOnlyCtrl.setValue(false);
        watchEnabledCtrl.disable({ emitEvent: false });
        watchChangedOnlyCtrl?.disable({ emitEvent: false });
      }
    });

    effect(onCleanup => {
      const type = this.operationType();
      if (type !== 'copyurl') return;

      const form = this.opFormGroup();
      const autoCtrl = this.autoFilenameControl();
      if (!form || !autoCtrl) return;

      const sub1 = form.valueChanges.subscribe(() => {
        const sources = this.sourceItems();
        const hasCustomFilename = sources.some(item => {
          const val = item.control.get('filename')?.value;
          return !!(val && String(val).trim());
        });

        if (autoCtrl.value === hasCustomFilename) {
          autoCtrl.setValue(!hasCustomFilename, { emitEvent: false });
        }
      });

      // Sync autoFilename -> filename
      const sub2 = autoCtrl.valueChanges.subscribe(val => {
        if (val === true) {
          this.sourceItems().forEach(item => {
            const fileCtrl = item.control.get('filename');
            if (fileCtrl && fileCtrl.value !== '') {
              fileCtrl.setValue('', { emitEvent: false });
            }
          });
        }
      });

      onCleanup(() => {
        sub1.unsubscribe();
        sub2.unsubscribe();
      });
    });

    effect(() => {
      const type = this.operationType();
      if (type !== 'check' && type !== 'cryptcheck') return;

      const sources = this.sourceItems();
      if (sources.length > 1) {
        const oneWayCtrl =
          this.opFormGroup().get('options.oneWay') || this.opFormGroup().get('options.one-way');
        if (oneWayCtrl && !oneWayCtrl.value) {
          oneWayCtrl.setValue(true);
        }
      }
    });

    this.destroyRef.onDestroy(() => {
      this.pathResolveToken++;
    });
  }

  private isOperationInList(list: readonly string[]): boolean {
    return list.includes(this.operationType() as string);
  }

  private hasFlag(flag: OperationFlag): boolean {
    return operationHas(this.operationType() as string, flag);
  }

  private getPathItems(group: PathDirection): PathItem[] {
    const ctrl = this.opFormGroup().get(group);
    const controls = ctrl instanceof FormArray ? ctrl.controls : [ctrl];

    return (controls as FormGroup[]).filter(Boolean).map((control, index) => {
      const typeValue =
        control.get('type')?.value || (group === 'source' ? 'currentRemote' : 'local');
      const pathType = pathUtils.parsePathType(typeValue);
      const remoteName =
        pathUtils.getRemoteNameFromValue(typeValue, this.currentRemoteName()) || '';
      const pathControl = control.get('path') as FormControl;

      return {
        control,
        index,
        group,
        type: pathType,
        remoteName,
        pathControl,
        typeControl: control.get('type') as FormControl,
      };
    });
  }

  addPath(group: PathDirection, initial?: Partial<PathGroup> & { filename?: string }): void {
    if (group === 'dest') return;
    const array = this.opFormGroup().get(group) as FormArray;
    if (!array) return;

    array.markAsDirty();
    array.push(createPathFormGroup(this.fb, initial));
    this.formVersion.update(v => v + 1);
  }

  removePath(group: PathDirection, index: number): void {
    const array = this.opFormGroup().get(group) as FormArray;
    if (!array || (group === 'source' && array.length <= 1)) return;
    this.opFormGroup().markAsDirty();

    array.removeAt(index);
    this.formVersion.update(v => v + 1);
  }

  /**
   * A Windows mount point is a new folder under a parent the user picks, so the system picker
   * chooses the parent and the folder name comes from the volume name or the remote.
   */
  async selectMountParent(item: PathItem): Promise<void> {
    if (this.isItemPickerDisabled(item)) return;
    const previousPath = item.pathControl.value;
    const initialPath = pathUtils.isWindowsDriveFolder(previousPath)
      ? this.pathService.getParentPath(previousPath)
      : undefined;

    const selected = await this.fileSystemService.selectFolder(false, initialPath);
    if (!selected) return;
    if (
      this.destroyRef.destroyed ||
      this.destItem()?.pathControl !== item.pathControl ||
      item.pathControl.value !== previousPath
    )
      return;
    const folderTarget = pathUtils.windowsMountFolderTarget(
      selected,
      previousPath ?? '',
      this.currentRemoteName(),
      this.volumeNameControl()?.value
    );
    if (!folderTarget) {
      this.notificationService.showWarning(
        this.translate.instant('wizards.appOperation.mountFolderLocalDrive')
      );
      return;
    }
    this.opFormGroup().markAsDirty();
    item.pathControl.setValue(folderTarget);
    item.typeControl.setValue('local');
    item.control.get('remote')?.setValue('');
  }

  /** The paths a picker returned beyond the first: each becomes a source of its own. */
  addPaths(group: PathDirection, paths: PathGroup[]): void {
    for (const data of paths) this.addPath(group, data);
  }

  /** A fixed type: a mount point is local, and a mount or serve source is the remote itself. */
  pathLock(item: PathItem): 'local' | 'currentRemote' | null {
    if (item.group === 'dest') return this.isMount() ? 'local' : null;
    return this.isMount() || this.isServe() ? 'currentRemote' : null;
  }

  pathPlaceholder(item: PathItem): string {
    if (item.group === 'dest') return 'wizards.appOperation.enterDestPath';
    return this.isServe()
      ? 'wizards.appOperation.rootFolderSpecific'
      : 'wizards.appOperation.enterSourcePath';
  }

  /** The system picker takes only an empty folder for a mount point, unless non-empty is allowed. */
  requiresEmptyDest(item: PathItem): boolean {
    this.formVersion();
    if (!(this.isMount() && item.group === 'dest')) return false;
    return !this.opFormGroup().get('options.allow_non_empty')?.value;
  }

  /** Which check a local folder of this operation gets: a mount point or a two-way folder. */
  inspectOp(): DefaultPathOp | null {
    const type = this.operationType();
    return type === 'mount' || type === 'bisync' ? type : null;
  }

  onCronChange(cron: string | null): void {
    this.opFormGroup().markAsDirty();
    this.opFormGroup().get('cronExpression')?.setValue(cron);
  }

  onCronValidationChange(result: CronValidationResponse): void {
    this.opFormGroup().get('cronValidation')?.setValue(result, { emitEvent: false });
  }

  clearSchedule(): void {
    this.opFormGroup().markAsDirty();
    this.opFormGroup().get('cronExpression')?.setValue(null);
    this.opFormGroup().get('cronValidation')?.setValue({ isValid: false }, { emitEvent: false });
  }
}
