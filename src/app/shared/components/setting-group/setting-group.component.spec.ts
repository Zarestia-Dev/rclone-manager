import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { SettingGroupComponent } from './setting-group.component';

@Component({
  imports: [SettingGroupComponent],
  template: `<app-setting-group [title]="title()">
    <div class="row">one</div>
    <div class="row">two</div>
  </app-setting-group>`,
})
class Host {
  readonly title = signal('');
}

describe('SettingGroupComponent', () => {
  const create = (): { host: Host; root: HTMLElement; update: () => void } => {
    TestBed.configureTestingModule({ imports: [Host] });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    return {
      host: fixture.componentInstance,
      root: fixture.nativeElement,
      update: () => fixture.detectChanges(),
    };
  };

  it('holds its rows in one list', () => {
    const { root } = create();
    expect(Array.from(root.querySelectorAll('.list > .row')).map(row => row.textContent)).toEqual([
      'one',
      'two',
    ]);
  });

  it('has no heading unless it is given one', () => {
    const { root } = create();
    expect(root.querySelector('h3')).toBeNull();
    expect(root.querySelector('app-setting-group')?.getAttribute('aria-label')).toBeNull();
  });

  it('names the group by its title for assistive technology', () => {
    const { host, root, update } = create();
    host.title.set('Cache');
    update();
    const group = root.querySelector('app-setting-group');
    expect(group?.getAttribute('role')).toBe('group');
    expect(group?.getAttribute('aria-label')).toBe('Cache');
    expect(root.querySelector('h3')?.textContent).toBe('Cache');
  });
});
