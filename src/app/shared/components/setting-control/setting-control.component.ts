import { translateRcloneOption } from 'src/app/services/i18n/rclone-option-translation';
import * as validationUtils from 'src/app/shared/validators';
import {
  Component,
  ChangeDetectionStrategy,
  inject,
  signal,
  DestroyRef,
  effect,
  input,
  output,
  computed,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  AbstractControl,
  ControlValueAccessor,
  FormArray,
  FormControl,
  NG_VALUE_ACCESSOR,
  NG_VALIDATORS,
  ValidationErrors,
  Validator,
  ReactiveFormsModule,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule, provideNativeDateAdapter } from '@angular/material/core';
import { MatTimepickerModule } from '@angular/material/timepicker';
import { RcConfigOption, SENSITIVE_KEYS } from '@app/types';
import { Subscription, map } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LineBreaksPipe } from '@app/pipes';
import { NumberInputComponent } from '../number-input/number-input.component';
import { HighlightComponent } from '../highlight/highlight.component';
import { ListFieldComponent } from '../list-field/list-field.component';
import { PathPickButtonComponent } from '../path-pick-button/path-pick-button.component';
import { SettingRowComponent, SettingRowLayout } from '../setting-row/setting-row.component';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { RcloneValueMapperService } from 'src/app/services/remote/rclone-value-mapper.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { ValidatorRegistryService } from 'src/app/services/ui/validation/validator-registry.service';
import {
  isConvertibleType,
  isJsonArrayType,
  isArrayType,
  isIntType,
  isFloatType,
  deepEqual,
} from 'src/app/shared/utils';
import {
  getConfigOptionFlags,
  hasHighlight,
  isFlagSearch,
  resolveOptionExamples,
} from 'src/app/services/remote/utils/remote-config.utils';

const DUMP_FLAGS_FALLBACK: readonly string[] = [
  'headers',
  'bodies',
  'requests',
  'responses',
  'auth',
  'filters',
  'goroutines',
  'openfiles',
  'mapper',
];

const ENCODING_FLAGS: readonly string[] = [
  'Slash',
  'BackSlash',
  'Del',
  'Ctl',
  'InvalidUtf8',
  'Dot',
  'LeftSpace',
  'RightSpace',
  'LeftCrLfHtVt',
  'RightCrLfHtVt',
  'LeftPeriod',
  'LeftTilde',
  'LtGt',
  'DoubleQuote',
  'SingleQuote',
  'BackQuote',
  'Dollar',
  'Colon',
  'Question',
  'Asterisk',
  'Pipe',
  'Hash',
  'Percent',
  'CrLf',
  'SquareBracket',
  'Semicolon',
  'Exclamation',
].sort();

/**
 * Splits an option's help into the line the row shows under its title and the rest, which the
 * details show. Both stay as written (markdown): the row and the details turn them into text.
 */
export function summarizeHelp(help: string): { summary: string; rest: string } {
  const [first = '', ...others] = help.trim().split(/\\n|\r?\n/);
  return { summary: first.trim(), rest: others.join('\n').trim() };
}

