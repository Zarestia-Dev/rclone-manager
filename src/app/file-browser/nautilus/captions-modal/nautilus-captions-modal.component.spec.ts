import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconRegistry } from '@angular/material/icon';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { FileColumn } from '@app/types';
import { NautilusCaptionsModalComponent } from './nautilus-captions-modal.component';

describe('NautilusCaptionsModalComponent', () => {
  const close = vi.fn();

  const open = (captions: FileColumn[], lines = 3): NautilusCaptionsModalComponent => {
    TestBed.configureTestingModule({
      imports: [NautilusCaptionsModalComponent],
      providers: [
        provideTranslateService(),
        { provide: MatDialogRef, useValue: { close } },
        { provide: MAT_DIALOG_DATA, useValue: { captions, lines } },
        {
          provide: MatIconRegistry,
          useValue: {
            getNamedSvgIcon: vi.fn(() =>
              of(document.createElementNS('http://www.w3.org/2000/svg', 'svg'))
            ),
            getDefaultFontSetClass: vi.fn(() => 'material-icons'),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(NautilusCaptionsModalComponent);
    fixture.detectChanges();
    return fixture.componentInstance;
  };
  interface Internals {
    choices: () => (FileColumn | null)[];
    choose(line: number, column: FileColumn | null): void;
    isTaken(line: number, column: FileColumn): boolean;
    hasChanges: () => boolean;
    save(): void;
    cancel(): void;
  }

  beforeEach(() => close.mockReset());

  it('offers one line per caption, filled with the current choice', () => {
    const modal = open(['size', 'modified']) as unknown as Internals;
    expect(modal.choices()).toEqual(['size', 'modified', null]);
  });

  it('returns the chosen columns in line order', () => {
    const modal = open([]) as unknown as Internals;
    modal.choose(0, 'type');
    modal.choose(1, 'modified');
    modal.save();
    expect(close).toHaveBeenCalledExactlyOnceWith(['type', 'modified']);
  });

  it('empties the lines below a line set to none', () => {
    const modal = open(['size', 'type', 'modified']) as unknown as Internals;
    modal.choose(1, null);
    expect(modal.choices()).toEqual(['size', null, null]);
  });

  it('keeps the lines below when a line changes to another column', () => {
    const modal = open(['size', 'type']) as unknown as Internals;
    modal.choose(0, 'modified');
    expect(modal.choices()).toEqual(['modified', 'type', null]);
  });

  it('marks a column another line shows, but not the line that shows it', () => {
    const modal = open(['size', 'type']) as unknown as Internals;
    expect(modal.isTaken(1, 'size')).toBe(true);
    expect(modal.isTaken(0, 'size')).toBe(false);
    expect(modal.isTaken(2, 'location')).toBe(false);
  });

  it('shows a column once when the stored captions name it twice', () => {
    const modal = open(['size', 'size']) as unknown as Internals;
    expect(modal.choices()).toEqual(['size', null, null]);
  });

  it('keeps a caption the icons have no room for, and says which lines these are', () => {
    const modal = open(['size', 'type'], 1) as unknown as Internals & { data: { lines: number } };
    expect(modal.choices()).toEqual(['size', 'type', null]);
    expect(modal.data.lines).toBe(1);
  });

  it('can be saved only once something changed', () => {
    const modal = open(['size']) as unknown as Internals;
    expect(modal.hasChanges()).toBe(false);
    modal.choose(1, 'type');
    expect(modal.hasChanges()).toBe(true);
    modal.choose(1, null);
    expect(modal.hasChanges()).toBe(false);
  });

  it('returns nothing when cancelled', () => {
    const modal = open(['size']) as unknown as Internals;
    modal.cancel();
    expect(close).toHaveBeenCalledExactlyOnceWith();
  });
});
