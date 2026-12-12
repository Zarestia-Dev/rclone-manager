import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { HighlightComponent } from './highlight.component';

@Component({
  imports: [HighlightComponent],
  template: `<app-highlight [text]="text()" [query]="query()" />`,
})
class Host {
  readonly text = signal('--vfs-cache-mode');
  readonly query = signal('');
}

describe('HighlightComponent', () => {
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

  it('shows the text as it is without a query', () => {
    const { root } = create();
    expect(root.textContent).toBe('--vfs-cache-mode');
    expect(root.querySelector('mark')).toBeNull();
  });

  it('marks what the query matches and keeps the whole text', () => {
    const { host, root, update } = create();
    host.query.set('--vfs-cache=full');
    update();
    expect(Array.from(root.querySelectorAll('mark')).map(mark => mark.textContent)).toEqual([
      'vfs-cache',
    ]);
    expect(root.textContent).toBe('--vfs-cache-mode');
  });

  it('shows markup in the text as text', () => {
    const { host, root, update } = create();
    host.text.set('<b>bold</b>');
    host.query.set('bold');
    update();
    expect(root.querySelector('b')).toBeNull();
    expect(root.querySelector('mark')?.textContent).toBe('bold');
    expect(root.textContent).toBe('<b>bold</b>');
  });
});
