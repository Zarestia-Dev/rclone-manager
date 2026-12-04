import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { KeyboardHintDirective } from './keyboard-hint.directive';

@Component({
  imports: [KeyboardHintDirective],
  template: `
    @if (showButton()) {
      <button [appKeyboardHint]="label()" aria-label="Add a remote"></button>
    }
    <button>Next</button>
  `,
})
class TestHost {
  readonly label = signal('Add a remote');
  readonly showButton = signal(true);
}

function setup(keyboardFocus = true): {
  button: HTMLButtonElement;
  next: HTMLButtonElement;
  fixture: ComponentFixture<TestHost>;
} {
  const fixture = TestBed.createComponent(TestHost);
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  const [button, next] = root.querySelectorAll('button');
  const matches = button.matches.bind(button);
  vi.spyOn(button, 'matches').mockImplementation(selector =>
    selector === ':focus-visible' ? keyboardFocus : matches(selector)
  );
  return { button, next, fixture };
}

function hint(): HTMLElement | null {
  return document.querySelector('app-keyboard-hint');
}

describe('KeyboardHintDirective', () => {
  it('mirrors the native title on keyboard focus without changing the accessible name', () => {
    const { button, fixture } = setup();
    expect(hint()).toBeNull();

    button.focus();
    fixture.detectChanges();

    expect(hint()?.textContent?.trim()).toBe('Add a remote');
    expect(hint()?.getAttribute('aria-hidden')).toBe('true');
    expect(button.title).toBe('Add a remote');
    expect(button.getAttribute('aria-label')).toBe('Add a remote');
    expect(document.activeElement).toBe(button);
  });

  it('keeps only the native title on pointer focus', () => {
    const { button, fixture } = setup(false);
    button.focus();
    fixture.detectChanges();
    expect(hint()).toBeNull();
    expect(button.title).toBe('Add a remote');
  });

  it('removes the hint when focus moves away or its button is removed', () => {
    const { button, next, fixture } = setup();
    button.focus();
    fixture.detectChanges();
    expect(hint()).not.toBeNull();

    next.focus();
    expect(hint()).toBeNull();

    button.focus();
    fixture.detectChanges();
    expect(hint()).not.toBeNull();
    fixture.componentInstance.showButton.set(false);
    fixture.detectChanges();
    expect(hint()).toBeNull();
  });

  it('dismisses the hint on Escape while keeping focus and letting the next Escape through', () => {
    const { button, fixture } = setup();
    button.focus();
    fixture.detectChanges();
    const escape = (): boolean =>
      button.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );

    expect(escape()).toBe(false);
    expect(hint()).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(escape()).toBe(true);
  });

  it('updates the hint when the title changes and hides it when the title becomes blank', () => {
    const { button, fixture } = setup();
    button.focus();
    fixture.detectChanges();

    fixture.componentInstance.label.set('Füge ein Remote hinzu');
    fixture.detectChanges();
    expect(hint()?.textContent?.trim()).toBe('Füge ein Remote hinzu');
    expect(button.title).toBe('Füge ein Remote hinzu');

    fixture.componentInstance.label.set('  ');
    fixture.detectChanges();
    expect(hint()).toBeNull();
  });
});
