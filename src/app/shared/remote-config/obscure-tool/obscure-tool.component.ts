import {
  Component,
  ChangeDetectionStrategy,
  ElementRef,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormsModule, FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { CopyToClipboardDirective } from '../../directives/copy-to-clipboard.directive';
import { AlertBannerComponent } from '../../components/alert-banner/alert-banner.component';
import { RcloneOptionTranslatePipe } from '@app/pipes';

@Component({
  selector: 'app-obscure-tool',
  imports: [
    FormsModule,
    ReactiveFormsModule,
    MatIconModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatSelectModule,
    TranslatePipe,
    RcloneOptionTranslatePipe,
    CopyToClipboardDirective,
    AlertBannerComponent,
  ],
  templateUrl: './obscure-tool.component.html',
  styleUrl: './obscure-tool.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ObscureToolComponent {
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly remoteService = inject(RemoteManagementService);
  private readonly backendTranslation = inject(BackendTranslationService);
  readonly translate = inject(TranslateService);

  // Inputs & Outputs
  readonly visible = input(false);
  readonly sensitiveFields = input<{ name: string; key: string; help: string }[]>([]);
  readonly provider = input<string | null>(null);
  readonly applyObscured = output<{ key: string; value: string }>();

  // State Signals
  readonly clearText = signal('');
  readonly obscuredText = signal('');
  readonly hidePassword = signal(true);
  readonly isProcessing = signal(false);
  readonly error = signal<string | null>(null);

  // Form Controls
  readonly targetFieldCtrl = new FormControl('');

  constructor() {
    // The tools sit at the top of a scrolled form: bring an opened one into view.
    effect(() => {
      if (this.visible()) {
        this.hostEl.nativeElement
          .closest('.modal-content')
          ?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  }

  togglePasswordVisibility(): void {
    this.hidePassword.update(v => !v);
  }

  async performObscure(): Promise<void> {
    const raw = this.clearText().trim();
    if (!raw) {
      this.clearInputs();
      return;
    }

    this.isProcessing.set(true);
    this.error.set(null);

    try {
      const res = await this.remoteService.obscureValue(raw);
      this.obscuredText.set(res);
    } catch (e) {
      console.error('Failed to obscure string:', e);
      this.error.set(this.backendTranslation.translateBackendMessage(e));
      this.obscuredText.set('');
    } finally {
      this.isProcessing.set(false);
    }
  }

  applyToField(): void {
    const targetKey = this.targetFieldCtrl.value;
    const val = this.obscuredText();
    if (targetKey && val) {
      this.applyObscured.emit({ key: targetKey, value: val });
    }
  }

  clearInputs(): void {
    this.clearText.set('');
    this.obscuredText.set('');
    this.error.set(null);
    this.targetFieldCtrl.setValue('');
  }
}
