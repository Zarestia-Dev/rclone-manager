import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NumberInputComponent } from './number-input.component';

@Component({
  imports: [ReactiveFormsModule, NumberInputComponent],
  template: `<app-number-input
    [formControl]="control"
    [min]="min()"
    [max]="max()"
    [step]="step()"
    [isFloat]="isFloat()"
    [invalid]="invalid()"
    (valueCommit)="commits = commits + 1"
  />`,
})
class Host {
  readonly control = new FormControl<number | null>(null);
  readonly min = signal<number | undefined>(undefined);
  readonly max = signal<number | undefined>(undefined);
  readonly step = signal(1);
  readonly isFloat = signal(false);
  readonly invalid = signal(false);
  commits = 0;
}

describe('NumberInputComponent', () => {
  let fixture: ComponentFixture<Host>;
  let host: Host;
  let input: HTMLInputElement;
  let minus: HTMLButtonElement;
  let plus: HTMLButtonElement;

  const type = (text: string): void => {
    input.value = text;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const blur = (): void => {
    input.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
  };
  const key = (name: string, kind: 'keydown' | 'keyup' = 'keydown'): KeyboardEvent => {
    const event = new KeyboardEvent(kind, { key: name, cancelable: true });
    input.dispatchEvent(event);
    fixture.detectChanges();
    return event;
  };
  const press = (button: HTMLButtonElement): void => {
    button.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1 }));
    fixture.detectChanges();
  };
  const release = (button: HTMLButtonElement): void => {
    button.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
    fixture.detectChanges();
  };

  beforeEach(() => {
    // jsdom has no pointer capture.
    HTMLElement.prototype.setPointerCapture = vi.fn();
    TestBed.configureTestingModule({ imports: [Host] });
    fixture = TestBed.createComponent(Host);
    host = fixture.componentInstance;
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    input = el.querySelector('input') as HTMLInputElement;
    [minus, plus] = Array.from(el.querySelectorAll('button'));
  });

  afterEach(() => vi.useRealTimers());

  describe('value', () => {
    it('shows the value the form sets, and nothing for null', () => {
      host.control.setValue(12);
      fixture.detectChanges();
      expect(input.value).toBe('12');
      host.control.setValue(null);
      fixture.detectChanges();
      expect(input.value).toBe('');
    });

    it('sends a number to the form, and null for an empty or lone minus field', () => {
      type('42');
      expect(host.control.value).toBe(42);
      type('');
      expect(host.control.value).toBeNull();
      type('-');
      expect(host.control.value).toBeNull();
    });

    it('drops characters a number cannot contain, including pasted text', () => {
      type('1a2 3');
      expect(input.value).toBe('123');
      expect(host.control.value).toBe(123);
      type('4.5');
      expect(input.value).toBe('45');
    });

    it('allows a leading minus only when the minimum permits negatives', () => {
      type('-5');
      expect(input.value).toBe('-5');
      host.min.set(0);
      fixture.detectChanges();
      type('-5');
      expect(input.value).toBe('5');
      type('5-3');
      expect(input.value).toBe('53');
    });

    it('takes a comma as the decimal point of a float and keeps only the first one', () => {
      host.isFloat.set(true);
      fixture.detectChanges();
      type('1,5');
      expect(input.value).toBe('1.5');
      expect(host.control.value).toBe(1.5);
      type('1.2.3');
      expect(input.value).toBe('1.23');
    });
  });

  describe('bounds', () => {
    beforeEach(() => {
      host.min.set(10);
      host.max.set(20);
      fixture.detectChanges();
    });

    it('brings a typed value inside the bounds when the field is left', () => {
      type('5');
      expect(host.control.value).toBe(5);
      blur();
      expect(host.control.value).toBe(10);
      expect(input.value).toBe('10');
      type('99');
      blur();
      expect(host.control.value).toBe(20);
    });

    it('disables the button that would step out of the bounds', () => {
      host.control.setValue(10);
      fixture.detectChanges();
      expect(minus.disabled).toBe(true);
      expect(plus.disabled).toBe(false);
      host.control.setValue(20);
      fixture.detectChanges();
      expect(plus.disabled).toBe(true);
    });

    it('does not step past a bound', () => {
      host.control.setValue(19);
      fixture.detectChanges();
      key('ArrowUp');
      key('ArrowUp');
      expect(host.control.value).toBe(20);
    });

    it('exposes the bounds and the value to assistive technology', () => {
      host.control.setValue(15);
      fixture.detectChanges();
      expect(input.getAttribute('role')).toBe('spinbutton');
      expect(input.getAttribute('aria-valuemin')).toBe('10');
      expect(input.getAttribute('aria-valuemax')).toBe('20');
      expect(input.getAttribute('aria-valuenow')).toBe('15');
    });
  });

  describe('stepping', () => {
    it('steps with the arrow keys and keeps the caret where it is', () => {
      host.control.setValue(5);
      fixture.detectChanges();
      expect(key('ArrowUp').defaultPrevented).toBe(true);
      expect(host.control.value).toBe(6);
      key('ArrowDown');
      key('ArrowDown');
      expect(host.control.value).toBe(4);
    });

    it('starts from zero in an empty field', () => {
      key('ArrowUp');
      expect(host.control.value).toBe(1);
    });

    it('steps by the step and does not leave float noise in the field', () => {
      host.isFloat.set(true);
      host.step.set(0.1);
      host.control.setValue(0.2);
      fixture.detectChanges();
      key('ArrowUp');
      expect(host.control.value).toBe(0.3);
      expect(input.value).toBe('0.3');
    });

    it('steps once on a press and repeats while it is held', () => {
      vi.useFakeTimers();
      host.control.setValue(0);
      fixture.detectChanges();
      press(plus);
      expect(host.control.value).toBe(1);
      vi.advanceTimersByTime(399);
      expect(host.control.value).toBe(1);
      vi.advanceTimersByTime(1 + 80 * 3);
      expect(host.control.value).toBe(4);
      release(plus);
      vi.advanceTimersByTime(1000);
      expect(host.control.value).toBe(4);
    });

    it('steps down with the minus button', () => {
      host.control.setValue(3);
      fixture.detectChanges();
      press(minus);
      release(minus);
      expect(host.control.value).toBe(2);
    });
  });

  describe('valueCommit', () => {
    it('fires once when the field is left after typing', () => {
      type('7');
      expect(host.commits).toBe(0);
      blur();
      expect(host.commits).toBe(1);
      blur();
      expect(host.commits).toBe(1);
    });

    it('does not fire for a field that was only focused and left', () => {
      blur();
      expect(host.commits).toBe(0);
    });

    it('fires on Enter', () => {
      type('7');
      key('Enter');
      expect(host.commits).toBe(1);
    });

    it('fires once when a held press ends, not on every step', () => {
      vi.useFakeTimers();
      host.control.setValue(0);
      fixture.detectChanges();
      press(plus);
      vi.advanceTimersByTime(400 + 80 * 5);
      expect(host.commits).toBe(0);
      release(plus);
      expect(host.commits).toBe(1);
    });

    it('ends a held press at the bound, even if the button never sees the pointer go up', () => {
      vi.useFakeTimers();
      host.max.set(3);
      host.control.setValue(0);
      fixture.detectChanges();
      press(plus);
      vi.advanceTimersByTime(400 + 80 * 10);
      expect(host.control.value).toBe(3);
      expect(host.commits).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('does not fire for a pointer that left a button without pressing it', () => {
      release(plus);
      expect(host.commits).toBe(0);
    });

    it('fires when an arrow key is released', () => {
      key('ArrowUp');
      key('ArrowUp');
      expect(host.commits).toBe(0);
      key('ArrowUp', 'keyup');
      expect(host.commits).toBe(1);
    });
  });

  describe('state', () => {
    it('disables the field and both buttons', () => {
      host.control.disable();
      fixture.detectChanges();
      expect(input.disabled).toBe(true);
      expect(minus.disabled).toBe(true);
      expect(plus.disabled).toBe(true);
      press(plus);
      expect(host.control.value).toBeNull();
    });

    it('shows the error state the caller asks for', () => {
      const field = (fixture.nativeElement as HTMLElement).querySelector('mat-form-field');
      expect(field?.classList.contains('mat-form-field-invalid')).toBe(false);
      host.invalid.set(true);
      fixture.detectChanges();
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(field?.classList.contains('mat-form-field-invalid')).toBe(true);
    });
  });
});
