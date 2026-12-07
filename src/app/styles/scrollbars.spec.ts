import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * jsdom applies no media queries, so this reads the global theme instead. Interface scale zooms
 * the webview: at 125% the default 800 px window is 640 CSS px wide. A width query that hides
 * scrollbars app-wide would take them from mouse users who scaled the interface up.
 */
describe('global scrollbars', () => {
  const theme = readFileSync('src/custom-theme.scss', 'utf-8');
  const hidingQueries = [
    ...theme.matchAll(/@media([^{]+)\{\s*\*\s*\{[^}]*scrollbar-width:\s*none/g),
  ].map(match => match[1].trim());

  it('are hidden app-wide only on touch screens', () => {
    expect(hidingQueries).toEqual(['(pointer: coarse)']);
  });

  it('are never hidden app-wide by window width', () => {
    for (const query of hidingQueries) expect(query).not.toMatch(/width/);
  });
});
