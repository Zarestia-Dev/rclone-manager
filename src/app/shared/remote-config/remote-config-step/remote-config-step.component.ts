import {
  Component,
  afterNextRender,
  ElementRef,
  Injector,
  model,
  viewChild,
  effect,
  input,
  output,
  signal,
  computed,
  untracked,
  inject,
  ChangeDetectionStrategy,
} from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { startWith } from 'rxjs';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { RcloneOptionTranslatePipe } from '@app/pipes';
import { translate, TranslatePipe } from '@ngx-translate/core';
import { RcConfigOption, RemoteType, RemoteConfigStepVisibility, CommandOption } from '@app/types';
import { IconService } from 'src/app/services/ui/icon.service';
import { ConfigSearchService } from 'src/app/services/remote/config-search.service';
import { JsonEditorComponent } from 'src/app/shared/components/json-editor/json-editor.component';
import { SettingControlComponent } from 'src/app/shared/components/setting-control/setting-control.component';
import { SettingGroupComponent } from 'src/app/shared/components/setting-group/setting-group.component';
import { INITIAL_COMMAND_OPTIONS } from 'src/app/services/remote/utils/command-options.util';
import { findUniqueName } from 'src/app/services/remote/utils/unique-name.util';
import { optionKey, scoreSearch } from 'src/app/services/remote/utils/remote-config.utils';

import { UiStateService } from 'src/app/services/ui/state/ui-state.service';

import {
  isProviderReady,
  matchesProviderRule,
  resolveProviderField,
} from 'src/app/services/remote/utils/config-metadata.utils';
import { ConfigCommandOptionsComponent } from '../config-command-options/config-command-options.component';
import { ConfigFormSkeletonComponent } from 'src/app/shared/remote-config/config-form-skeleton/config-form-skeleton.component';
import { generatePrefixedId } from 'src/app/shared/utils';
import { MatDivider } from '@angular/material/divider';
import {
  getProviderTier,
  providerTitle,
  PROVIDER_SUMMARY_FEATURES,
  REMOTE_FEATURE_LABEL_KEYS,
} from 'src/app/services/remote/utils/provider-metadata.utils';

import { PillDirective } from '../../directives/pill.directive';
import { RcloneConfImportComponent } from '../rclone-conf-import/rclone-conf-import.component';
import { RcloneConfRemote } from 'src/app/services/remote/utils/rclone-conf-import.util';

/** What a connection is made with. rclone marks far more than this as basic. */
const CONNECTION_OPTIONS: ReadonlySet<string> = new Set([
  ...['url', 'host', 'port', 'endpoint', 'region', 'vendor', 'remote', 'site', 'auth', 'tenant'],
  ...['user', 'username', 'email', 'account', 'pass', 'password', 'passphrase', '2fa', 'key_file'],
  ...['key', 'api_key', 'api_url', 'api_password', 'access_token', 'permanent_token', 'app_id'],
  ...['access_key_id', 'secret_access_key', 'private_access_key', 'access_grant', 'share_name'],
]);

const COMMON_TYPES = ['drive', 'onedrive', 'dropbox', 'local'];

