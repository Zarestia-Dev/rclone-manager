import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconRegistry } from '@angular/material/icon';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { SettingRowComponent, SettingRowLayout } from './setting-row.component';

@Component({
  imports: [SettingRowComponent],
  template: `<app-setting-row
    [title]="title()"
    [subtitle]="subtitle()"
    [layout]="layout()"
    [required]="required()"
    [modified]="modified()"
    [disabled]="disabled()"
    [error]="error()"
    [hasDetails]="hasDetails()"
    [activatable]="activatable()"
    [highlight]="highlight()"
    [(expanded)]="expanded"
    (valueReset)="resets = resets + 1"
    (activate)="activations = activations + 1"
  >
    <button class="control">control</button>
    <p details class="more">the rest of the help</p>
  </app-setting-row>`,
})
class Host {
  readonly title = signal('Cache mode');
  readonly subtitle = signal('Keeps a local copy of files.');
  readonly layout = signal<SettingRowLayout>('field');
  readonly required = signal(false);
  readonly modified = signal(false);
  readonly disabled = signal(false);
  readonly error = signal('');
  readonly hasDetails = signal(false);
  readonly activatable = signal(false);
  readonly highlight = signal('');
  readonly expanded = signal(false);
  resets = 0;
  activations = 0;
}

describe('SettingRowComponent', () => {
  let fixture: ComponentFixture<Host>;
  let host: Host;
  let root: HTMLElement;
  const q = <T extends HTMLElement>(selector: string): T | null => root.querySelector<T>(selector);
  const update = (): void => fixture.detectChanges();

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
      shared: { settingControl: { resetToDefault: 'Reset to default', details: 'Details' } },
    });
    fixture = TestBed.createComponent(Host);
    host = fixture.componentInstance;
    root = fixture.nativeElement;
    update();
  });

  it('shows the title, the subtitle and the control', () => {
    expect(q('.title')?.textContent?.trim()).toBe('Cache mode');
    expect(q('.subtitle')?.textContent?.trim()).toBe('Keeps a local copy of files.');
    expect(q('.control')).not.toBeNull();
  });

  it('leaves out an empty subtitle, and marks a required setting without reading the mark aloud', () => {
    host.subtitle.set('');
    host.required.set(true);
    update();
    expect(q('.subtitle')).toBeNull();
    expect(q('.required')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('passes the layout on for the stylesheet to read', () => {
    expect(q('app-setting-row')?.getAttribute('data-layout')).toBe('field');
    host.layout.set('inline');
    update();
    expect(q('app-setting-row')?.getAttribute('data-layout')).toBe('inline');
  });

  describe('reset', () => {
    it('is offered only once the value is not the default', () => {
      expect(q('.reset')).toBeNull();
      host.modified.set(true);
      update();
      expect(q('.reset')).not.toBeNull();
    });

    it('names the setting it resets and reports a press', () => {
      host.modified.set(true);
      update();
      const reset = q<HTMLButtonElement>('.reset');
      expect(reset?.getAttribute('aria-label')).toBe('Reset to default: Cache mode');
      expect(reset?.getAttribute('title')).toBe('Reset to default');
      reset?.click();
      expect(host.resets).toBe(1);
    });

    it('is disabled with its setting', () => {
      host.modified.set(true);
      host.disabled.set(true);
      update();
      expect(q<HTMLButtonElement>('.reset')?.disabled).toBe(true);
    });
  });

  describe('details', () => {
    it('are offered only when there are some, and shown only while open', () => {
      expect(q('.details-toggle')).toBeNull();
      host.hasDetails.set(true);
      update();
      expect(q('.details-toggle')?.getAttribute('aria-expanded')).toBe('false');
      expect(q('.more')).toBeNull();

      q<HTMLButtonElement>('.details-toggle')?.click();
      update();
      expect(host.expanded()).toBe(true);
      expect(q('.details-toggle')?.getAttribute('aria-expanded')).toBe('true');
      expect(q('.more')?.textContent).toBe('the rest of the help');

      q<HTMLButtonElement>('.details-toggle')?.click();
      update();
      expect(q('.more')).toBeNull();
    });

    it('can be opened from outside, as a search does', () => {
      host.hasDetails.set(true);
      host.expanded.set(true);
      update();
      expect(q('.more')).not.toBeNull();
    });

    it('shorten the subtitle to two lines until they are open, and only then', () => {
      expect(q('.subtitle')?.classList.contains('clamped')).toBe(false);
      host.hasDetails.set(true);
      update();
      expect(q('.subtitle')?.classList.contains('clamped')).toBe(true);
      host.expanded.set(true);
      update();
      expect(q('.subtitle')?.classList.contains('clamped')).toBe(false);
    });

    it('do not count as a click on the setting', () => {
      host.hasDetails.set(true);
      host.activatable.set(true);
      host.expanded.set(true);
      update();
      q<HTMLButtonElement>('.details-toggle')?.click();
      q('.more')?.click();
      expect(host.activations).toBe(0);
    });
  });

  describe('activation', () => {
    it('treats a click on the text as a click on the control, when asked to', () => {
      q('.text')?.click();
      expect(host.activations).toBe(0);
      host.activatable.set(true);
      update();
      q('.text')?.click();
      expect(host.activations).toBe(1);
    });

    it('does not treat a click on the control as one on the text', () => {
      host.activatable.set(true);
      update();
      q('.control')?.click();
      expect(host.activations).toBe(0);
    });
  });

  it('announces an error under the setting', () => {
    expect(q('.error')).toBeNull();
    host.error.set('Not a duration.');
    update();
    expect(q('.error')?.getAttribute('role')).toBe('alert');
    expect(q('.error')?.textContent).toContain('Not a duration.');
  });

  it('marks what a search matches in the title and the subtitle', () => {
    host.highlight.set('cache');
    update();
    expect(q('.title mark')?.textContent).toBe('Cache');
    host.highlight.set('local');
    update();
    expect(q('.subtitle mark')?.textContent).toBe('local');
  });

  it('reads nothing as HTML, and turns the markdown of the subtitle into links', () => {
    host.title.set('<img src=x onerror=alert(1)>');
    host.subtitle.set('<img src=y onerror=alert(2)> See [the docs](https://rclone.org)');
    update();
    expect(q('.title img')).toBeNull();
    expect(q('.title')?.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(q('.subtitle img')).toBeNull();
    expect(q('.subtitle a')?.getAttribute('href')).toBe('https://rclone.org');
  });
});
