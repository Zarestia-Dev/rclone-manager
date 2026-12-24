import {
  Component,
  ChangeDetectionStrategy,
  ElementRef,
  effect,
  inject,
  input,
  output,
  signal,
  computed,
  linkedSignal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonModule } from '@angular/material/button';
import { MatRadioModule } from '@angular/material/radio';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { TranslatePipe } from '@ngx-translate/core';

import { SharedProfileType, EditTarget, OPERATION_TONE } from '@app/types';
import {
  CliFlagMapperService,
  ImportApplyEvent,
  ImportMode,
  ImportResult,
} from 'src/app/services/remote/cli-flag-mapper.service';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { PillDirective } from 'src/app/shared/directives/pill.directive';
import { ConnectionString, parseConnectionString } from 'src/app/shared/utils/path.utils';
import { hasMacro } from 'src/app/shared/utils/cli-parser.util';

/** A path of the command, as the preview shows it and the apply step offers it. */
interface PathRow {
  role: 'source' | 'dest';
  /** Translation keys. */
  label: string;
  importLabel: string;
  value: string;
  connection: ConnectionString | null;
  hasMacro: boolean;
}

@Component({
  selector: 'app-cli-import',
  imports: [
    FormsModule,
    MatIconModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatButtonModule,
    MatRadioModule,
    MatCheckboxModule,
    TranslatePipe,
    AlertBannerComponent,
    PillDirective,
  ],
  templateUrl: './cli-import.component.html',
  styleUrl: './cli-import.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CliImportComponent {
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly mapper = inject(CliFlagMapperService);

  // Inputs & Outputs
  readonly visible = input(false);
  readonly remoteType = input('');
  readonly activeStep = input<EditTarget>(null);
  readonly isQuickRun = input(false);
  /** A command that is given from the start; its preview opens by itself. */
  readonly command = input('');
  /** A template keeps options only: no paths are offered, and the options are applied to it. */
  readonly isTemplate = input(false);
  readonly existingProfiles = input<Record<SharedProfileType, string[]>>(
    {} as Record<SharedProfileType, string[]>
  );

  readonly apply = output<ImportApplyEvent>();
  protected readonly operationTone = OPERATION_TONE;

  // State Signals
  readonly cliInput = linkedSignal(() => this.command());
  readonly importResult = signal<ImportResult | null>(null);
  readonly profileMode = signal<ImportMode>('new');
  readonly newProfileName = signal('');
  readonly validationError = signal<string | null>(null);
  readonly imports = signal({ source: true, dest: true });
  readonly selectedFlags = signal<Set<string>>(new Set());
  readonly selectedOverrideProfile = signal('');

  constructor() {
    effect(() => {
      if (this.command()) untracked(() => void this.previewImport());
    });
    // The tools sit at the top of a scrolled form: bring an opened one into view.
    effect(() => {
      if (this.visible()) {
        this.hostEl.nativeElement
          .closest('.modal-content')
          ?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  }

  // Derivations
  readonly effectiveProfileType = computed<SharedProfileType | null>(() => {
    const result = this.importResult();
    if (result?.verb) return result.verb as SharedProfileType;
    const step = this.activeStep();
    if (step && step !== 'remote') return step;
    return null;
  });

  readonly detectedVerbProfiles = computed(() => {
    const type = this.effectiveProfileType();
    if (!type) return [];
    return this.existingProfiles()[type] ?? [];
  });

  readonly canPatch = computed(() => {
    if (this.isQuickRun()) return true;
    const step = this.activeStep();
    return !!step && step !== 'remote';
  });

  readonly canCreateNew = computed(() => {
    if (this.isQuickRun()) return false;
    return !!this.effectiveProfileType();
  });

  readonly canOverride = computed(
    () => !this.isQuickRun() && this.canCreateNew() && this.detectedVerbProfiles().length > 0
  );

  readonly mappedFlags = computed(
    () => this.importResult()?.classified.filter(f => f.status === 'mapped') ?? []
  );

  readonly unknownFlags = computed(
    () => this.importResult()?.classified.filter(f => f.status === 'unknown') ?? []
  );

  /** Where the command reads and writes, as the preview shows it. */
  readonly paths = computed<PathRow[]>(() => {
    const res = this.importResult();
    if (!res) return [];

    const type = this.effectiveProfileType();
    const row = (
      role: PathRow['role'],
      label: string,
      importLabel: string,
      value = ''
    ): PathRow => ({
      role,
      label: `wizards.cliImport.${label}`,
      importLabel: `wizards.cliImport.${importLabel}`,
      value,
      connection: parseConnectionString(value),
      hasMacro: hasMacro(value),
    });
    const rows = [
      row(
        'source',
        type === 'mount' || type === 'serve' ? 'remote' : 'source',
        'importSourcePath',
        res.sourcePath
      ),
    ];
    if (type !== 'serve') {
      rows.push(
        row(
          'dest',
          type === 'mount' ? 'mountPoint' : 'destination',
          type === 'mount' ? 'importMountPoint' : 'importDestPath',
          res.destPath
        )
      );
    }
    return rows.filter(r => r.value);
  });

  /** The paths that can be applied: a template keeps options only. */
  readonly importablePaths = computed(() => (this.isTemplate() ? [] : this.paths()));

  /** Values the backend resolves when the job starts; a path's name is a translation key. */
  readonly macros = computed(() => [
    ...this.importablePaths()
      .filter(row => row.hasMacro)
      .map(row => ({ label: row.label, translate: true, value: row.value })),
    ...(this.importResult()?.classified ?? [])
      .filter(item => item.flag.hasMacro)
      .map(item => ({
        label: `--${item.flag.key}`,
        translate: false,
        value: String(item.flag.value),
      })),
  ]);

  /** Names what the import fills in when the editor is not a profile; null for a profile. */
  readonly applyTarget = computed(() =>
    this.isTemplate()
      ? 'wizards.cliImport.applyToTemplate'
      : this.isQuickRun()
        ? 'wizards.cliImport.applyToTask'
        : null
  );

  readonly isApplyDisabled = computed(() => {
    const result = this.importResult();
    if (!result) return true;

    const imports = this.imports();
    const hasPaths = this.importablePaths().some(row => imports[row.role]);
    if (this.selectedFlags().size === 0 && !hasPaths) return true;

    if (this.isQuickRun()) {
      return false;
    }

    switch (this.profileMode()) {
      case 'patch':
        return !this.canPatch();
      case 'new':
        return !this.canCreateNew() || !this.newProfileName().trim();
      case 'override':
        return !this.canOverride() || !this.selectedOverrideProfile();
    }
  });

  // Selection Helpers

  toggleFlag(key: string): void {
    const current = new Set(this.selectedFlags());
    if (current.has(key)) {
      current.delete(key);
    } else {
      current.add(key);
    }
    this.selectedFlags.set(current);
  }

  isFlagSelected(key: string): boolean {
    return this.selectedFlags().has(key);
  }

  selectAllFlags(): void {
    const mapped = this.mappedFlags().map(f => f.flag.key);
    this.selectedFlags.set(new Set(mapped));
  }

  deselectAllFlags(): void {
    this.selectedFlags.set(new Set());
  }

  // Actions

  async previewImport(): Promise<void> {
    const text = this.cliInput().trim();
    if (!text) {
      this.clearInput();
      return;
    }

    try {
      const result = await this.mapper.importCliCommand(
        text,
        this.remoteType(),
        this.activeStep() ?? undefined
      );
      if (!result.verb && result.classified.length === 0) {
        this.setError('wizards.cliImport.invalidCommand');
        return;
      }

      this.resetPreview();
      this.importResult.set(result);
      const mapped = result.classified.filter(f => f.status === 'mapped').map(f => f.flag.key);
      this.selectedFlags.set(new Set(mapped));
      if (this.isQuickRun()) {
        this.profileMode.set('patch');
      } else {
        this.profileMode.set(this.canCreateNew() ? 'new' : 'patch');
        this.selectedOverrideProfile.set(this.detectedVerbProfiles()[0] ?? '');
      }
    } catch (error) {
      console.error('Failed to parse CLI import command:', error);
      this.setError('wizards.cliImport.invalidCommand');
    }
  }

  clearInput(): void {
    this.cliInput.set('');
    this.resetPreview();
  }

  setImport(role: PathRow['role'], value: boolean): void {
    this.imports.update(imports => ({ ...imports, [role]: value }));
  }

  private resetPreview(): void {
    this.importResult.set(null);
    this.validationError.set(null);
    this.imports.set({ source: true, dest: true });
    this.selectedFlags.set(new Set());
    this.selectedOverrideProfile.set('');
  }

  onApply(): void {
    const result = this.importResult();
    if (!result) return;

    const selectedKeys = this.selectedFlags();
    const filteredClassified = result.classified.filter(cls => {
      if (cls.status === 'mapped') {
        return selectedKeys.has(cls.flag.key);
      }
      return true;
    });

    const filteredResult: ImportResult = {
      ...result,
      classified: filteredClassified,
    };

    const mode = this.profileMode();
    const profileName =
      mode === 'new'
        ? this.newProfileName().trim()
        : mode === 'override'
          ? this.selectedOverrideProfile()
          : '';

    this.apply.emit({
      result: filteredResult,
      profileName,
      mode,
      importSourcePath: this.imports().source,
      importDestPath: this.imports().dest,
    });
  }

  private setError(msg: string): void {
    this.validationError.set(msg);
    this.importResult.set(null);
  }
}
