import { LiveAnnouncer } from '@angular/cdk/a11y';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { GuideStep, TiaGuideService } from 'src/app/services/ui/tia-guide.service';
import { MascotComponent } from '../mascot/mascot.component';
import { TiaGuideComponent } from './tia-guide.component';

describe('TiaGuideComponent', () => {
  let fixture: ComponentFixture<TiaGuideComponent>;
  let guide: TiaGuideService;
  let page: HTMLElement;
  const announce = vi.fn();
  const isMascotShown = signal(false);

  const step = (id: string, path?: string): GuideStep => ({
    target: `#${id}, .like-${id}`,
    text: `About ${id}`,
    path,
  });
  /** jsdom has no layout, so everything on the page counts as drawn, at this place. */
  const put = (id: string, x = 500, parent = page): HTMLElement => {
    const element = document.createElement('button');
    element.id = id;
    element.getBoundingClientRect = (): DOMRect => new DOMRect(x, 100, 40, 40);
    parent.append(element);
    return element;
  };
  const balloon = (): HTMLElement | null => document.querySelector('.tia-guide');
  const says = async (text: string): Promise<void> => {
    await vi.waitFor(() => expect(balloon()?.textContent).toContain(text));
  };
  const isGone = async (): Promise<void> => {
    await vi.waitFor(() => expect(guide.steps()).toEqual([]));
    fixture.detectChanges();
    expect(balloon()).toBeNull();
    expect(document.querySelector('[data-tia-mark]')).toBeNull();
  };
  const marked = (): string | undefined => document.querySelector('[data-tia-mark]')?.id;
  const next = (): void =>
    document.querySelector<HTMLElement>('.tia-guide .guide-actions button')?.click();
  const show = (...steps: GuideStep[]): void => {
    guide.show(...steps);
    fixture.detectChanges();
  };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
      new DOMRect(),
    ] as unknown as DOMRectList);
    page = document.createElement('main');
    document.body.append(page);
    TestBed.configureTestingModule({
      imports: [TiaGuideComponent],
      providers: [
        { provide: AppSettingsService, useValue: { isMascotShown } },
        provideTranslateService(),
        { provide: LiveAnnouncer, useValue: { announce } },
      ],
    });
    guide = TestBed.inject(TiaGuideService);
    fixture = TestBed.createComponent(TiaGuideComponent);
  });

  afterEach(() => {
    fixture.destroy();
    page.remove();
    isMascotShown.set(false);
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('marks the element, says what it is about and goes when it is used', async () => {
    const field = put('field');
    show(step('field'));
    await says('About field');
    expect(marked()).toBe('field');
    expect(announce).toHaveBeenCalledExactlyOnceWith('About field');
    // One thing needs no counter.
    expect(balloon()?.querySelector('.guide-actions')).toBeNull();
    field.click();
    await isGone();
  });

  it('waits until the element is there', async () => {
    show(step('late'));
    expect(balloon()).toBeNull();
    put('late');
    await says('About late');
  });

  it('gives up on what never shows up', async () => {
    vi.useFakeTimers();
    show(step('never'));
    vi.advanceTimersByTime(10_000);
    expect(guide.steps()).toEqual([]);
  });

  it('leaves out the steps that are not on the page', async () => {
    put('first');
    put('third');
    show(step('first'), step('second'), step('third'));
    await says('1 / 2');
    next();
    await says('About third');
    expect(marked()).toBe('third');
    next();
    await isGone();
  });

  it('goes on to what the click on the marked element made appear', async () => {
    put('library').addEventListener('click', () => put('node'));
    show(step('library'), step('node'));
    await says('About library');
    document.getElementById('library')?.click();
    await says('About node');
    expect(balloon()?.textContent).toContain('2 / 2');
  });

  it('takes a click on one like it as good', async () => {
    put('a');
    const like = put('other');
    like.className = 'like-a';
    show(step('a'));
    await says('About a');
    like.click();
    await isGone();
  });

  it('goes on by one step when the click takes the element away', async () => {
    const a = put('a');
    a.addEventListener('click', () => a.remove());
    put('b');
    put('c');
    show(step('a'), step('b'), step('c'));
    await says('About a');
    a.click();
    await says('About b');
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(marked()).toBe('b');
  });

  it('points at the field that holds the path of the error', async () => {
    for (const path of ['/photos', '/missing']) {
      const row = document.createElement('div');
      row.className = 'like-row';
      row.id = path;
      const input = document.createElement('input');
      input.value = path;
      row.append(input);
      page.append(row);
    }
    show(step('row', 'local:/missing'));
    await says('About row');
    expect(marked()).toBe('/missing');
  });

  it('closes on Escape without closing the dialog it points into', async () => {
    const dialog = document.createElement('mat-dialog-container');
    page.append(dialog);
    put('field', 500, dialog);
    const onDialog = vi.fn();
    document.body.addEventListener('keydown', onDialog);
    show(step('field'));
    await says('About field');
    const escape = (): boolean =>
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    escape();
    await isGone();
    expect(onDialog).not.toHaveBeenCalled();
    escape();
    expect(onDialog).toHaveBeenCalledOnce();
    document.body.removeEventListener('keydown', onDialog);
  });

  it('does not point at what a dialog or another workspace covers', async () => {
    const dialog = document.createElement('mat-dialog-container');
    page.append(dialog);
    put('field');
    show(step('field'));
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(balloon()).toBeNull();
    dialog.remove();
    await says('About field');
    page.inert = true;
    page.setAttribute('inert', '');
    await isGone();
  });

  it('has Tia stand on the side where the element is', async () => {
    put('left', 10);
    put('right', window.innerWidth - 60);
    show(step('left'), step('right'));
    await says('About left');
    const fromLeft = (): boolean => !!document.querySelector('.tia-balloon.from-left');
    expect(fromLeft()).toBe(true);
    next();
    await says('About right');
    expect(fromLeft()).toBe(false);
  });

  it('sends Tia back while it still stands on the page', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    isMascotShown.set(true);
    put('field');
    show(step('field'));
    await says('About field');
    const onPage: boolean[] = [];
    const handBack = MascotComponent.prototype.handBack;
    vi.spyOn(MascotComponent.prototype, 'handBack').mockImplementation(function (
      this: MascotComponent
    ) {
      onPage.push(!!document.querySelector('.tia-guide app-mascot'));
      // Without it this Tia stays the one that is drawn, also for the specs that follow.
      handBack.call(this);
    });
    guide.close();
    await isGone();
    expect(onPage[0]).toBe(true);
  });
});
