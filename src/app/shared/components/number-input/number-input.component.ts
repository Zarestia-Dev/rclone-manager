import {
  ChangeDetectionStrategy,
  Component,
  computed,
  forwardRef,
  input,
  OnDestroy,
  output,
  signal,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';

const HOLD_DELAY_MS = 400;
const HOLD_INTERVAL_MS = 80;

/**
 * A number field with − and + inside it: the buttons step on press and repeat while held, the
 * arrow keys step too. `valueCommit` fires when the user is done (blur, Enter, end of a press or
 * of a key), and only if the value changed, so a caller can save there.
 */
@Component({
  selector: 'app-number-input',
  imports: [MatFormFieldModule, MatInputModule, MatIconModule],
  templateUrl: './number-input.component.html',
  styleUrl: './number-input.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => NumberInputComponent),
      multi: true,
    },
  ],
})
export class NumberInputComponent implements ControlValueAccessor, OnDestroy {
  readonly placeholder = input('');
  readonly step = input(1);
  readonly min = input<number>();
  readonly max = input<number>();
  readonly isFloat = input(false);
  readonly ariaLabel = input('');
  /** Shows the field in its error state (it holds no form control of its own); the caller owns the message. */
  readonly invalid = input(false);

  readonly valueCommit = output<void>();

  protected readonly text = signal('');
  protected readonly disabled = signal(false);

  private readonly value = signal<number | null>(null);
  protected readonly atMin = computed(() => this.isAtBound(this.min(), -1));
  protected readonly atMax = computed(() => this.isAtBound(this.max(), 1));
  /** Negative numbers are typed only where the lower bound allows them. */
  protected readonly allowNegative = computed(() => (this.min() ?? -Infinity) < 0);

  private changed = false;
  private holdDelay: ReturnType<typeof setTimeout> | null = null;
  private holdInterval: ReturnType<typeof setInterval> | null = null;

  private onChange: (value: number | null) => void = () => {
    /* replaced by registerOnChange */
  };
  private onTouched: () => void = () => {
    /* replaced by registerOnTouched */
  };

  ngOnDestroy(): void {
    this.clearHold();
  }

  writeValue(value: unknown): void {
    // The form already holds a number: whether the field takes decimals matters only for typing.
    const number = value === null || value === undefined || value === '' ? NaN : Number(value);
    const parsed = Number.isNaN(number) ? null : number;
    this.value.set(parsed);
    this.text.set(parsed === null ? '' : String(parsed));
  }

  registerOnChange(fn: (value: number | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.disabled.set(isDisabled);
  }

  /** Keeps only what a number can contain, so a paste or a soft keyboard cannot add letters. */
  protected onInput(event: Event): void {
    const field = event.target as HTMLInputElement;
    const cleaned = this.sanitize(field.value);
    if (cleaned !== field.value) field.value = cleaned;
    this.text.set(cleaned);
    this.setValue(this.parse(cleaned));
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      this.finish();
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      this.stepBy(event.key === 'ArrowUp' ? 1 : -1);
    }
  }

  protected onKeyup(event: KeyboardEvent): void {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') this.emitCommit();
  }

  protected onBlur(): void {
    this.finish();
    this.onTouched();
  }

  protected startHold(direction: 1 | -1, event: PointerEvent): void {
    if (this.disabled()) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.clearHold();
    this.stepBy(direction);
    this.holdDelay = setTimeout(() => {
      this.holdInterval = setInterval(() => this.stepBy(direction), HOLD_INTERVAL_MS);
    }, HOLD_DELAY_MS);
  }

  protected stopHold(): void {
    if (!this.holdDelay && !this.holdInterval) return;
    this.clearHold();
    this.emitCommit();
  }

  /** Brings a typed value inside min and max, then reports it. */
  private finish(): void {
    const value = this.value();
    if (value !== null) {
      const bounded = this.clamp(value);
      if (bounded !== value) {
        this.text.set(String(bounded));
        this.setValue(bounded);
      }
    }
    this.emitCommit();
  }

  private stepBy(direction: 1 | -1): void {
    if (this.disabled()) return;
    const next = this.clamp((this.value() ?? 0) + this.step() * direction);
    // At the bound the button turns disabled and may never see the pointer go up: the press ends here.
    if (next === this.value()) {
      this.clearHold();
      this.emitCommit();
      return;
    }
    // A float step such as 0.1 must not leave 0.30000000000000004 in the field.
    const rounded = this.isFloat() ? parseFloat(next.toPrecision(15)) : next;
    this.text.set(String(rounded));
    this.setValue(rounded);
  }

  private setValue(value: number | null): void {
    this.value.set(value);
    this.changed = true;
    this.onChange(value);
  }

  private emitCommit(): void {
    if (!this.changed) return;
    this.changed = false;
    this.valueCommit.emit();
  }

  private clearHold(): void {
    if (this.holdDelay) clearTimeout(this.holdDelay);
    if (this.holdInterval) clearInterval(this.holdInterval);
    this.holdDelay = this.holdInterval = null;
  }

  private clamp(value: number): number {
    return Math.min(this.max() ?? Infinity, Math.max(this.min() ?? -Infinity, value));
  }

  private isAtBound(bound: number | undefined, direction: 1 | -1): boolean {
    const value = this.value();
    return bound !== undefined && value !== null && (value - bound) * direction >= 0;
  }

  private parse(text: string): number | null {
    const value = this.isFloat() ? parseFloat(text) : parseInt(text, 10);
    return Number.isNaN(value) ? null : value;
  }

  private sanitize(raw: string): string {
    const decimal = this.isFloat();
    const cleaned = raw.replace(decimal ? /[^\d.,-]/g : /[^\d-]/g, '').replace(/,/g, '.');
    const negative = this.allowNegative() && cleaned.startsWith('-') ? '-' : '';
    const [whole, ...fraction] = cleaned.replace(/-/g, '').split('.');
    return negative + whole + (decimal && fraction.length ? '.' + fraction.join('') : '');
  }
}
