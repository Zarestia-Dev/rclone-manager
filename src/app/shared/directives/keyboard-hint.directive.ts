import {
  ChangeDetectionStrategy,
  Component,
  ComponentRef,
  Directive,
  ElementRef,
  OnChanges,
  OnDestroy,
  inject,
  input,
} from '@angular/core';
import { Overlay, OverlayRef } from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';

@Component({
  selector: 'app-keyboard-hint',
  template: '{{ text() }}',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
  styles: `
    :host {
      display: block;
      max-inline-size: min(28ch, calc(100vw - 16px));
      padding: var(--space-xs) var(--space-sm);
      border-radius: var(--radius-xxs);
      background: var(--mat-sys-inverse-surface);
      color: var(--mat-sys-inverse-on-surface);
      box-shadow: var(--shadow-popover);
      font: var(--mat-sys-body-small);
      overflow-wrap: anywhere;
    }
  `,
})
class KeyboardHintComponent {
  readonly text = input.required<string>();
}

/** Shows the button's native title to keyboard users. The visual copy stays hidden from assistive technology. */
@Directive({
  selector: 'button[appKeyboardHint]',
  host: {
    '[attr.title]': 'label()',
    '(focus)': 'show()',
    '(blur)': 'hide()',
    '(keydown.escape)': 'dismiss($event)',
  },
})
export class KeyboardHintDirective implements OnChanges, OnDestroy {
  readonly label = input.required<string>({ alias: 'appKeyboardHint' });

  private readonly button = inject(ElementRef<HTMLButtonElement>).nativeElement;
  private readonly overlay = inject(Overlay);
  private hint?: { overlay: OverlayRef; component: ComponentRef<KeyboardHintComponent> };

  protected show(): void {
    const text = this.label().trim();
    if (!text || !this.button.matches(':focus-visible')) return;

    const position = this.overlay
      .position()
      .flexibleConnectedTo(this.button)
      .withViewportMargin(8)
      .withPositions([
        { originX: 'center', originY: 'bottom', overlayX: 'center', overlayY: 'top', offsetY: 6 },
        { originX: 'center', originY: 'top', overlayX: 'center', overlayY: 'bottom', offsetY: -6 },
      ]);
    const overlay = this.overlay.create({
      positionStrategy: position,
      scrollStrategy: this.overlay.scrollStrategies.reposition(),
    });
    const component = overlay.attach(new ComponentPortal(KeyboardHintComponent));
    component.setInput('text', text);
    overlay.overlayElement.style.pointerEvents = 'none';
    this.hint = { overlay, component };
  }

  protected hide(): void {
    this.hint?.overlay.dispose();
    this.hint = undefined;
  }

  protected dismiss(event: Event): void {
    if (!this.hint) return;
    event.preventDefault();
    event.stopPropagation();
    this.hide();
  }

  ngOnChanges(): void {
    const text = this.label().trim();
    if (text) this.hint?.component.setInput('text', text);
    else this.hide();
  }

  ngOnDestroy(): void {
    this.hide();
  }
}
