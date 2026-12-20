import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { InteractiveFlowState, RcConfigQuestionResponse } from '@app/types';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { SettingGroupComponent } from '../../components/setting-group/setting-group.component';
import { SettingRowComponent } from '../../components/setting-row/setting-row.component';
import { summarizeHelp } from '../../components/setting-control/setting-control.component';

@Component({
  selector: 'app-interactive-config-step',
  imports: [
    FormsModule,
    MatAutocompleteModule,
    MatFormFieldModule,
    MatSelectModule,
    MatSlideToggleModule,
    SettingGroupComponent,
    SettingRowComponent,
    MatInputModule,
    MatIcon,
    NgTemplateOutlet,
    TranslatePipe,
    AlertBannerComponent,
  ],
  templateUrl: './interactive-config-step.component.html',
  styleUrl: './interactive-config-step.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InteractiveConfigStepComponent {
  readonly question = input.required<RcConfigQuestionResponse>();
  readonly answer = input.required<InteractiveFlowState['answer']>();
  readonly remoteName = input.required<string>();
  /** The service's name, as the type picker shows it. */
  readonly remoteType = input.required<string>();
  readonly remoteIcon = input.required<string>();
  readonly disabled = input(false);
  readonly answerChange = output<InteractiveFlowState['answer']>();

  readonly browserSignIn = computed(() => {
    const option = this.question().Option;
    return option?.Name === 'config_is_local' && option.Type === 'bool';
  });
  readonly help = computed(() => summarizeHelp(this.question().Option?.Help ?? ''));

  readonly choices = computed(() =>
    (this.question().Option?.Examples ?? []).map(example => {
      const { summary, rest } = summarizeHelp(example.Help || example.Value);
      return { value: example.Value, label: summary, detail: rest };
    })
  );
  readonly selectedLabel = computed(
    () => this.choices().find(choice => choice.value === this.answer())?.label ?? this.answer()
  );

  /** rclone's default, as the answer would hold it; a password's is never offered back. */
  readonly defaultAnswer = computed<InteractiveFlowState['answer']>(() => {
    const option = this.question().Option;
    if (!option?.DefaultStr || this.isPassword()) return null;
    return option.Type === 'bool' ? option.DefaultStr.toLowerCase() === 'true' : option.DefaultStr;
  });
  readonly modified = computed(() => {
    const fallback = this.defaultAnswer();
    return !this.browserSignIn() && fallback !== null && fallback !== this.answer();
  });

  readonly showPassword = linkedSignal({
    source: this.question,
    computation: () => false,
  });
  readonly isPassword = computed(() => {
    const opt = this.question().Option;
    return !!opt?.IsPassword || opt?.Type === 'password';
  });
}