@Component({
  selector: 'app-setting-control',
  imports: [
    NgTemplateOutlet,
    ReactiveFormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatAutocompleteModule,
    MatSlideToggleModule,
    MatIconModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatDatepickerModule,
    MatNativeDateModule,
    MatTimepickerModule,
    LineBreaksPipe,
    TranslatePipe,
    NumberInputComponent,
    SettingRowComponent,
    HighlightComponent,
    ListFieldComponent,
    PathPickButtonComponent,
  ],
  templateUrl: './setting-control.component.html',
  styleUrl: './setting-control.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: SettingControlComponent, multi: true },
    { provide: NG_VALIDATORS, useExisting: SettingControlComponent, multi: true },
    provideNativeDateAdapter(),
  ],
})
export class SettingControlComponent implements ControlValueAccessor, Validator {
  private readonly valueMapper = inject(RcloneValueMapperService);
  private readonly validatorRegistry = inject(ValidatorRegistryService);
  private readonly appSettingsService = inject(AppSettingsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly remoteService = inject(RemoteManagementService);
  private readonly translate = inject(TranslateService);

  // Inputs / Outputs
  readonly option = input<RcConfigOption | null>(null);
  readonly optionOverrides = input<Record<string, Partial<RcConfigOption>>>({});
  readonly provider = input<string | null>(null);
  /** Shows the rclone flag and the default in the details. */
  readonly showFlag = input(true);
  /** The search query that brought the option here: what it matches is marked. */
  readonly highlight = input('');
  /** A flag query is answered by the flag alone, so it marks no word of the title or the help. */
  protected readonly textHighlight = computed(() =>
    isFlagSearch(this.highlight()) ? '' : this.highlight()
  );
  readonly showObscureButton = input(true);
  readonly isDisabled = signal(false);

  readonly flagNames = computed(() => {
    const opt = this.mergedOption();
    return opt ? getConfigOptionFlags(opt, this.provider()) : [];
  });

  readonly valueCommit = output<void>();
  readonly valueChanged = output<boolean>();

  // Reactive state
  readonly restrictMode = signal(true);
  readonly control = signal<AbstractControl | null>(null);
  readonly dateControl = signal<FormControl<Date | null>>(new FormControl<Date | null>(null));
  readonly timeControl = signal<FormControl<Date | null>>(new FormControl<Date | null>(null));
  readonly isObscuring = signal(false);

  // Signal-backed list of FormArray controls — zoneless CD picks up add/remove.
  readonly formArrayControls = signal<FormControl[]>([]);

  readonly isValueChanged = computed(() => {
    const ctrl = this.control();
    this.controlValueVersion();
    if (!ctrl) return false;
    return !this.valuesEqual(ctrl.value, this.uiDefaultValue());
  });

  private readonly controlValueVersion = signal(0);

  /** The option holds a secret: rclone says so, or its name does. */
  readonly isPasswordField = computed(() => {
    const opt = this.mergedOption();
    if (!opt) return false;
    if (opt.IsPassword || opt.Sensitive) return true;
    // A path to a key file is not the key: its name must not mask it.
    if (opt.IsPath) return false;
    const name = opt.Name.toLowerCase();
    return SENSITIVE_KEYS.some(key => name.includes(key.toLowerCase()));
  });

  /** A secret is masked and kept off the clipboard while the restrict setting is on. */
  readonly isSensitiveField = computed(() => this.restrictMode() && this.isPasswordField());

  /** rclone obscures only the options it marks as passwords, not every field that looks secret. */
  readonly isObscurable = computed(() => !!this.mergedOption()?.IsPassword);

  readonly hasObscurableValue = computed(() => {
    const ctrl = this.control();
    this.controlValueVersion(); // track reactive updates
    if (!ctrl) return false;
    const val = ctrl.value;
    if (val === null || val === undefined) return false;
    if (typeof val === 'string') return val.trim().length > 0;
    if (Array.isArray(val)) return val.length > 0 && val.some(v => String(v).trim().length > 0);
    return Boolean(val);
  });

  readonly displayDefault = computed(() => {
    const val = this.uiDefaultValue();
    if (val === null || val === undefined || val === '') {
      return this.translate.instant('shared.settingControl.none');
    }
    return Array.isArray(val) ? val.join(', ') || '[]' : String(val);
  });

  // Computed
  readonly mergedOption = computed(
    () => {
      const opt = this.option();
      if (!opt) return null;
      const caller = this.optionOverrides()[opt.Name] ?? {};
      return { ...opt, ...caller } as RcConfigOption;
    },
    { equal: deepEqual }
  );

  /** The option's title as its row shows it; its raw name (vfs_cache_mode) is not what anyone sees. */
  readonly title = computed(() => this.translateOption('title'));
  readonly help = computed(() => summarizeHelp(this.translateOption('help')));
  readonly detailsOpen = signal(false);
  readonly hasDetails = computed(
    () => this.showFlag() || !!this.help().rest || !!this.mergedOption()?.Exec
  );

  readonly rowLayout = computed<SettingRowLayout>(() => {
    switch (this.controlType()) {
      case 'bool':
        return 'inline';
      case 'numeric':
        return 'compact';
      case 'time':
      case 'array':
      case 'tristate':
        return 'block';
      case 'input':
        // A duration or a size is short; any other text may be a path or a token.
        return isConvertibleType(this.mergedOption()?.Type ?? '') ? 'field' : 'block';
      default:
        return 'field';
    }
  });

  readonly isMultiselectOption = computed(() => {
    const opt = this.mergedOption();
    if (!opt) return false;
    if (isArrayType(opt.Type)) return true;
    return (
      (opt.Name === 'scope' || opt.Help?.toLowerCase().includes('comma separated list')) &&
      !!opt.Examples?.length
    );
  });

  readonly uiDefaultValue = computed(() => {
    const opt = this.mergedOption();
    return opt ? this.calculateDefaultValue(opt) : '';
  });

  private translateOption(type: 'title' | 'help'): string {
    const opt = this.mergedOption();
    if (!opt) return '';
    return translateRcloneOption(
      opt.TranslationKey || opt.Name,
      type,
      type === 'title' ? opt.FieldName || opt.Name : opt.Help,
      key => this.translate.instant(key),
      this.provider()
    );
  }

  /** The error shows once the user has touched the field. */
  protected showError(): boolean {
    const ctrl = this.control();
    return !!ctrl && ctrl.invalid && ctrl.touched;
  }

  readonly controlError = computed<string | null>(() => {
    const ctrl = this.control();
    this.controlValueVersion(); // track value changes (validator re-runs)
    const errors = ctrl?.errors as Record<string, { message?: string }> | undefined;
    if (!errors) return null;
    const keys = [
      'required',
      'integer',
      'float',
      'duration',
      'sizeSuffix',
      'bwTimetable',
      'fileMode',
      'time',
      'enum',
    ];
    for (const key of keys) {
      const message = errors[key]?.message;
      if (message) return message;
    }
    return this.translate.instant('shared.settingControl.errors.invalidValue');
  });

  readonly controlOptionsList = computed<{ Value: string; Help?: string; Description?: string }[]>(
    () => {
      const opt = this.mergedOption();
      if (!opt) return [];
      const examples = resolveOptionExamples(opt);
      if (examples.length) return examples;
      const names =
        opt.Type === 'Encoding'
          ? ENCODING_FLAGS
          : opt.Type === 'DumpFlags'
            ? DUMP_FLAGS_FALLBACK
            : [];
      return names.map(Value => ({ Value }));
    }
  );

  readonly controlType = computed<
    | 'numeric'
    | 'bool'
    | 'time'
    | 'tristate'
    | 'multiSelect'
    | 'autocomplete'
    | 'select'
    | 'array'
    | 'input'
  >(() => {
    const opt = this.mergedOption();
    if (!opt) return 'input';

    if (this.isNumericType()) return 'numeric';

    switch (opt.Type) {
      case 'bool':
        return 'bool';
      case 'Time':
        return 'time';
      case 'Tristate':
        return 'tristate';
    }

    const options = this.controlOptionsList();
    const isMulti = this.isMultiselectOption();

    if (this.hasBitsComboExamples()) {
      return 'select';
    }

    if (options.length > 0) {
      if (isMulti || opt.Type === 'Encoding' || opt.Type === 'DumpFlags') {
        return 'multiSelect';
      }
      if (opt.Exclusive === false || isConvertibleType(opt.Type)) {
        return 'autocomplete';
      }
      return 'select';
    }

    if (isMulti) {
      return 'array';
    }

    return 'input';
  });

  readonly selectedLabel = computed<string>(() => {
    const ctrl = this.control();
    const opt = this.mergedOption();
    this.controlValueVersion(); // track value changes
    if (!ctrl || !opt) return '';

    const rawValue = ctrl.value;
    let value: unknown;
    if (Array.isArray(rawValue)) {
      if (rawValue.length === 0) return '';
      value = rawValue[0];
    } else {
      value = rawValue;
    }

    if (value === null || value === undefined) return '';

    const match = this.controlOptionsList().find(example => example.Value === value);
    if (match) return this.translate.instant(match.Help || match.Value);
    return value === '' ? '' : String(value);
  });

  // ControlValueAccessor
  private onChange: (value: unknown) => void = () => {
    /* empty */
  };
  private onTouched: () => void = () => {
    /* empty */
  };
  private onValidatorChange: () => void = () => {
    /* registered by Angular forms */
  };
  private controlSubscriptions = new Subscription();
  private openedBySearch = false;
  private pendingWriteValue: unknown = undefined;
  private hasPendingWrite = false;

  constructor() {
    this.appSettingsService
      .selectSetting('general.restrict')
      .pipe(
        map(setting => (setting?.value as boolean) ?? true),
        takeUntilDestroyed()
      )
      .subscribe(val => this.restrictMode.set(val));

    effect(() => {
      if (this.mergedOption()) untracked(() => this.createControl());
    });

    // A search that matches only what the details hold (the flag, the rest of the help) shows
    // nothing unless they are open. They close again when the search no longer needs them, or ends.
    effect(() => {
      const query = this.highlight();
      const words = this.textHighlight();
      const { summary, rest } = this.help();
      const shown = [this.title(), summary];
      const needed =
        !!query &&
        !shown.some(text => hasHighlight(text, words)) &&
        (hasHighlight(rest, words) ||
          (this.showFlag() && this.flagNames().some(flag => hasHighlight(flag, query))));
      if (needed) {
        this.detailsOpen.set(true);
        this.openedBySearch = true;
      } else if (this.openedBySearch) {
        this.detailsOpen.set(false);
        this.openedBySearch = false;
      }
    });

    this.destroyRef.onDestroy(() => {
      this.controlSubscriptions.unsubscribe();
    });
  }

  // Core logic

  private calculateDefaultValue(option: RcConfigOption): unknown {
    if (this.isMultiselectOption()) {
      if (isJsonArrayType(option.Type) && Array.isArray(option.Default)) return option.Default;
      const delimiter = option.Type === 'SpaceSepList' ? /\s+/ : ',';
      return this.splitToArray(option.DefaultStr, delimiter);
    }
    switch (option.Type) {
      case 'bool': {
        const def = option.Default ?? option.DefaultStr;
        return def === true || String(def).toLowerCase() === 'true';
      }
      case 'Tristate':
        return this.valueMapper.parseTristate(option.Default ?? option.DefaultStr);
      case 'Bits':
        if (this.isBitsWithCombos(option)) return option.DefaultStr ?? '';
        return this.splitToArray(option.DefaultStr, ',');
      case 'Encoding':
      case 'CommaSepList':
      case 'DumpFlags':
        return this.splitToArray(option.DefaultStr, ',');
      case 'SpaceSepList':
        return this.splitToArray(option.DefaultStr, /\s+/);
      case '[]string':
      case 'List':
      case 'stringArray':
        return Array.isArray(option.Default) && option.Default.length > 0
          ? option.Default.map(v => v ?? '')
          : Array.isArray(option.Value) && option.Value.length > 0
            ? option.Value.map(v => v ?? '')
            : [];
      default:
        return option.DefaultStr ?? '';
    }
  }

  private splitToArray(str: string | undefined, delimiter: string | RegExp): string[] {
    if (!str || str === '[]' || str === 'null') return [];
    return str
      .split(delimiter)
      .map(v => v.trim())
      .filter(v => Boolean(v) && v !== '[]' && v !== 'null');
  }

  private valuesEqual(current: unknown, defaultVal: unknown): boolean {
    const optType = this.mergedOption()?.Type;

    if (optType === 'Tristate') {
      return current === defaultVal;
    }

    if (this.isMultiselectOption() || isArrayType(optType ?? '')) {
      const toArray = (v: unknown): string[] => {
        if (Array.isArray(v))
          return v
            .map(String)
            .map(s => s.trim())
            .filter(s => Boolean(s) && s !== '[]');
        if (typeof v === 'string') {
          const delimiter = optType === 'SpaceSepList' ? /\s+/ : ',';
          return this.splitToArray(v, delimiter);
        }
        if (v === null || v === undefined) return [];
        return [String(v)].filter(s => Boolean(s) && s !== '[]');
      };

      const currArr = toArray(current);
      const defArr = toArray(defaultVal);
      if (currArr.length !== defArr.length) return false;
      const sortedCurr = [...currArr].sort();
      const sortedDef = [...defArr].sort();
      return sortedCurr.every((val, idx) => val === sortedDef[idx]);
    }

    if (optType === 'bool') {
      const toBool = (v: unknown): boolean => v === true || String(v).toLowerCase() === 'true';
      return toBool(current) === toBool(defaultVal);
    }

    const isEmpty = (v: unknown): boolean =>
      v === null || v === undefined || String(v).trim() === '';
    if (isEmpty(current) && isEmpty(defaultVal)) return true;

    return String(current).toLowerCase() === String(defaultVal).toLowerCase();
  }

  resetToDefault(): void {
    const ctrl = this.control();
    if (!ctrl) return;
    ctrl.markAsDirty();

    const defaultValue = this.uiDefaultValue();

    if (ctrl instanceof FormArray) {
      const defaultArr = Array.isArray(defaultValue) ? (defaultValue as unknown[]) : [];
      ctrl.clear({ emitEvent: false });
      defaultArr.forEach(val => ctrl.push(new FormControl(val), { emitEvent: false }));
      this.syncFormArrayControls(ctrl);
      this.onChange(this.prepareValueForBackend(ctrl.value));
      this.controlValueVersion.update(v => v + 1);
      this.valueChanged.emit(false);
      this.commitValue();
      return;
    }

    ctrl.setValue(defaultValue);
    this.commitValue();
  }

  /** A click on a switch's text works as a click on the switch. */
  protected toggleBool(): void {
    const ctrl = this.control();
    if (!ctrl || this.isDisabled()) return;
    ctrl.setValue(!ctrl.value);
    ctrl.markAsDirty();
    this.commitValue();
  }

  preventClipboardOnSensitive(e: ClipboardEvent): void {
    if (this.isSensitiveField() && (e.type === 'copy' || e.type === 'cut')) {
      e.preventDefault();
    }
  }

  // ControlValueAccessor implementation

  writeValue(value: unknown): void {
    const ctrl = this.control();
    if (!ctrl) {
      this.pendingWriteValue = value;
      this.hasPendingWrite = true;
      return;
    }

    const internalValue = this.prepareValueForControl(value);
    if (ctrl instanceof FormArray) {
      const arrayValue = Array.isArray(internalValue) ? internalValue : [];
      if (ctrl.length !== arrayValue.length) {
        ctrl.clear({ emitEvent: false });
        arrayValue.forEach(v => ctrl.push(new FormControl(v), { emitEvent: false }));
        this.syncFormArrayControls(ctrl);
      } else {
        arrayValue.forEach((v, i) => ctrl.at(i).setValue(v, { emitEvent: false }));
      }
    } else {
      ctrl.setValue(internalValue, { emitEvent: false });
      if (this.mergedOption()?.Type === 'Time') {
        this.updateSplitFromControl(internalValue);
      }
    }
    this.controlValueVersion.update(v => v + 1);
  }

  private prepareValueForControl(value: unknown): unknown {
    const opt = this.mergedOption();
    if (!opt) return value;

    if ((value === null || value === undefined) && opt.Type !== 'Tristate') {
      value = this.uiDefaultValue();
    }

    if (isConvertibleType(opt.Type)) {
      return typeof value === 'number'
        ? this.valueMapper.machineToHuman(value, opt.Type, opt.ValueStr)
        : value || opt.ValueStr || opt.DefaultStr || '';
    }

    if (this.isMultiselectOption()) {
      if (this.isBitsWithCombos(opt)) {
        return typeof value === 'string' ? value : opt.ValueStr || opt.DefaultStr || '';
      }
      if (typeof value === 'number') {
        const delimiter = opt.Type === 'SpaceSepList' ? /\s+/ : ',';
        return this.splitToArray(opt.ValueStr || opt.DefaultStr || '', delimiter);
      }
      const delimiter = opt.Type === 'SpaceSepList' ? /\s+/ : ',';
      return typeof value === 'string'
        ? this.splitToArray(value, delimiter)
        : Array.isArray(value)
          ? value
          : [];
    }

    if (opt.Type === 'bool') return value === true || String(value).toLowerCase() === 'true';
    if (opt.Type === 'Tristate') return this.valueMapper.parseTristate(value);
    if (isJsonArrayType(opt.Type)) {
      if (Array.isArray(value)) return value;
      if (typeof value === 'string' && value.trim()) {
        return this.splitToArray(value, ',');
      }
      return [];
    }
    if (typeof value === 'number' && opt.Examples?.length) {
      return opt.ValueStr || opt.DefaultStr || '';
    }

    return value;
  }

  commitValue(): void {
    this.valueCommit.emit();
  }

  registerOnChange(fn: (value: unknown) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  validate(): ValidationErrors | null {
    return this.control()?.errors ?? null;
  }

  registerOnValidatorChange(fn: () => void): void {
    this.onValidatorChange = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.isDisabled.set(disabled);
    for (const control of [this.control(), this.dateControl(), this.timeControl()]) {
      if (disabled) control?.disable({ emitEvent: false });
      else control?.enable({ emitEvent: false });
    }
  }

  // Control creation

  private createControl(): void {
    this.controlSubscriptions.unsubscribe();
    this.controlSubscriptions = new Subscription();

    const previous = this.control()?.value;
    const opt = this.mergedOption();
    if (!opt) return;

    const validators = this.getValidators(opt);
    const isArray = this.controlType() === 'array';

    if (isArray) {
      const initial = this.getInitialArrayValue(opt);
      const formArray = new FormArray(
        initial.map(v => new FormControl(v)),
        validators
      );
      this.control.set(formArray);
      this.syncFormArrayControls(formArray);
    } else {
      this.control.set(new FormControl(this.getInitialValue(opt), validators));
    }

    this.subscribeToChanges();

    if (this.hasPendingWrite) {
      this.writeValue(this.pendingWriteValue);
      this.hasPendingWrite = false;
      this.pendingWriteValue = undefined;
    } else if (previous !== undefined) {
      this.writeValue(previous);
    }
    this.setDisabledState(this.isDisabled());
    this.onValidatorChange();

    // Bump version so isValueChanged computed re-evaluates for the new control.
    this.controlValueVersion.update(v => v + 1);
  }

  private syncFormArrayControls(ctrl: FormArray): void {
    this.formArrayControls.set([...ctrl.controls] as FormControl[]);
  }

  private getInitialArrayValue(opt: RcConfigOption): string[] {
    if (isJsonArrayType(opt.Type)) {
      if (Array.isArray(opt.Value) && opt.Value.length > 0)
        return opt.Value.filter((v): v is string => !!v);
      if (Array.isArray(opt.Default) && opt.Default.length > 0)
        return (opt.Default as unknown[]).filter((v): v is string => !!v);
      if (opt.Type !== 'CommaSepList' && opt.Type !== 'SpaceSepList') return [];
    }
    const initial = this.getInitialValue(opt);
    return Array.isArray(initial) ? initial.map(String) : [];
  }

  private getInitialValue(opt: RcConfigOption): unknown {
    if (opt.Type === 'bool') {
      const val = opt.Value ?? opt.Default ?? opt.DefaultStr;
      return val === true || String(val).toLowerCase() === 'true';
    }

    if (this.isMultiselectOption()) {
      if (this.isBitsWithCombos(opt)) {
        return opt.ValueStr || opt.DefaultStr || '';
      }
      const raw =
        typeof opt.Value === 'number'
          ? opt.ValueStr || opt.DefaultStr || ''
          : opt.Value !== undefined && opt.Value !== null && opt.Value !== ''
            ? opt.Value
            : opt.ValueStr || opt.DefaultStr || '';

      if (Array.isArray(raw)) return raw.map(String);
      const delimiter = opt.Type === 'SpaceSepList' ? /\s+/ : ',';
      return this.splitToArray(String(raw), delimiter);
    }

    if (isConvertibleType(opt.Type)) {
      return typeof opt.Value === 'number'
        ? this.valueMapper.machineToHuman(opt.Value, opt.Type, opt.ValueStr)
        : opt.ValueStr || opt.DefaultStr || '';
    }
    if (opt.Type === 'Tristate') return this.valueMapper.parseTristate(opt.Value ?? opt.ValueStr);
    return opt.ValueStr || opt.DefaultStr || '';
  }

  private isBitsWithCombos(opt: RcConfigOption | null): boolean {
    return opt?.Type === 'Bits' && !!opt.Examples?.some(ex => ex.Value.includes(','));
  }

  readonly hasBitsComboExamples = computed(() => this.isBitsWithCombos(this.mergedOption()));

  readonly isNumericType = computed(() => {
    const t = this.mergedOption()?.Type;
    return !!t && (isIntType(t) || isFloatType(t));
  });

  readonly isFloatOption = computed(() => isFloatType(this.mergedOption()?.Type ?? ''));

  /** An unsigned type has no negative numbers. */
  readonly numericMin = computed(() =>
    this.mergedOption()?.Type.startsWith('uint') ? 0 : undefined
  );

  private subscribeToChanges(): void {
    const ctrl = this.control();
    if (!ctrl) return;

    this.controlSubscriptions.add(
      ctrl.valueChanges.subscribe(value => {
        this.controlValueVersion.update(v => v + 1);
        this.onChange(this.prepareValueForBackend(value));
        this.onTouched();
        const changed = !this.valuesEqual(ctrl.value, this.uiDefaultValue());
        this.valueChanged.emit(changed);
        if (this.mergedOption()?.Type === 'Time') this.updateSplitFromControl(value);
      })
    );

    this.controlSubscriptions.add(ctrl.statusChanges.subscribe(() => this.onValidatorChange()));

    if (this.mergedOption()?.Type === 'Time') {
      this.updateSplitFromControl(ctrl.value);
      this.controlSubscriptions.add(
        this.dateControl().valueChanges.subscribe(() => this.syncTimeFromSplit())
      );
      this.controlSubscriptions.add(
        this.timeControl().valueChanges.subscribe(() => this.syncTimeFromSplit())
      );
    }
  }

  private syncTimeFromSplit(): void {
    const ctrl = this.control();
    const combined = this.combineDateTime();
    if (ctrl && combined !== null && ctrl.value !== combined) {
      ctrl.markAsDirty();
      ctrl.setValue(combined);
    }
  }

  private updateSplitFromControl(value: unknown): void {
    if (!value || typeof value !== 'string') {
      this.dateControl().setValue(null, { emitEvent: false });
      this.timeControl().setValue(null, { emitEvent: false });
      return;
    }

    const match = value.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}(?::\d{2})?).*/);
    if (!match) return;

