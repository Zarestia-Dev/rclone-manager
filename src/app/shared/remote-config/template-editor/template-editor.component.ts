import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatListModule } from '@angular/material/list';
import { MatDrawerMode, MatSidenavModule } from '@angular/material/sidenav';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import {
  FLAG_TYPES,
  FlagType,
  OPERATION_TONE,
  PROFILE_ICONS,
  PillTone,
  RcConfigOption,
  RemoteType,
  TEMPLATE_CATEGORIES,
  TemplateCategory,
  UserPresetTemplate,
} from '@app/types';
import { FlagConfigService } from 'src/app/services/remote/flag-config.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { RcloneValueMapperService } from 'src/app/services/remote/rclone-value-mapper.service';
import { ImportApplyEvent } from 'src/app/services/remote/cli-flag-mapper.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { ConfigResourceState } from 'src/app/services/remote/utils/config-resource-state';
import { toProfileType } from 'src/app/services/remote/utils/config-metadata.utils';
import { toRemoteType } from 'src/app/services/remote/utils/provider-metadata.utils';
import {
  getOwnOptions,
  patchConfigOptions,
  reconcileDynamicControls,
} from 'src/app/services/remote/utils/config-form.utils';
import { mergeImportedFlags } from 'src/app/services/remote/utils/profile-import.utils';
import { syncResponsiveSidebar } from 'src/app/shared/utils';
import { AlertBannerComponent } from '../../components/alert-banner/alert-banner.component';
import { SearchContainerComponent } from '../../components/search-container/search-container.component';
import { CliImportComponent } from '../cli-import/cli-import.component';
import { ConfigEditorTools } from '../config-editor-tools';
import { ObscureToolComponent } from '../obscure-tool/obscure-tool.component';
import { ConfigFormSkeletonComponent } from '../config-form-skeleton/config-form-skeleton.component';
import { FlagConfigStepComponent } from '../flag-config-step/flag-config-step.component';
import { RemoteConfigStepComponent } from '../remote-config-step/remote-config-step.component';
import { PillDirective } from '../../directives/pill.directive';

type TemplateValues = UserPresetTemplate['values'];
type OptionBlock = Record<string, unknown>;

/** What the editor starts with and what it hands back on save. */
export type TemplateDraft = Omit<UserPresetTemplate, 'id'>;

interface Section {
  key: TemplateCategory;
  label: string;
  icon: string;
  tone: PillTone;
}

const DETAILS = 'details';
const SERVE_DEFAULT = 'http';
const SHARED: readonly TemplateCategory[] = ['filter', 'vfs', 'backend'];

export function templateSection(key: TemplateCategory): Section {
  return {
    key,
    label: `modals.remoteConfig.steps.${toProfileType(key)}`,
    icon: key === 'remote' ? 'gear' : PROFILE_ICONS[key as FlagType],
    tone: OPERATION_TONE[key] ?? 'dim',
  };
}

/** What stands for a template: its first section that has options, a bookmark without any. */
export function templateLook(has: (key: TemplateCategory) => boolean): {
  icon: string;
  tone: PillTone;
} {
  const key = TEMPLATE_CATEGORIES.find(has);
  return key ? templateSection(key) : { icon: 'bookmark', tone: 'dim' };
}

/**
 * Edits one template the way a quick run is edited: a sidebar of every section (the
 * operations, the shared options and the remote's own options) and, for each, the same form
 * the remote configuration uses. A template keeps only what differs from rclone's defaults,
 * so a section's count is the number of options changed in it. It lies over the template list
 * with a title bar of its own, like the pages of the About dialog.
 */
