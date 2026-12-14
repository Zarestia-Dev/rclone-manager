import {
  Component,
  ChangeDetectionStrategy,
  inject,
  input,
  computed,
  output,
  signal,
  effect,
} from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonModule } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';
import {
  FlagType,
  MOUNT_NETWORK_MODE_KEYS,
  MOUNT_VOLUME_NAME_KEYS,
  RcConfigOption,
} from '@app/types';
import { JsonEditorComponent } from 'src/app/shared/components/json-editor/json-editor.component';
import { SettingControlComponent } from 'src/app/shared/components/setting-control/setting-control.component';
import { SettingGroupComponent } from 'src/app/shared/components/setting-group/setting-group.component';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { IconService } from 'src/app/services/ui/icon.service';
import { ConfigSearchService } from 'src/app/services/remote/config-search.service';
import { optionKey } from 'src/app/services/remote/utils/remote-config.utils';

import { UiStateService } from 'src/app/services/ui/state/ui-state.service';

import { ConfigFormSkeletonComponent } from 'src/app/shared/remote-config/config-form-skeleton/config-form-skeleton.component';

@Component({
  selector: 'app-flag-config-step',
  imports: [
    ConfigFormSkeletonComponent,
    ReactiveFormsModule,
    MatFormFieldModule,
    MatSelectModule,
    MatIconModule,
    MatButtonModule,
    SettingControlComponent,
    SettingGroupComponent,
    JsonEditorComponent,
    TranslatePipe,
    AlertBannerComponent,
  ],
  templateUrl: './flag-config-step.component.html',
  styleUrl: './flag-config-step.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FlagConfigStepComponent {
  readonly iconService = inject(IconService);
  private readonly uiStateService = inject(UiStateService);
  private readonly configSearch = inject(ConfigSearchService);

  readonly form = input.required<FormGroup>();
  readonly flagType = input.required<FlagType>();
  readonly existingRemotes = input<string[]>([]);
  readonly currentRemoteName = input<string>('');
  readonly searchQuery = input<string>('');
  readonly dynamicFlagFields = input<RcConfigOption[]>([]);
  readonly isLoadingServeFields = input<boolean>(false);
  readonly isLoading = input(false);
  readonly showWindowsMountTarget = input(false);
  readonly isInvalid = input(false);
  readonly highlightedFields = input<Set<string>>(new Set());

  readonly serveTypeChange = output<string>();
  readonly showJsonMode = this.uiStateService.showJsonMode;

  readonly configGroup = computed(() => this.form().get(`${this.flagType()}Config`) as FormGroup);
  readonly optionsGroup = computed(() => this.configGroup()?.get('options') as FormGroup);

  readonly isServe = computed(() => this.flagType() === 'serve');
  readonly isMount = computed(() => this.flagType() === 'mount');

  readonly serveTypeValue = signal('');
  readonly isAllowOtherEnabled = signal(false);
  private readonly deleteMode = signal<unknown>(undefined);
  /** What the chosen delete mode does with the filters, when that is not what one expects. */
  readonly deleteModeNote = computed(() => {
    const mode = this.deleteMode();
    return this.flagType() === 'delete' &&
      (mode === 'filesAndEmptyFolders' || mode === 'purge' || mode === 'emptyFolders')
      ? `wizards.appOperation.deleteMode.${mode}.note`
      : null;
  });

  readonly dynamicFieldBindings = computed(() => {
    const query = this.searchQuery();
    const fields = query
      ? this.dynamicFlagFields().filter(field => this.configSearch.matches(field, query))
      : this.dynamicFlagFields();

    return fields
      .filter(field => {
        const key = optionKey(field);
        return (
          !this.isMount() ||
          !this.showWindowsMountTarget() ||
          !(MOUNT_NETWORK_MODE_KEYS.includes(key) || MOUNT_VOLUME_NAME_KEYS.includes(key))
        );
      })
      .map(option => {
        const controlKey = optionKey(option);
        const defaultMethod = option.DefaultStr;
        // An omitted method lets rclone choose even if the backend lists no "mount" method.
        const needsDefaultMethod =
          this.isMount() &&
          this.showWindowsMountTarget() &&
          controlKey === 'mountType' &&
          defaultMethod &&
          option.Examples?.length &&
          !option.Examples.some(example => example.Value === defaultMethod);
        const field = needsDefaultMethod
          ? {
              ...option,
              Examples: [
                { Value: defaultMethod, Help: 'wizards.remoteConfig.defaultMountMethod' },
                ...(option.Examples ?? []),
              ],
            }
          : option;
        return { field, controlKey, trackKey: field.FieldName ?? field.Name ?? '' };
      });
  });

  constructor() {
    effect(onCleanup => {
      const group = this.configGroup();
      const typeCtrl = group?.get('options.type');
      if (!typeCtrl) return;

      this.serveTypeValue.set((typeCtrl.value as string) || '');
      const sub = typeCtrl.valueChanges.subscribe(val => this.serveTypeValue.set(val || ''));
      onCleanup(() => sub.unsubscribe());
    });

    effect(() => {
      const type = this.serveTypeValue();
      if (this.isServe()) {
        this.serveTypeChange.emit(type || 'http');
      }
    });

    effect(onCleanup => {
      const options = this.optionsGroup();
      if (!options) {
        this.isAllowOtherEnabled.set(false);
        this.deleteMode.set(undefined);
        return;
      }

      const checkValue = (): void => {
        this.isAllowOtherEnabled.set(!!options.get('allow_other')?.value);
        this.deleteMode.set(options.get('deleteMode')?.value);
      };

      checkValue();

      const sub = options.valueChanges.subscribe(checkValue);
      onCleanup(() => sub.unsubscribe());
    });
  }

  toggleJsonMode(): void {
    this.uiStateService.toggleShowJsonMode();
  }
}
