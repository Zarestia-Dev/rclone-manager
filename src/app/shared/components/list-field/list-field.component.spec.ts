import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl } from '@angular/forms';
import { MatIconRegistry } from '@angular/material/icon';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { ListFieldComponent } from './list-field.component';

@Component({
  imports: [ListFieldComponent],
  template: `<app-list-field
    [controls]="controls()"
    [label]="'Flags'"
    [sensitive]="sensitive()"
    [disabled]="disabled()"
    (add)="events.push('add')"
    (remove)="events.push('remove ' + $event)"
    (commit)="events.push('commit')"
  />`,
})
class Host {
  readonly controls = signal([new FormControl('a'), new FormControl('b')]);
  readonly sensitive = signal(false);
  readonly disabled = signal(false);
  readonly events: string[] = [];
}

describe('ListFieldComponent', () => {
  let host: Host;
  let root: HTMLElement;
  let update: () => void;
  const inputs = (): HTMLInputElement[] => Array.from(root.querySelectorAll('input'));
  const buttons = (): HTMLButtonElement[] => Array.from(root.querySelectorAll('button'));

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [Host],
      providers: [
        provideTranslateService({ lang: 'en' }),
        {
          provide: MatIconRegistry,
          useValue: {
            getNamedSvgIcon: (): Observable<SVGElement> =>
              of(document.createElementNS('http://www.w3.org/2000/svg', 'svg')),
          },
        },
      ],
    });
    TestBed.inject(TranslateService).setTranslation('en', {
      shared: {
        settingControl: {
          addItem: 'Add Item',
          aria: {
            item: '{{name}} item {{index}}',
            removeItem: 'Remove {{name}} item {{index}}',
            addItem: 'Add new {{name}} item',
          },
        },
      },
    });
    const fixture = TestBed.createComponent(Host);
    host = fixture.componentInstance;
    root = fixture.nativeElement;
    update = (): void => fixture.detectChanges();
    update();
  });

  it('shows a field for each control, with the value in it', () => {
    expect(inputs().map(input => input.value)).toEqual(['a', 'b']);
  });

  it('names each field and each button after the setting and the place of the item', () => {
    expect(inputs().map(input => input.getAttribute('aria-label'))).toEqual([
      'Flags item 1',
      'Flags item 2',
    ]);
    expect(buttons().map(button => button.getAttribute('aria-label'))).toEqual([
      'Remove Flags item 1',
      'Remove Flags item 2',
      'Add new Flags item',
    ]);
    expect(buttons().at(-1)?.textContent).toContain('Add Item');
  });

  it('reports what is pressed and what is left, and changes nothing itself', () => {
    buttons()[1].click();
    buttons().at(-1)?.click();
    inputs()[0].dispatchEvent(new Event('blur'));
    expect(host.events).toEqual(['remove 1', 'add', 'commit']);
    expect(host.controls().length).toBe(2);
  });

  it('follows the controls it is given', () => {
    host.controls.update(controls => [...controls, new FormControl('c')]);
    update();
    expect(inputs().map(input => input.value)).toEqual(['a', 'b', 'c']);
  });

  it('disables the buttons with the list', () => {
    host.disabled.set(true);
    update();
    expect(buttons().every(button => button.disabled)).toBe(true);
  });

  describe('a list of secrets', () => {
    const copyEvent = (type: 'copy' | 'cut'): Event => {
      const event = new Event(type, { cancelable: true });
      inputs()[0].dispatchEvent(event);
      return event;
    };

    it('masks the items and cannot be copied out', () => {
      host.sensitive.set(true);
      update();
      expect(inputs().every(input => input.type === 'password')).toBe(true);
      expect(inputs()[0].getAttribute('autocomplete')).toBe('off');
      expect(copyEvent('copy').defaultPrevented).toBe(true);
      expect(copyEvent('cut').defaultPrevented).toBe(true);
    });

    it('shows and copies an ordinary list as it is', () => {
      expect(inputs().every(input => input.type === 'text')).toBe(true);
      expect(copyEvent('copy').defaultPrevented).toBe(false);
    });
  });
});