@Component({
  selector: 'app-template-editor',
  imports: [
    NgTemplateOutlet,
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatListModule,
    MatSidenavModule,
    TranslatePipe,
    AlertBannerComponent,
    SearchContainerComponent,
    ConfigFormSkeletonComponent,
    CliImportComponent,
    ObscureToolComponent,
    FlagConfigStepComponent,
    RemoteConfigStepComponent,
    PillDirective,
  ],
  templateUrl: './template-editor.component.html',
  styleUrls: ['../../../styles/_shared-modal.scss', './template-editor.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TemplateEditorComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly flagConfig = inject(FlagConfigService);
  private readonly remoteManagement = inject(RemoteManagementService);
  private readonly valueMapper = inject(RcloneValueMapperService);
  private readonly notifications = inject(NotificationService);
  private readonly translate = inject(TranslateService);

  readonly draft = input.required<TemplateDraft>();
  readonly isNew = input(false);
  /** The values were taken from the editor that is open behind the manager. */
  readonly fromCurrent = input(false);

  readonly saved = output<TemplateDraft>();
  readonly back = output<void>();
  readonly closeRequested = output<void>();

  readonly operations: readonly Section[] = FLAG_TYPES.filter(type => !SHARED.includes(type)).map(
    templateSection
  );
  readonly shared: readonly Section[] = SHARED.map(templateSection);
  readonly remote = templateSection('remote');
  private readonly sections = [...this.operations, ...this.shared, this.remote];
  readonly details = DETAILS;

  readonly meta = this.fb.nonNullable.group({
    name: ['', Validators.required],
    description: [''],
  });
  /** One `<type>Config.options` group per flag section, as the shared form expects. */
  readonly form: FormGroup = this.fb.group(
    Object.fromEntries(
      FLAG_TYPES.map(type => [
        `${type}Config`,
        this.fb.group({
          options: this.fb.group(type === 'serve' ? { type: [SERVE_DEFAULT] } : {}),
        }),
      ])
    )
  );
  readonly remoteForm = this.fb.group({ type: [''] });

  readonly flagFields = signal<Partial<Record<FlagType, RcConfigOption[]>>>({});
  readonly remoteFields = signal<RcConfigOption[]>([]);
  readonly remoteTypes = signal<RemoteType[]>([]);

  readonly resources = new ConfigResourceState(this.destroyRef, error =>
    this.notifications.showError(error)
  );
  readonly isLoading = this.resources.loading;
  readonly loadFailed = this.resources.failed;

  readonly activeKey = signal<string>(DETAILS);
  readonly isSidebarOpen = signal(true);
  /** Search, the CLI import and the obscure tool: one of them lies open above the page. */
  readonly tools = new ConfigEditorTools();
  readonly searchVisible = this.tools.searchVisible;
  readonly searchQuery = this.tools.searchQuery;
  /** The options the last CLI import filled in, marked in their form. */
  readonly highlightedFields = signal<Set<string>>(new Set());
  readonly sidebarMode = signal<MatDrawerMode>('side');

  private selectedServeType = SERVE_DEFAULT;

  private readonly changes = toSignal(this.form.valueChanges);
  private readonly remoteChanges = toSignal(this.remoteForm.valueChanges);
  private readonly metaChanges = toSignal(this.meta.valueChanges);

  readonly counts = computed<Record<string, number>>(() => {
    this.changes();
    this.remoteChanges();
    this.flagFields();
    const values = this.collect();
    return Object.fromEntries(
      Object.entries(values).map(([key, block]) => [key, Object.keys(block ?? {}).length])
    );
  });
  readonly total = computed(() => Object.values(this.counts()).reduce((sum, n) => sum + n, 0));
  readonly summary = computed(() => this.sections.filter(section => this.counts()[section.key]));
  readonly canSave = computed(() => {
    this.metaChanges();
    return this.meta.valid && this.total() > 0 && !this.isLoading() && !this.loadFailed();
  });
  readonly activeSection = computed(() =>
    this.sections.find(section => section.key === this.activeKey())
  );
  /** A template being made has a fixed title; a saved one is named by its name. */
  readonly titleKey = computed(() => {
    if (!this.isNew()) return null;
    return this.fromCurrent() ? 'templates.saveCurrentTitle' : 'templates.newTitle';
  });
  readonly name = computed(() => {
    this.metaChanges();
    return this.meta.controls.name.value;
  });
  /** The heading of the page on show: the details or one section. */
  readonly head = computed(() => {
    const section = this.activeSection();
    return section
      ? { icon: section.icon, key: section.label, tone: section.tone }
      : { ...templateLook(key => !!this.counts()[key]), key: 'templates.details' };
  });
  readonly isDirty = computed(() => {
    this.changes();
    this.remoteChanges();
    this.metaChanges();
    return this.form.dirty || this.remoteForm.dirty || this.meta.dirty;
  });
  readonly remoteType = computed(() => {
    this.remoteChanges();
    return this.remoteForm.controls.type.value ?? '';
  });
  /** The password-like options of the page on show, which the obscure tool can fill. */
  readonly activeSensitiveFields = computed(() => {
    const flag = this.activeFlag();
    const fields = flag
      ? (this.flagFields()[flag] ?? [])
      : this.activeKey() === 'remote'
        ? this.remoteFields()
        : [];
    return this.valueMapper.extractSensitiveFields(fields);
  });
  /** The flag section on show; the remote and details pages are not flag sections. */
  readonly activeFlag = computed<FlagType | null>(() => {
    const key = this.activeKey();
    return (FLAG_TYPES as readonly string[]).includes(key) ? (key as FlagType) : null;
  });

  constructor() {
    syncResponsiveSidebar(
      768,
      this.sidebarMode,
      this.isSidebarOpen,
      this.destroyRef,
      inject(ElementRef<HTMLElement>).nativeElement
    );
    this.remoteForm.controls.type.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => void this.loadRemoteFields());
  }

  ngOnInit(): void {
    const draft = this.draft();
    this.meta.reset({ name: draft.name, description: draft.description ?? '' });
    this.selectedServeType = String(draft.values.serve?.['type'] ?? SERVE_DEFAULT);
    this.form
      .get('serveConfig.options.type')
      ?.setValue(this.selectedServeType, { emitEvent: false });
    if (draft.remoteType) {
      this.remoteForm.controls.type.setValue(draft.remoteType, { emitEvent: false });
      void this.loadRemoteFields();
    }
    void this.loadFlags();
    void this.resources.load(
      'remoteTypes',
      () => this.remoteManagement.getRemoteTypes(),
      providers => this.remoteTypes.set(providers.map(toRemoteType))
    );
  }

  private optionsGroup(type: FlagType): FormGroup {
    return this.form.get(`${type}Config.options`) as FormGroup;
  }

  private async loadFlags(): Promise<void> {
    const draft = this.draft();
    await this.resources.load(
      'flags',
      async () => ({
        fields: await this.flagConfig.loadConfigFields(FLAG_TYPES.filter(type => type !== 'serve')),
        serve: await this.flagConfig.loadServeFlagFields(this.selectedServeType),
      }),
      ({ fields, serve }) => {
        const all: Partial<Record<FlagType, RcConfigOption[]>> = { ...fields, serve };
        for (const type of FLAG_TYPES) {
          const definitions = all[type] ?? [];
          const options = this.optionsGroup(type);
          reconcileDynamicControls(options, definitions, {
            preserveKeys: type === 'serve' ? new Set(['type']) : undefined,
          });
          patchConfigOptions(options, draft.values[type] ?? {}, definitions);
        }
        this.flagFields.set(all);
      }
    );
  }

  /** The serve protocol decides which options exist, so its fields follow the type. */
  async onServeTypeChange(type: string): Promise<void> {
    const normalized = type || SERVE_DEFAULT;
    if (this.selectedServeType === normalized) return;
    this.selectedServeType = normalized;
    this.form.get('serveConfig.options.type')?.setValue(normalized, { emitEvent: false });
    await this.resources.load(
      'serve',
      () => this.flagConfig.loadServeFlagFields(normalized),
      fields => {
        reconcileDynamicControls(this.optionsGroup('serve'), fields, {
          preserveKeys: new Set(['type']),
          prune: true,
        });
        this.flagFields.update(current => ({ ...current, serve: fields }));
      }
    );
  }

  private async loadRemoteFields(): Promise<void> {
    const type = this.remoteForm.controls.type.value;
    if (!type) return;
    await this.resources.load(
      'remote',
      () => this.remoteManagement.getRemoteConfigFields(type),
      definitions => {
        const fields = definitions.map(field => ({ ...field, Required: false }));
        reconcileDynamicControls(this.remoteForm, fields, {
          preserveKeys: new Set(['type']),
          prune: true,
          required: false,
        });
        patchConfigOptions(this.remoteForm, this.draft().values.remote ?? {}, fields);
        this.remoteFields.set(fields);
      }
    );
  }

  private collectFlag(type: FlagType): OptionBlock {
    const block = this.valueMapper.cleanData(
      getOwnOptions(this.optionsGroup(type)),
      this.flagFields()[type] ?? []
    );
    if (type !== 'serve') return block;
    // A serve template without options only carries the protocol when it is not the default.
    const { type: protocol, ...options } = block;
    return Object.keys(options).length || (protocol && protocol !== SERVE_DEFAULT) ? block : {};
  }

  /** Without a provider there is no form: the values the template already has stay as they are. */
  private collectRemote(): OptionBlock {
    const fields = this.remoteFields();
    if (!fields.length) return this.draft().values.remote ?? {};
    const raw = getOwnOptions(this.remoteForm) as OptionBlock;
    delete raw['type'];
    return this.valueMapper.cleanData(raw, fields);
  }

  /** Every section that has options: what the template would be saved with. */
  private collect(): TemplateValues {
    const values: TemplateValues = {};
    for (const type of FLAG_TYPES) {
      const block = this.collectFlag(type);
      if (Object.keys(block).length) values[type] = block;
    }
    const remote = this.collectRemote();
    if (Object.keys(remote).length) values.remote = remote;
    return values;
  }

  select(key: string): void {
    this.activeKey.set(key);
    if (this.sidebarMode() === 'over') this.isSidebarOpen.set(false);
  }

  toggleSearch(): void {
    this.tools.toggle('search');
    this.closeSidebarIfOver();
  }

  toggleCliImport(): void {
    this.tools.toggle('cliImport');
    this.closeSidebarIfOver();
  }

  toggleObscureTool(): void {
    this.tools.toggle('obscure');
    this.closeSidebarIfOver();
  }

  private closeSidebarIfOver(): void {
    if (this.sidebarMode() === 'over') this.isSidebarOpen.set(false);
  }

  applyObscuredValue(key: string, value: string): void {
    const flag = this.activeFlag();
    const scope: FormGroup = flag ? this.optionsGroup(flag) : this.remoteForm;
    const control = scope.get(key);
    if (!control) return;
    control.setValue(value);
    control.markAsDirty();
    control.markAsTouched();
  }

  /** Every imported option goes to the section it belongs to; paths are not part of a template. */
  async onCliImportApply(event: Pick<ImportApplyEvent, 'result'>): Promise<void> {
    const { result } = event;
    if (result.serveSubtype) await this.onServeTypeChange(result.serveSubtype);
    for (const type of FLAG_TYPES) {
      const values = mergeImportedFlags({}, result, type);
      if (Object.keys(values).length)
        patchConfigOptions(this.optionsGroup(type), values, this.flagFields()[type]);
    }
    const remoteValues = mergeImportedFlags({}, result, 'runtimeRemote');
    if (Object.keys(remoteValues).length)
      patchConfigOptions(this.remoteForm, remoteValues, this.remoteFields());
    this.form.markAsDirty();
    this.remoteForm.markAsDirty();
    const imported = result.classified.flatMap(flag =>
      flag.status === 'mapped' && flag.fieldName ? [flag.fieldName] : []
    );
    this.highlightedFields.set(new Set(imported));
    this.tools.close();
    this.notifications.showSuccess(
      this.translate.instant('wizards.cliImport.appliedToast', { count: imported.length })
    );
  }

  retry(): Promise<void> {
    return this.resources.retryFailed();
  }

  save(): void {
    if (!this.canSave()) return;
    const { name, description } = this.meta.getRawValue();
    const values = this.collect();
    this.saved.emit({
      name: name.trim(),
      description: description.trim() || undefined,
      values,
      remoteType: values.remote ? this.remoteForm.controls.type.value || undefined : undefined,
    });
  }
}