    const [y, m, d] = match[1].split('-').map(Number);
    const timeMatch = match[2].match(/^(\d{2}):(\d{2})/);
    const hh = timeMatch ? Number(timeMatch[1]) : 0;
    const mm = timeMatch ? Number(timeMatch[2]) : 0;

    this.dateControl().setValue(new Date(y, m - 1, d), { emitEvent: false });
    this.timeControl().setValue(new Date(1970, 0, 1, hh, mm), { emitEvent: false });
  }

  private combineDateTime(): string | null {
    const d = this.dateControl().value;
    const t = this.timeControl().value;
    if (!(d instanceof Date) || isNaN(d.getTime())) return null;
    const pad = (n: number): string => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(t?.getHours() ?? 0)}:${pad(t?.getMinutes() ?? 0)}:00Z`;
  }

  private prepareValueForBackend(value: unknown): unknown {
    const opt = this.mergedOption();
    if (!opt) return value;

    if (Array.isArray(value)) {
      if (isJsonArrayType(opt.Type)) {
        return value
          .map(String)
          .map(s => s.trim())
          .filter(Boolean);
      }
      const delimiter = opt.Type === 'SpaceSepList' ? ' ' : ',';
      return value.join(delimiter);
    }

    if (isJsonArrayType(opt.Type)) {
      if (typeof value === 'string' && value.trim()) {
        return this.splitToArray(value, ',');
      }
      if (value === null || value === undefined || value === '') return [];
    }

    return this.valueMapper.humanToMachine(value, opt.Type);
  }
  // Array controls

  addArrayItem(): void {
    const ctrl = this.control();
    if (!(ctrl instanceof FormArray)) return;
    ctrl.markAsDirty();
    ctrl.push(new FormControl(''));
    this.syncFormArrayControls(ctrl);
  }

  removeArrayItem(i: number): void {
    const ctrl = this.control();
    if (!(ctrl instanceof FormArray)) return;
    ctrl.markAsDirty();
    ctrl.removeAt(i);
    this.syncFormArrayControls(ctrl);
    this.commitValue();
  }

  // Validators

  private getValidators(opt: RcConfigOption): ValidatorFn[] {
    const validators: ValidatorFn[] = [];
    if (opt.Required) validators.push(Validators.required);

    const isMultiSelect = this.isMultiselectOption();
    const isSingleSelect =
      this.hasBitsComboExamples() ||
      (!!opt.Examples?.length && !isMultiSelect && opt.Exclusive !== false);

    if (!isSingleSelect) {
      const r = this.validatorRegistry;
      const examples = this.controlOptionsList();
      if (isMultiSelect || isJsonArrayType(opt.Type)) {
        validators.push(validationUtils.arrayValidator());
      } else {
        const vMap: Record<string, () => ValidatorFn> = {
          int: () => r.integerValidator(opt.DefaultStr, examples),
          int64: () => r.integerValidator(opt.DefaultStr, examples),
          int32: () => r.integerValidator(opt.DefaultStr, examples),
          uint: () => r.integerValidator(opt.DefaultStr, examples),
          uint32: () => r.integerValidator(opt.DefaultStr, examples),
          uint64: () => r.integerValidator(opt.DefaultStr, examples),
          float: () => r.floatValidator(opt.DefaultStr, examples),
          float32: () => r.floatValidator(opt.DefaultStr, examples),
          float64: () => r.floatValidator(opt.DefaultStr, examples),
          Duration: () => r.durationValidator(opt.DefaultStr, examples),
          SizeSuffix: () => r.sizeSuffixValidator(opt.DefaultStr, examples),
          BwTimetable: () => r.bwTimetableValidator(opt.DefaultStr, examples),
          FileMode: () => r.fileModeValidator(opt.DefaultStr, examples),
          Time: () => r.timeValidator(opt.DefaultStr, examples),
          Tristate: () => r.tristateValidator(),
        };
        if (vMap[opt.Type]) validators.push(vMap[opt.Type]());
      }
    }

    return validators;
  }

  /** A path chosen with the picker of the machine rclone runs on. */
  onPathPicked(path: string): void {
    const ctrl = this.control();
    if (!ctrl || this.isDisabled()) return;
    ctrl.setValue(path);
    ctrl.markAsDirty();
    ctrl.markAsTouched();
    this.commitValue();
  }

  async obscureFieldValue(event: MouseEvent): Promise<void> {
    if (this.isDisabled()) return;
    event.stopPropagation();
    event.preventDefault();
    const ctrl = this.control();
    if (!ctrl || !this.hasObscurableValue()) return;

    const rawVal = ctrl.value;
    const strVal = Array.isArray(rawVal) ? rawVal.join(',') : String(rawVal);
    const val = strVal.trim();
    if (!val) return;

    this.isObscuring.set(true);
    try {
      const res = await this.remoteService.obscureValue(val);
      ctrl.setValue(res);
      ctrl.markAsDirty();
      ctrl.markAsTouched();
      this.commitValue();
    } catch (e) {
      console.error('Failed to obscure password field:', e);
    } finally {
      this.isObscuring.set(false);
    }
  }
}