@Component({
  selector: 'app-remote-config-step',
  imports: [
    ConfigFormSkeletonComponent,
    ConfigCommandOptionsComponent,
    ReactiveFormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatAutocompleteModule,
    MatButtonModule,
    SettingControlComponent,
    SettingGroupComponent,
    JsonEditorComponent,
    TranslatePipe,
    RcloneOptionTranslatePipe,
    MatIcon,
    MatDivider,
    PillDirective,
    RcloneConfImportComponent,
  ],
  templateUrl: './remote-config-step.component.html',
  styleUrl: './remote-config-step.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RemoteConfigStepComponent {
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput');
  private readonly localDisk = translate('nautilus.titles.localDisk');
  /** What people call the local disk: "my computer", "this device". */
  private readonly thisDevice = translate('modals.tia.words.device');
  private readonly iconService = inject(IconService);
  protected readonly uiStateService = inject(UiStateService);
  private readonly configSearch = inject(ConfigSearchService);

  // ── Inputs ─────────────────

  readonly form = input.required<FormGroup>();
  readonly remoteFields = input<RcConfigOption[]>([]);
  readonly isLoading = input<boolean>(false);
  readonly existingRemotes = input<string[]>([]);
  readonly isTypeLocked = input(false);
  readonly isNameLocked = input(false);
  readonly remoteTypes = input<RemoteType[]>([]);
  readonly visibility = input<RemoteConfigStepVisibility>({});
  readonly showAdvancedOptions = model(false);
  readonly disabled = input(false);
  readonly searchQuery = input<string>('');
  readonly commandOptions = model<CommandOption[]>(INITIAL_COMMAND_OPTIONS);
  readonly changingType = model(false);
  /** Offers "Import from rclone.conf" in the type picker; the parent handles `confImported`. */
  readonly allowConfImport = input(false);

  // ── Outputs ───────────────────────────────────────────────────────────────

  readonly remoteTypeChanged = output<void>();
  readonly fieldChanged = output<{ fieldName: string; isChanged: boolean }>();
  readonly confImported = output<RcloneConfRemote>();

  // ── Visibility ────────────────────────────────────────────────────────────

  readonly showTypeField = computed(() => this.visibility().type ?? true);
  readonly showAdvancedToggle = computed(() => this.visibility().advanced ?? true);
  readonly showNameField = computed(() => this.visibility().name ?? true);
  readonly showCommandField = computed(() => this.visibility().commands !== false);

  // ── Local form controls ───────────────────────────────────────────────────

  readonly typeQuery = signal('');
  readonly showOtherTypes = signal(false);
  readonly showConfImport = signal(false);
  readonly providerQuery = signal('');
  readonly remoteTypeValue = signal('');
  readonly pickingType = computed(
    () =>
      this.showTypeField() &&
      !this.isTypeLocked() &&
      (!this.remoteTypeValue() || this.changingType())
  );
  readonly showConnectionOptions = signal(false);
  readonly canCollapseOptions = computed(
    () =>
      this.showNameField() &&
      !this.isTypeLocked() &&
      !this.searchQuery().trim() &&
      // An OAuth remote signs in on creation, so nothing has to be filled in first.
      this.remoteFields().some(f => f.Name === 'token') &&
      !this.optionsOf(false).some(f => f.Required)
  );
  /** A new remote asks for what it connects with; the other options are with the advanced ones. */
  private readonly asksForConnection = computed(
    () =>
      this.showNameField() &&
      !this.isTypeLocked() &&
      !this.searchQuery().trim() &&
      !this.canCollapseOptions() &&
      this.optionsOf(false).some(isForConnection)
  );
  /** Options of rclone's command and the JSON editor are no part of a first connection. */
  readonly showsExpertTools = computed(
    () =>
      !this.asksForConnection() ||
      !this.advancedFields().length ||
      this.showAdvancedOptions() ||
      this.showCommandOptions() ||
      this.showJsonMode()
  );

  readonly selectedProvider = signal<string | undefined>(undefined);
  readonly showJsonMode = this.uiStateService.showJsonMode;
  readonly showCommandOptions = signal(false);
  readonly showProviderOverview = signal(false);
  readonly providerOverviewId = generatePrefixedId('provider-overview');
  readonly remoteTypeIcon = computed(() =>
    this.iconService.getIconName(this.remoteTypeValue() || 'hard-drive')
  );
  readonly currentProviderIcon = computed(() =>
    this.iconService.getIconName(this.selectedProvider(), this.remoteTypeIcon())
  );

  readonly typeChoices = computed(() => {
    const query = this.typeQuery().trim();
    const types = this.remoteTypes()
      .map(type => {
        const title = this.typeTitle(type);
        return {
          ...type,
          title,
          icon: this.iconService.getIconName(type.value),
          score: scoreSearch(query, {
            names: [type.value, title],
            others: [type.label, type.value === 'local' ? String(this.thisDevice()) : null],
          }),
        };
      })
      .filter(type => type.score)
      .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
    if (query) return { types, common: false, more: false };
    const common = COMMON_TYPES.flatMap(value => types.filter(type => type.value === value));
    if (!common.length) return { types, common: false, more: false };
    if (this.showOtherTypes()) {
      return {
        types: types.filter(type => !COMMON_TYPES.includes(type.value)),
        common: false,
        more: false,
      };
    }
    return { types: common, common: true, more: common.length < types.length };
  });

  readonly otherExamples = computed(() =>
    ['S3', 'SFTP', 'WebDAV']
      .filter(name => this.remoteTypes().some(type => type.value === name.toLowerCase()))
      .join(' · ')
  );

  readonly providerField = computed(() => resolveProviderField(this.remoteFields()));

  readonly selectedType = computed(() =>
    this.remoteTypes().find(type => type.value === this.remoteTypeValue())
  );
  readonly providerOverview = computed(() => this.selectedType()?.overview);

  readonly providerTier = computed(() => getProviderTier(this.providerOverview()?.Tier));

  readonly providerCapabilities = computed(() => {
    const overview = this.providerOverview();
    if (overview?.Virtual) return [];
    const features = overview?.Features ?? [];
    return PROVIDER_SUMMARY_FEATURES.filter(feature => features.includes(feature)).map(
      feature => REMOTE_FEATURE_LABEL_KEYS[feature]
    );
  });

  readonly filteredProvidersView = computed(() => {
    const field = this.providerField();
    if (!field?.Examples) return [];
    const term = this.providerQuery().trim().toLowerCase();
    return field.Examples.filter(
      o => o.Value?.toLowerCase().includes(term) || o.Help?.toLowerCase().includes(term)
    ).map(o => ({
      ...o,
      icon: this.iconService.getIconName(o.Value, this.remoteTypeIcon()),
    }));
  });

  readonly basicFields = computed(() => {
    const basic = this.optionsOf(false);
    return this.asksForConnection() ? basic.filter(isForConnection) : basic;
  });
  readonly advancedFields = computed(() => {
    const advanced = this.optionsOf(true);
    return this.asksForConnection()
      ? [...this.optionsOf(false).filter(field => !isForConnection(field)), ...advanced]
      : advanced;
  });
  readonly advancedOptionsVisible = computed(
    () => this.showAdvancedOptions() || !!this.searchQuery().trim()
  );

  readonly optionsCollapsed = computed(
    () => this.canCollapseOptions() && !this.showConnectionOptions() && !this.showJsonMode()
  );
  readonly fieldGroups = computed(() =>
    this.optionsCollapsed()
      ? []
      : [
          { advanced: false, fields: this.basicFields() },
          { advanced: true, fields: this.advancedOptionsVisible() ? this.advancedFields() : [] },
        ].filter(group => group.fields.length)
  );

  readonly providerReady = computed(() =>
    isProviderReady(this.remoteTypeValue(), this.providerField(), this.selectedProvider())
  );

  readonly jsonExcludeKeys = computed(() => {
    const providerName = this.providerField()?.Name;
    const provider = this.selectedProvider();
    return [
      'name',
      'type',
      ...this.remoteFields()
        .filter(
          field => field.Name === providerName || !matchesProviderRule(field.Provider, provider)
        )
        .map(optionKey),
    ];
  });

  /** rclone obscures the passwords it is given unless `noObscure` says they already are. */
  readonly showObscureButton = computed(() =>
    this.commandOptions().some(option => option.key === 'noObscure' && option.value === true)
  );

  // ── Effects ───────────────────────────────────────────────────────────────

  constructor() {
    // Track remote type control value changes
    effect(onCleanup => {
      const form = this.form();
      const typeCtrl = form?.get('type');
      if (!typeCtrl) return;

      const updateType = (value: string): void => {
        if (untracked(this.remoteTypeValue) !== (value || '')) this.showProviderOverview.set(false);
        this.remoteTypeValue.set(value || '');
      };
      updateType(typeCtrl.value);
      const sub = typeCtrl.valueChanges.subscribe(updateType);
      onCleanup(() => sub.unsubscribe());
    });

    effect(onCleanup => {
      const fieldDef = this.providerField();
      if (!fieldDef) {
        this.selectedProvider.set(undefined);
        return;
      }

      const control = this.form().get(fieldDef.Name);
      if (!control) return;

      const sub = control.valueChanges.pipe(startWith(control.value)).subscribe(val => {
        const prev = untracked(this.selectedProvider);
        if (val === prev) return;

        untracked(() => {
          this.selectedProvider.set(val);
          if (prev) this.clearProviderDependentFields(this.remoteFields(), this.form(), val);
          this.providerQuery.set('');
        });
      });

      onCleanup(() => sub.unsubscribe());
    });

    effect(() => {
      const opts = { emitEvent: false } as const;
      const nameControl = this.form().get('name');
      if (!nameControl) return;

      if (this.isNameLocked() || this.disabled()) {
        nameControl.disable(opts);
      } else {
        nameControl.enable(opts);
      }
    });

    effect(() => {
      const fields = this.remoteFields();
      const provider = this.selectedProvider();
      const form = this.form();
      if (this.disabled() || form.disabled) return;
      untracked(() => {
        for (const field of fields) {
          if (!field.Provider) continue;
          const control = form.get(optionKey(field));
          if (!control) continue;
          const visible = matchesProviderRule(field.Provider, provider);
          if (visible && control.disabled) control.enable({ emitEvent: false });
          else if (!visible && control.enabled) control.disable({ emitEvent: false });
        }
        form.updateValueAndValidity();
      });
    });

    effect(() => {
      const search = this.searchInput();
      if (search && !window.matchMedia?.('(pointer: coarse)').matches) search.nativeElement.focus();
    });
  }

  // ── Private helpers ───────────────────────────────────────────────────────

  private getFilteredField(field: RcConfigOption, provider?: string): RcConfigOption {
    if (!field.Examples?.length || !provider) return field;
    return {
      ...field,
      Examples: field.Examples.filter(ex => matchesProviderRule(ex.Provider, provider)),
    };
  }

  private optionsOf(isAdvanced: boolean): RcConfigOption[] {
    const providerName = this.providerField()?.Name;
    const currentProvider = this.selectedProvider();
    const query = this.searchQuery().trim();

    return this.remoteFields()
      .filter(f => !!f.Advanced === isAdvanced)
      .filter(f => f.Name !== providerName)
      .filter(f => matchesProviderRule(f.Provider, currentProvider))
      .map(f => this.getFilteredField(f, currentProvider))
      .filter(f => this.configSearch.matches(f, query, this.remoteTypeValue()));
  }

  private clearProviderDependentFields(
    fields: RcConfigOption[],
    form: FormGroup,
    newProvider: string
  ): void {
    for (const field of fields) {
      const control = form.get(field.Name);
      if (!control) continue;

      if (field.Provider && !matchesProviderRule(field.Provider, newProvider)) {
        control.setValue(null);
        continue;
      }

      if (field.Examples?.length) {
        const current = control.value;
        if (current && !this.isValueValidForProvider(field, current, newProvider)) {
          control.setValue('');
        }
      }
    }
  }

  private isValueValidForProvider(field: RcConfigOption, value: string, provider: string): boolean {
    const match = field.Examples?.find(ex => ex.Value === value);
    return !(match && !matchesProviderRule(match.Provider, provider));
  }

  // Search still reads the whole description, S3's vendor list included.
  typeTitle(type: RemoteType): string {
    return type.value === 'local' ? String(this.localDisk()) : providerTitle(type);
  }

  readonly displayProvider = (value: string): string =>
    this.providerField()?.Examples?.find(o => o.Value === value)?.Help || value || '';

  selectFirstMatch(event: Event): void {
    event.preventDefault();
    const first = this.typeChoices().types[0];
    if (this.typeQuery().trim() && first) this.onTypeSelected(first.value);
  }

  onTypeSelected(value: string): void {
    this.changingType.set(false);
    this.typeQuery.set('');
    this.showOtherTypes.set(false);
    if (value !== this.remoteTypeValue()) {
      this.showConnectionOptions.set(false);
      this.showCommandOptions.set(false);
      this.providerQuery.set('');
      this.form().get('type')?.setValue(value);
      this.generateRemoteName(value);
      this.remoteTypeChanged.emit();
    }
    this.focusAfterRender('.selected-type');
  }

  openConfImport(): void {
    this.showConfImport.set(true);
    this.focusAfterRender('app-rclone-conf-import textarea');
  }

  closeConfImport(): void {
    this.showConfImport.set(false);
    this.focusAfterRender('input[type="search"]');
  }

  onConfImported(remote: RcloneConfRemote): void {
    this.showConfImport.set(false);
    this.changingType.set(false);
    this.typeQuery.set('');
    this.showOtherTypes.set(false);
    // What was imported can be anywhere in the form.
    this.showConnectionOptions.set(true);
    this.showAdvancedOptions.set(true);
    this.showCommandOptions.set(false);
    this.providerQuery.set('');
    this.confImported.emit(remote);
    this.focusAfterRender('.selected-type');
  }

  focusClientId(): void {
    this.uiStateService.setShowJsonMode(false);
    this.showConnectionOptions.set(true);
    if (!this.basicFields().some(({ Name }) => Name === 'client_id')) {
      this.showAdvancedOptions.set(true);
    }
    this.focusAfterRender('[data-option="client_id"] input');
  }

  private focusAfterRender(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }

  private generateRemoteName(remoteType: string): void {
    const nameControl = this.form().get('name');
    if (!nameControl || (nameControl.value && nameControl.dirty)) return;

    const base = remoteType.replace(/\s+/g, '');
    const name = findUniqueName(base, this.existingRemotes());

    nameControl.setValue(name);
    if (nameControl.invalid) nameControl.markAsTouched();
  }
}

const isForConnection = ({ Name, Required }: RcConfigOption): boolean =>
  !!Required || CONNECTION_OPTIONS.has(Name);
