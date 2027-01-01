import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  viewChild,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { PillDirective } from 'src/app/shared/directives/pill.directive';
import { FormatEtaPipe } from 'src/app/shared/pipes/format-eta.pipe';
import { FormatFileSizePipe } from 'src/app/shared/pipes/format-file-size.pipe';
import { AlertBannerComponent } from 'src/app/shared/components/alert-banner/alert-banner.component';
import { CopyToClipboardDirective } from 'src/app/shared/directives/copy-to-clipboard.directive';
import { FlowNode, WizardFlowDiagramComponent } from '../flow-diagram/flow-diagram.component';
import { IconService } from 'src/app/services/ui/icon.service';
import { shortPath, WizardDestination } from 'src/app/shared/utils/wizard.util';
import { WizardState } from '../wizard.state';

@Component({
  selector: 'app-wizard-review-section',
  imports: [
    FormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatIconModule,
    MatButtonModule,
    MatSlideToggleModule,
    MatProgressBarModule,
    TranslatePipe,
    PillDirective,
    FormatEtaPipe,
    FormatFileSizePipe,
    AlertBannerComponent,
    CopyToClipboardDirective,
    WizardFlowDiagramComponent,
  ],
  templateUrl: './review-section.component.html',
  styleUrls: ['./review-section.component.scss', '../wizard-shared.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WizardReviewSectionComponent {
  protected readonly state = inject(WizardState);
  private readonly iconService = inject(IconService);
  private readonly translate = inject(TranslateService);
  private readonly document = inject(DOCUMENT);
  private readonly previewCard = viewChild<ElementRef<HTMLElement>>('previewCard');
  private lastPreview = this.state.dryRun.state().state;

  constructor() {
    // The dry run's button is gone once it is pressed, and focus with it: go on from the card that
    // shows what comes next. Whoever has moved on to something else stays there. Not on the next
    // button: that is Cancel, and a held Enter key would press it.
    afterRenderEffect(() => {
      const preview = this.state.dryRun.state().state;
      const card = this.previewCard();
      if (preview === this.lastPreview) return;
      this.lastPreview = preview;
      const active = this.document.activeElement;
      if (!active || active === this.document.body) card?.nativeElement.focus();
    });
  }

  protected readonly destinationLook: Readonly<
    Record<WizardDestination, { icon: string; label: string; hint: string }>
  > = {
    profile: {
      icon: 'server',
      label: 'modals.wizard.review.destination.profile',
      hint: 'modals.wizard.review.destination.hintProfile',
    },
    quick_run: {
      icon: 'quick-run',
      label: 'modals.wizard.review.destination.quickRun',
      hint: 'modals.wizard.review.destination.hintQuickRun',
    },
    workflow: {
      icon: 'workflow',
      label: 'flow.tabs.workflow',
      hint: 'modals.wizard.review.destination.hintWorkflow',
    },
  };

  /** The two places of the picture: where the files are, and where they go. */
  protected readonly flow = computed<{ from: FlowNode; to: FlowNode }>(() => {
    const s = this.state;
    const p = s.plan();
    const whole = this.translate.instant('modals.wizard.review.wholeCloud');
    const cloud = (remote: string, type: string, folder: string): FlowNode => ({
      icon: this.iconService.getIconName(type),
      title: remote,
      text: folder || whole,
    });
    const here = cloud(s.remoteName(), s.remoteType(), s.cloudFolder());
    if (p?.needsSecondRemote) {
      return { from: here, to: cloud(s.targetRemote(), s.otherRemoteType(), s.targetFolder()) };
    }
    if (p?.flow === 'share') {
      const place = s.sharePlace();
      return {
        from: here,
        to: {
          icon: place.icon,
          title: this.translate.instant(`modals.wizard.places.${place.key}`),
          text: this.translate.instant('modals.wizard.places.homeNetwork'),
        },
      };
    }
    const saf = s.usesSaf();
    return {
      from: {
        icon: s.localPlaceIcon(),
        title: this.translate.instant(`modals.wizard.places.${s.localPlace()}`),
        text: saf
          ? this.translate.instant('modals.wizard.places.filesApp')
          : shortPath(s.localLabel()),
        hint: saf ? undefined : s.localLabel(),
      },
      to: here,
    };
  });
}
