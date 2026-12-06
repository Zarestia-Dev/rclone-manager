import {
  Component,
  HostListener,
  inject,
  ChangeDetectionStrategy,
  signal,
  computed,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EscapeCloseDirective } from '../../../../shared/directives/escape-close.directive';
import { map } from 'rxjs/operators';
import {
  AbstractControl,
  FormArray,
  FormBuilder,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidatorFn,
  Validators,
  ValueChangeEvent,
} from '@angular/forms';
import { NgTemplateOutlet } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSelectModule } from '@angular/material/select';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { SearchContainerComponent } from '../../../../shared/components/search-container/search-container.component';
import { NumberInputComponent } from '../../../../shared/components/number-input/number-input.component';

import { ValidatorRegistryService } from 'src/app/services/ui/validation/validator-registry.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import type { TransferOptionValues } from 'src/app/shared/modals/transfer-options-modal/transfer-options-modal.component';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { LocalStorageService } from 'src/app/services/ui/state/local-storage.service';
import { ConfigSearchService } from 'src/app/services/remote/config-search.service';
import {
  SearchResult,
  SettingMetadata,
  SettingTab,
  PendingChange,
  PendingChangeDisplay,
  ConfigValue,
} from '@app/types';

/** A setting whose choices are the user's templates, not options of the schema. */
/** Categories whose preferences open from their feature, in a window of their own. */
const OWN_WINDOW_CATEGORIES = new Set(['nautilus']);

import { PillDirective } from '../../../../shared/directives/pill.directive';
interface OptionViewModel {
  value: unknown;
  label: string;
}

interface ArrayItemViewModel {
  control: FormControl;
  isInvalid: boolean;
  validationMessage: string;
}

interface SettingViewModel {
  category: string;
  key: string;
  meta: SettingMetadata | undefined;
  control: FormControl | FormArray | undefined;
  label: string;
  description: string;
  categoryDisplayName: string;
  isModified: boolean;
  isInvalid: boolean;
  validationMessage: string;
  arrayItemViewModels: ArrayItemViewModel[];
  options: OptionViewModel[];
}

