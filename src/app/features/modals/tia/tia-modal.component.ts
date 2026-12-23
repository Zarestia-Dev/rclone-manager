import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { isMobile } from 'src/app/services/infrastructure/platform/api-client.service';
import { TiaModalOptions } from 'src/app/services/ui/modal.service';
import { MascotComponent, MascotMood } from 'src/app/shared/components/mascot/mascot.component';
import { HighlightComponent } from 'src/app/shared/components/highlight/highlight.component';
import { PillDirective } from 'src/app/shared/directives/pill.directive';
import { TiaFileSearchService } from './tia-file-search.service';
import { TiaAction, TiaResult, TiaSearchService } from './tia-search.service';

/** A pause this long means the typing is over: Tia stops reading along and shows how it went. */
const TYPING_PAUSE_MS = 500;

/**
 * Tia's search panel: one box that finds anything in the app, or a file in one remote, with what can
 * be done beside it.
 */
@Component({
  selector: 'app-tia-modal',
  imports: [
    MatButtonModule,
    MatIconModule,
    TranslatePipe,
    HighlightComponent,
    MascotComponent,
    PillDirective,
  ],
  providers: [TiaFileSearchService, TiaSearchService],
  templateUrl: './tia-modal.component.html',
  styleUrl: './tia-modal.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(keydown.arrowdown)': 'move($event, 1)',
    '(keydown.arrowup)': 'move($event, -1)',
  },
})
export class TiaModalComponent {
  private readonly dialogRef = inject<MatDialogRef<TiaModalComponent>>(MatDialogRef);
  private readonly search = inject(TiaSearchService);
  readonly files = inject(TiaFileSearchService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly input = viewChild.required<ElementRef<HTMLInputElement>>('searchInput');

  readonly query = signal('');
  readonly typing = signal(false);
  private typingTimer: ReturnType<typeof setTimeout> | undefined;

  readonly groups = computed(() => {
    const query = this.query().trim();
    const remote = this.files.remote();
    if (remote) return this.search.findFiles(remote, query);
    return query ? this.search.find(query) : this.search.suggestions();
  });

  /** The result Enter opens while the focus is in the search box. */
  readonly firstId = computed(() => this.groups()[0]?.results[0]?.id);

  /** The last search ended without an answer. */
  readonly nothingFound = computed(() => {
    if (this.groups().length || !this.query().trim()) return false;
    return !this.files.remote() || this.files.search()?.status === 'done';
  });

  readonly mood = computed<MascotMood>(() => {
    if (this.files.running()) return 'searching';
    if (!this.query().trim()) return 'attentive';
    if (this.typing()) return 'searching';
    if (this.nothingFound() || this.files.search()?.status === 'failed') return 'lost';
    return this.groups()[0]?.offer ? 'attentive' : 'found';
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.typingTimer));
    const handedOver = inject<TiaModalOptions | null>(MAT_DIALOG_DATA);
    if (handedOver) {
      this.query.set(handedOver.query);
      this.files.enter(handedOver.remote);
      void this.files.start(handedOver.query);
    }
    // Starting or stopping a file search takes away the button that did it, and its focus with it.
    afterRenderEffect(() => {
      const remote = this.files.remote();
      const search = this.files.search();
      if (document.activeElement !== document.body) return;
      // On a phone the keyboard covers the list, so it comes only for the name of a file.
      if (isMobile() && (!remote || search)) return;
      const box = this.input().nativeElement;
      box.focus();
      // The name of a remote found the remote; what is typed next is the name of a file.
      box.select();
    });
  }

  close(): void {
    this.dialogRef.close();
  }

  onInput(value: string): void {
    this.query.set(value);
    // What was found, or is being looked for, answers the text it was started with.
    this.files.stop();
    this.typing.set(true);
    clearTimeout(this.typingTimer);
    this.typingTimer = setTimeout(() => this.typing.set(false), TYPING_PAUSE_MS);
  }

  openFirst(event: Event): void {
    // The Enter that accepts an input method's suggestion is not meant for the results.
    if ((event as KeyboardEvent).isComposing) return;
    event.preventDefault();
    const first = this.groups()[0]?.results[0];
    if (first) this.open(first);
  }

  open(result: TiaResult): void {
    this.go(result.leaves, result.open);
  }

  runAction(action: TiaAction): void {
    this.go(action.leaves, action.run);
  }

  /** Backspace in the empty box goes back from a remote to the whole app. */
  leaveRemote(): void {
    if (!this.query()) this.files.leave();
  }

  /** Up and Down go through the results; above the first one is the search box. */
  move(event: Event, step: 1 | -1): void {
    event.preventDefault();
    const rows = Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('.result-main'));
    const row = (event.target as HTMLElement).closest('.result')?.querySelector('.result-main');
    const next = rows.indexOf(row as HTMLElement) + step;
    if (next < 0) this.input().nativeElement.focus();
    else rows[next]?.focus();
  }

  private go(leaves: boolean, run: () => unknown): void {
    if (!leaves) {
      void run();
      return;
    }
    // Once the panel is gone, so what opens next gets the focus and keeps it.
    this.dialogRef.afterClosed().subscribe(() => void run());
    this.dialogRef.close();
  }
}
