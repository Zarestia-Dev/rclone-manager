import {
  Component,
  inject,
  OnInit,
  ChangeDetectionStrategy,
  input,
  output,
  signal,
  computed,
  effect,
  untracked,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { SystemInfoService } from 'src/app/services/infrastructure/system/system-info.service';
import { InstallationOptionsData, LocationType, BinaryStatus } from '@app/types';

interface LocationOption {
  key: LocationType;
  icon: string;
}

const INSTALL_OPTIONS: readonly LocationOption[] = [
  { key: 'default', icon: 'star' },
  { key: 'custom', icon: 'folder' },
  { key: 'existing', icon: 'terminal' },
];

const CONFIG_OPTIONS: readonly LocationOption[] = [
  { key: 'default', icon: 'star' },
  { key: 'custom', icon: 'file' },
];

const STATUS_ICONS: Readonly<Record<BinaryStatus, string>> = {
  untested: 'help',
  testing: 'spinner',
  valid: 'check-circle',
  invalid: 'circle-xmark',
};

@Component({
  selector: 'app-installation-options',
  imports: [ReactiveFormsModule, MatButtonModule, MatIconModule, TranslatePipe],
  templateUrl: './installation-options.component.html',
  styleUrl: './installation-options.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InstallationOptionsComponent implements OnInit {
  disabled = input(false);
  mode = input<'install' | 'config'>('install');
  /** The custom path in use already: the choice starts there. */
  initialPath = input('');

  readonly options = computed(() => (this.mode() === 'config' ? CONFIG_OPTIONS : INSTALL_OPTIONS));

  dataChange = output<InstallationOptionsData>();
  validChange = output<boolean>();

  installLocation = signal<LocationType>('default');
  binaryTestResult = signal<BinaryStatus>('untested');

  customPathControl = new FormControl('');
  existingBinaryControl = new FormControl('');

  private fs = inject(FileSystemService);
  private system = inject(SystemInfoService);

  readonly statusIcons = STATUS_ICONS;

  constructor() {
    this.customPathControl.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.emit());

    this.existingBinaryControl.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      this.binaryTestResult.set('untested');
      this.emit();
    });

    effect(() => {
      const path = this.initialPath();
      if (!path) return;
      untracked(() => {
        this.customPathControl.setValue(path, { emitEvent: false });
        this.setLocation('custom');
      });
    });
  }

  ngOnInit(): void {
    this.emit();
  }

  setLocation(location: LocationType): void {
    this.installLocation.set(location);
    this.emit();
  }

  async selectCustomPath(): Promise<void> {
    const path =
      this.mode() === 'config' ? await this.fs.selectFile() : await this.fs.selectFolder();
    if (path) this.customPathControl.setValue(path);
  }

  async selectBinary(): Promise<void> {
    const path = await this.fs.selectFile();
    if (path) {
      this.existingBinaryControl.setValue(path);
      await this.testBinary();
    }
  }

  async testBinary(): Promise<void> {
    const path = this.existingBinaryControl.value?.trim();
    if (!path) return;

    this.binaryTestResult.set('testing');
    this.emit();

    try {
      const valid = await this.system.isRcloneAvailable(path);
      this.binaryTestResult.set(valid ? 'valid' : 'invalid');
    } catch {
      this.binaryTestResult.set('invalid');
    }

    this.emit();
  }

  private emit(): void {
    const data: InstallationOptionsData = {
      installLocation: this.installLocation(),
      customPath: this.customPathControl.value || '',
      existingBinaryPath: this.existingBinaryControl.value || '',
      binaryTestResult: this.binaryTestResult(),
    };

    this.dataChange.emit(data);
    this.validChange.emit(this.isValid());
  }

  private isValid(): boolean {
    switch (this.installLocation()) {
      case 'default':
        return true;
      case 'custom':
        return !!this.customPathControl.value?.trim();
      case 'existing':
        return this.binaryTestResult() === 'valid';
    }
  }
}