@Component({
  selector: 'app-preferences-modal',
  hostDirectives: [EscapeCloseDirective],
  imports: [
    ReactiveFormsModule,
    MatSlideToggleModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatIconModule,
    MatButtonModule,
    SearchContainerComponent,
    TranslatePipe,
    NgTemplateOutlet,
    NumberInputComponent,
    PillDirective,
  ],
  templateUrl: './preferences-modal.component.html',
  styleUrls: [
    './preferences-modal.component.scss',
    '../../../../styles/_shared-modal.scss',
    '../../../../shared/components/setting-control/setting-control.component.scss',
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PreferencesModalComponent {
  private readonly fb = inject(FormBuilder);
  private readonly appSettingsService = inject(AppSettingsService);
  private readonly modalService = inject(ModalService);
  private readonly notificationService = inject(NotificationService);
  private readonly backendTranslation = inject(BackendTranslationService);
  private readonly localStorageService = inject(LocalStorageService);
  private readonly fileSystemService = inject(FileSystemService);
  private readonly validatorRegistry = inject(ValidatorRegistryService);
  private readonly translate = inject(TranslateService);
  private readonly dialogRef = inject(MatDialogRef<PreferencesModalComponent>);
  private readonly configSearch = inject(ConfigSearchService);
  /** A category with a window of its own (the file browser's), and that window's title key. */
  private readonly dialogData = inject(MAT_DIALOG_DATA, { optional: true }) as {
    category?: string;
    title?: string;
  } | null;

  settingsForm: FormGroup = this.fb.group({});

  // ── Signals ───────────────────────────────────────────────────────────────

  readonly isLoading = signal(true);
  readonly selectedTabIndex = signal(0);
  readonly bottomTabs = signal(false);
  readonly searchQuery = signal('');
  readonly searchVisible = signal(false);
  readonly pendingRestartChanges = signal<Map<string, PendingChange>>(new Map());
  readonly enrichedOptions = signal<Record<string, SettingMetadata>>({});

  /**
   * Monotonic counter bumped on every form state change (value, status,
   * touched, pristine) and on language change. Read by the view-model
   * `computed()` signals so cached per-setting fields like `isInvalid`,
   * `validationMessage`, and `isModified` stay fresh without per-CD
   * template method calls.
   */
  private readonly formStateVersion = signal(0);

  // Tabs are static; if they become dynamic, derive from a service instead. A tab with a window
  // of its own (opened from its feature) is shown only there.
  readonly tabs: SettingTab[] = [
    { label: 'modals.preferences.tabs.general', icon: 'wrench', key: 'general' },
    { label: 'modals.preferences.tabs.core', icon: 'core', key: 'core' },
    { label: 'modals.preferences.tabs.nautilus', icon: 'folder-open', key: 'nautilus' },
    { label: 'modals.preferences.tabs.developer', icon: 'experiment', key: 'developer' },
  ].filter(tab =>
    this.dialogData?.category
      ? tab.key === this.dialogData.category
      : !OWN_WINDOW_CATEGORIES.has(tab.key)
  );
  /** One category has no tabs to choose from; the header names it instead. */
  readonly title = this.dialogData?.title ?? 'modals.preferences.title';

  // ── Computed Signals ──────────────────────────────────────────────────────

  readonly searchSuggestions = signal<string[]>([]);

  readonly searchResults = computed((): SearchResult[] => {
    const query = this.searchQuery().trim();
    const options = this.enrichedOptions();
    if (!query) return [];

    const results: SearchResult[] = [];
    for (const [fullKey, meta] of Object.entries(options)) {
      const displayName = meta.metadata?.label || meta.metadata?.display_name || '';
      const helpText = meta.metadata?.description || meta.metadata?.help_text || '';
      if (
        this.configSearch.matchesText(
          query,
          [fullKey, displayName, helpText],
          [displayName, helpText].filter(Boolean)
        )
      ) {
        const { category, key } = this.splitKey(fullKey);
        if (this.tabs.some(t => t.key === category)) {
          results.push({ category, key });
        }
      }
    }
    return results;
  });

  readonly selectedTabKey = computed(
    () => this.tabs[this.selectedTabIndex()]?.key ?? this.tabs[0].key
  );

  readonly selectedTabKeys = computed(() => {
    this.enrichedOptions(); // track form rebuilds
    const group = this.settingsForm.get(this.selectedTabKey()) as FormGroup | null;
    // A disabled control is left out of the group's value, but it stays on the tab.
    return group ? Object.keys(group.controls) : [];
  });

  readonly selectedTabViewModels = computed<SettingViewModel[]>(() => {
    this.formStateVersion(); // track form-state changes for cached derived fields
    const category = this.selectedTabKey();
    return this.selectedTabKeys().map(key => this.toSettingViewModel(category, key));
  });

  readonly searchResultViewModels = computed<SettingViewModel[]>(() => {
    this.formStateVersion();
    const vms: SettingViewModel[] = [];
    for (const result of this.searchResults()) {
      const vm = this.toSettingViewModel(result.category, result.key);
      if (vm.control) vms.push(vm);
    }
    return vms;
  });

  readonly isGeneralTab = computed(() => this.selectedTabKey() === 'general');

  /** The options every file browser transfer starts from; they are kept as the dialog saves. */
  async openDefaultTransferOptions(): Promise<void> {
    const values =
      (await this.appSettingsService.getSettingValue<TransferOptionValues>(
        'nautilus.transfer_options'
      )) ?? {};
    this.modalService.openTransferOptions({ mode: 'default', values });
  }
  readonly hasSearchResults = computed(() => !!this.searchQuery().trim());
  readonly hasPendingRestartChanges = computed(() => this.pendingRestartChanges().size > 0);
  readonly pendingChangesCount = computed(() => this.pendingRestartChanges().size);

  readonly pendingChangesList = computed((): PendingChangeDisplay[] =>
    Array.from(this.pendingRestartChanges().values()).map(change => ({
      displayName:
        change.metadata.metadata?.display_name || change.metadata.metadata?.label || change.key,
      category: change.category,
      key: change.key,
      value: change.value,
    }))
  );

  constructor() {
    this.appSettingsService.options$
      .pipe(
        takeUntilDestroyed(),
        map(opts => this.enrichMetadata(opts || {}))
      )
      .subscribe(enriched => {
        this.enrichedOptions.set(enriched);
        const hasData = Object.keys(enriched).length > 0;
        if (hasData) {
          this.buildForm(enriched);
          this.syncDependencies();
        }
        this.isLoading.set(!hasData);
      });

    this.settingsForm.events.pipe(takeUntilDestroyed()).subscribe((event): void => {
      // Enabling a control reports a touch change too, so only a value change may sync.
      if (event instanceof ValueChangeEvent) this.syncDependencies();
      this.formStateVersion.update(v => v + 1);
    });

    this.translate.onLangChange.pipe(takeUntilDestroyed()).subscribe((): void => {
      this.formStateVersion.update(v => v + 1);
    });

    this.populateSearchSuggestions();
    this.onResize();
  }

  // ── Init Helpers ──────────────────────────────────────────────────────────

  private populateSearchSuggestions(): void {
    const keys = ['apiPort', 'startup', 'debug', 'bandwidth'];
    this.translate
      .get(keys.map(k => `modals.preferences.searchSuggestions.${k}`))
      .pipe(takeUntilDestroyed())
      .subscribe(translations => this.searchSuggestions.set(Object.values(translations)));
  }

  @HostListener('window:resize')
  onResize(): void {
    this.bottomTabs.set(window.innerWidth < 540);
  }

  // ── Metadata ──────────────────────────────────────────────────────────────

  private enrichMetadata(
    options: Record<string, SettingMetadata>
  ): Record<string, SettingMetadata> {
    const enriched: Record<string, SettingMetadata> = {};
    for (const [fullKey, meta] of Object.entries(options)) {
      // Data a feature keeps among its settings (the file browser's starred items) is no preference.
      if (meta.metadata?.hidden) continue;
      const [, key] = fullKey.split('.');
      let value_type = meta.value_type || this.inferValueType(meta, key);
      // A 'string' field with options is semantically a 'select' — normalize it
      // so the template switch only needs a single 'select' case.
      if (value_type === 'string' && meta.options?.length) value_type = 'select';
      enriched[fullKey] = { ...meta, value_type };
    }
    return enriched;
  }

  private inferValueType(meta: SettingMetadata, key: string): SettingMetadata['value_type'] {
    if (meta.options?.length) return 'select';
    if (key.includes('bandwidth')) return 'bandwidth';
    if (key.endsWith('_urls') || key.endsWith('_apps')) return 'string[]';
    if (key.includes('path') || key.includes('file') || key.includes('binary')) return 'file';
    if (key.includes('folder') || key.includes('directory')) return 'folder';

    const def = meta.default;
    if (typeof def === 'boolean') return 'bool';
    if (typeof def === 'number') return 'int';
    if (Array.isArray(def)) return 'string[]';

    return 'string' as const;
  }

  // ── Form Building ─────────────────────────────────────────────────────────

  private buildForm(options: Record<string, SettingMetadata>): void {
    for (const fullKey in options) {
      const meta = options[fullKey];
      const { category, key } = this.splitKey(fullKey);

      if (!this.tabs.some(t => t.key === category)) continue;

      let categoryGroup = this.settingsForm.get(category) as FormGroup;
      if (!categoryGroup) {
        categoryGroup = this.fb.group({});
        this.settingsForm.addControl(category, categoryGroup);
      }

      const existingControl = categoryGroup.get(key);
      const validators = this.getValidators(meta, fullKey);

      if (existingControl) {
        if (!existingControl.dirty && !this.valuesEqual(existingControl.value, meta.value)) {
          if (existingControl instanceof FormArray && meta.value_type === 'string[]') {
            this.resetControlValue(existingControl, meta.value, meta);
          } else {
            existingControl.setValue(meta.value, { emitEvent: false });
          }
        }
      } else {
        const control: FormControl | FormArray =
          meta.value_type === 'string[]'
            ? this.fb.array(
                ((meta.value || []) as string[]).map(val =>
                  this.fb.control(val, this.getItemValidators(meta))
                ),
                validators
              )
            : this.fb.control(meta.value, validators);
        categoryGroup.addControl(key, control);
      }
    }
  }

  /** A setting that depends on another is enabled only while that one is on. */
  private syncDependencies(): void {
    for (const [fullKey, meta] of Object.entries(this.enrichedOptions())) {
      const parent = meta.metadata?.depends_on;
      if (!parent) continue;
      const { category, key } = this.splitKey(fullKey);
      const parentKey = this.splitKey(parent);
      const control = this.getFormControl(category, key);
      const parentControl = this.getFormControl(parentKey.category, parentKey.key);
      if (parentControl && !parentControl.value) control?.disable({ emitEvent: false });
      else control?.enable({ emitEvent: false });
    }
  }

  private normalizeValue(val: unknown): string {
    return val === null || val === undefined || val === '' ? '' : String(val);
  }

  private valuesEqual(a: unknown, b: unknown): boolean {
    if (Array.isArray(a) && Array.isArray(b)) {
      return a.length === b.length && a.every((val, idx) => val === b[idx]);
    }
    return this.normalizeValue(a) === this.normalizeValue(b);
  }

  // ── Form Event Handlers ───────────────────────────────────────────────────

  onBlur(category: string, key: string): void {
    this.commitSetting(category, key);
  }

  onValueChange(category: string, key: string): void {
    this.commitSetting(category, key);
  }

  private commitSetting(category: string, key: string): void {
    const control = this.getFormControl(category, key);
    if (control?.valid) this.updateSetting(category, key, control.value);
  }

  // ── Validators ────────────────────────────────────────────────────────────

  private getItemValidators(meta: SettingMetadata): ValidatorFn[] {
    return meta.reserved?.length ? [this.createReservedValidator(meta.reserved)] : [];
  }

  private createReservedValidator(reserved: string[]): ValidatorFn {
    return (control: AbstractControl): Record<string, unknown> | null => {
      const value = control.value;
      if (!value) return null;
      const isReserved = reserved.some(
        r => value === r || value.startsWith(r + '=') || value.startsWith(r + ' ')
      );
      return isReserved ? { reserved: { value, reservedValues: reserved } } : null;
    };
  }

  private getValidators(meta: SettingMetadata, fullKey: string): ValidatorFn[] {
    const validators: ValidatorFn[] = [];
    if (meta.metadata?.required) validators.push(Validators.required);

    switch (meta.value_type) {
      case 'int':
        validators.push(this.validatorRegistry.integerValidator());
        if (meta.min !== undefined) validators.push(Validators.min(meta.min));
        if (meta.max !== undefined) validators.push(Validators.max(meta.max));
        break;
      case 'string[]':
        if (fullKey === 'core.connection_check_urls') {
          const v = this.validatorRegistry.getValidator('urlList');
          if (v) validators.push(v);
        }
        break;
      case 'bandwidth': {
        const v = this.validatorRegistry.getValidator('bandwidthFormat');
        if (v) validators.push(v);
        break;
      }
    }
    return validators;
  }

  // ── Settings CRUD ─────────────────────────────────────────────────────────

  updateSetting(category: string, key: string, value: ConfigValue): void {
    const control = this.getFormControl(category, key);
    if (!control?.valid) return;

    const meta = this.getMetadata(category, key);
    let finalValue = value;

    if (meta.value_type === 'int' && typeof finalValue === 'string' && finalValue.trim() !== '') {
      finalValue = parseInt(finalValue, 10);
    }

    if (meta.value_type === 'string[]' && Array.isArray(finalValue)) {
      finalValue = finalValue.filter(item => item && String(item).trim() !== '');
    }

    const changeKey = `${category}.${key}`;
    if (meta.metadata?.engine_restart) {
      if (this.valuesEqual(meta.value, finalValue)) {
        this.deletePendingChange(changeKey);
      } else {
        this.setPendingChange(changeKey, { category, key, value: finalValue, metadata: meta });
      }
    } else if (!this.valuesEqual(meta.value, finalValue)) {
      this.appSettingsService.saveSetting(category, key, finalValue).catch(error => {
        this.notificationService.showError(this.backendTranslation.translateBackendMessage(error));
        this.resetControlValue(control, meta.value, meta);
      });
    }
  }

  async resetSetting(category: string, key: string): Promise<void> {
    const meta = this.getMetadata(category, key);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const defaultValue = (meta as any).default;
    const control = this.getFormControl(category, key);
    if (control) this.resetControlValue(control, defaultValue, meta);

    const changeKey = `${category}.${key}`;
    if (meta.metadata?.engine_restart) {
      this.setPendingChange(changeKey, { category, key, value: defaultValue, metadata: meta });
    } else {
      try {
        await this.appSettingsService.resetSetting(category, key);
      } catch (error) {
        console.error(`Failed to reset setting ${changeKey}`, error);
      }
    }
  }

  isModified(category: string, key: string): boolean {
    const meta = this.getMetadata(category, key);
    const control = this.getFormControl(category, key);
    if (!meta || !control) return false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return !this.valuesEqual((meta as any).default, control.value);
  }

  async resetSettings(): Promise<void> {
    try {
      await this.appSettingsService.resetSettings();
      this.localStorageService.clearAll();
    } catch (error) {
      console.error('Error resetting settings:', error);
    }
  }

  async savePendingChanges(): Promise<void> {
    if (!this.hasPendingRestartChanges()) return;
    try {
      await Promise.all(
        Array.from(this.pendingRestartChanges().values()).map(({ category, key, value }) =>
          this.appSettingsService.saveSetting(category, key, value)
        )
      );
      this.clearPendingChanges();
    } catch (error) {
      console.error('Error saving pending changes:', error);
    }
  }

  discardPendingChanges(): void {
    for (const change of this.pendingRestartChanges().values()) {
      const originalValue = this.getMetadata(change.category, change.key).value;
      const control = this.getFormControl(change.category, change.key);
      if (control) this.resetControlValue(control, originalValue, change.metadata);
    }
    this.clearPendingChanges();
  }

  // ── Pending Change Map Helpers ────────────────────────────────────────────

  private setPendingChange(key: string, change: PendingChange): void {
    this.pendingRestartChanges.update(map => new Map(map).set(key, change));
  }

  private deletePendingChange(key: string): void {
    this.pendingRestartChanges.update(map => {
      const next = new Map(map);
      next.delete(key);
      return next;
    });
  }

  private clearPendingChanges(): void {
    this.pendingRestartChanges.set(new Map());
  }

  // ── Control Helpers ───────────────────────────────────────────────────────

  private resetControlValue(
    control: FormControl | FormArray,
    value: unknown,
    meta: SettingMetadata
  ): void {
    if (control instanceof FormArray) {
      const itemValidators = this.getItemValidators(meta);
      control.clear();
      (Array.isArray(value) ? value : []).forEach(val =>
        control.push(this.fb.control(val, itemValidators))
      );
    } else {
      control.setValue(value, { emitEvent: false });
    }
  }

  getFormControl(category: string, key: string): FormControl | FormArray {
    return this.settingsForm.get(category)?.get(key) as FormControl | FormArray;
  }

  getArrayItemControl(category: string, key: string, index: number): FormControl {
    return (this.getFormControl(category, key) as FormArray).at(index) as FormControl;
  }

  getArrayControls(category: string, key: string): AbstractControl[] {
    return (this.getFormControl(category, key) as FormArray).controls;
  }

  getMetadata(category: string, key: string): SettingMetadata {
    return this.enrichedOptions()[`${category}.${key}`];
  }

  isControlInvalid(category: string, key: string, index?: number): boolean {
    const ctrl =
      index !== undefined
        ? this.getArrayItemControl(category, key, index)
        : this.getFormControl(category, key);
    return !!ctrl && ctrl.invalid && ctrl.touched;
  }

  // ── Display Helpers ───────────────────────────────────────────────────────

  private splitKey(fullKey: string): { category: string; key: string } {
    const [category, key] = fullKey.split('.');
    return { category, key };
  }

  getCategoryDisplayName(category: string): string {
    const tab = this.tabs.find(t => t.key === category);
    return tab
      ? this.translate.instant(tab.label)
      : category.charAt(0).toUpperCase() + category.slice(1);
  }

  getSettingLabel(_category: string, _key: string, meta: SettingMetadata): string {
    const labelKey = meta.metadata?.label || meta.metadata?.display_name;
    return labelKey ? this.translate.instant(labelKey) : _key;
  }

  getSettingDescription(_category: string, _key: string, meta: SettingMetadata): string {
    const descKey = meta.metadata?.description || meta.metadata?.help_text;
    return descKey ? this.translate.instant(descKey) : '';
  }

  getOptionLabel(option: unknown): string {
    const opt = option as { label?: unknown };
    return this.translate.instant(String(opt?.label ?? option));
  }

  getValidationMessage(category: string, key: string, index?: number): string {
    const ctrl =
      index !== undefined
        ? this.getArrayItemControl(category, key, index)
        : this.getFormControl(category, key);

    if (!ctrl?.errors) return '';

    const meta = this.getMetadata(category, key);
    const t = (k: string, p?: object): string =>
      this.translate.instant(`modals.preferences.validation.${k}`, p);

    if (ctrl.hasError('required')) return t('required');
    if (ctrl.hasError('integer')) return t('integer');
    if (ctrl.hasError('min')) return t('min', { val: meta.min });
    if (ctrl.hasError('max')) return t('max', { val: meta.max });
    if (ctrl.hasError('invalidPath')) return t('invalidPath');
    if (ctrl.hasError('bandwidth')) return t('bandwidth');
    if (ctrl.hasError('urlArray')) return t('urlArray');
    if (ctrl.hasError('reserved')) return t('reserved', { value: ctrl.errors['reserved'].value });
    return t('invalid');
  }

  private toSettingViewModel(category: string, key: string): SettingViewModel {
    const meta = this.enrichedOptions()[`${category}.${key}`];
    const control = this.settingsForm.get(category)?.get(key) as
      FormControl | FormArray | undefined;

    const arrayItemViewModels: ArrayItemViewModel[] = [];
    if (control instanceof FormArray) {
      control.controls.forEach((child, index) => {
        const itemControl = child as FormControl;
        arrayItemViewModels.push({
          control: itemControl,
          isInvalid: !!itemControl && itemControl.invalid && itemControl.touched,
          validationMessage: this.getValidationMessage(category, key, index),
        });
      });
    }

    const options: OptionViewModel[] = [];
    if (meta?.options?.length) {
      for (const option of meta.options) {
        const opt = option as { label?: unknown; value?: unknown };
        options.push({
          value: opt?.value ?? option,
          label: this.getOptionLabel(option),
        });
      }
    }

    return {
      category,
      key,
      meta,
      control,
      label: meta ? this.getSettingLabel(category, key, meta) : key,
      description: meta ? this.getSettingDescription(category, key, meta) : '',
      categoryDisplayName: this.getCategoryDisplayName(category),
      isModified: this.isModified(category, key),
      isInvalid: this.isControlInvalid(category, key),
      validationMessage: this.getValidationMessage(category, key),
      arrayItemViewModels,
      options,
    };
  }

  scrollToPendingChanges(): void {
    document.querySelector('.pending-changes-section')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  }

  // Template utilities — Array.isArray / casting can't be called directly in Angular templates.
  isArray(value: unknown): boolean {
    return Array.isArray(value);
  }

  asArray(value: unknown): unknown[] {
    return value as unknown[];
  }

  // ── Keyboard & Search ─────────────────────────────────────────────────────

  onSearchTextChange(searchText: string): void {
    this.searchQuery.set(searchText);
  }

  toggleSearch(): void {
    this.searchVisible.update(v => !v);
    if (!this.searchVisible()) this.onSearchTextChange('');
  }

  selectTab(index: number): void {
    this.selectedTabIndex.set(index);
  }

  /**
   * Arrow keys, Home and End move between the tabs, as in any tab list. Only the selected tab
   * is in the Tab order, so without this the other tabs cannot be reached by keyboard.
   */
  protected onTabKey(event: KeyboardEvent): void {
    const count = this.tabs.length;
    const index = this.selectedTabIndex();
    const next = {
      ArrowRight: (index + 1) % count,
      ArrowLeft: (index - 1 + count) % count,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    this.selectTab(next);
    const buttons = (
      event.currentTarget as HTMLElement
    ).parentElement?.querySelectorAll<HTMLElement>('[role="tab"]');
    buttons?.[next]?.focus();
  }

  onPathInput(category: string, key: string): void {
    this.getFormControl(category, key).updateValueAndValidity();
  }

  // ── File / Folder Picker ──────────────────────────────────────────────────

  async openPicker(category: string, key: string, type: 'file' | 'folder'): Promise<void> {
    const result = await (type === 'file'
      ? this.fileSystemService.selectFile()
      : this.fileSystemService.selectFolder());
    if (result) this.getFormControl(category, key).setValue(result);
  }

  // Array Actions

  addArrayItem(category: string, key: string): void {
    const control = this.getFormControl(category, key) as FormArray;
    const meta = this.getMetadata(category, key);
    control.push(this.fb.control('', this.getItemValidators(meta)));
  }

  removeArrayItem(category: string, key: string, index: number): void {
    const control = this.getFormControl(category, key) as FormArray;
    control.removeAt(index);
    this.updateSetting(category, key, control.value);
  }

  close(): void {
    this.dialogRef.close();
  }
}
