import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { TabStripComponent } from './tab-strip.component';

describe('TabStripComponent', () => {
  let fixture: ComponentFixture<TabStripComponent<string>>;
  let picked: string[];
  const tabs = (): HTMLButtonElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll('[role=tab]'));
  const press = (key: string): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key, cancelable: true });
    tabs()
      .find(tab => tab.tabIndex === 0)
      ?.dispatchEvent(event);
    fixture.detectChanges();
    return event;
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [TabStripComponent],
      providers: [provideTranslateService()],
    });
    fixture = TestBed.createComponent<TabStripComponent<string>>(TabStripComponent);
    fixture.componentRef.setInput(
      'tabs',
      ['a', 'b', 'c'].map(id => ({ id, labelKey: id }))
    );
    fixture.componentRef.setInput('selected', 'a');
    fixture.componentRef.setInput('label', 'Tabs');
    picked = [];
    fixture.componentInstance.selectTab.subscribe(id => {
      picked.push(id);
      fixture.componentRef.setInput('selected', id);
    });
    document.body.append(fixture.nativeElement);
    fixture.detectChanges();
  });

  it('marks the selected tab and reports a click on another', () => {
    expect(tabs().map(tab => tab.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    tabs()[1].click();
    expect(picked).toEqual(['b']);
  });

  it('moves with the arrow keys, Home and End, and takes the focus along', () => {
    for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowLeft', 'Home', 'End']) press(key);
    expect(picked).toEqual(['b', 'a', 'c', 'a', 'c']);
    expect(document.activeElement).toBe(tabs()[2]);
  });

  it('leaves other keys alone', () => {
    expect(press('x').defaultPrevented).toBe(false);
    expect(picked).toEqual([]);
  });
});
