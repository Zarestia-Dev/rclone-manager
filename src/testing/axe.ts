import axe from 'axe-core';

/**
 * Rules that need a whole rendered page or real layout. A single component in jsdom has
 * neither (no CSS boxes, no document around it), so they would only report noise here.
 */
const PAGE_LEVEL_RULES = [
  'color-contrast',
  'landmark-one-main',
  'page-has-heading-one',
  'region',
  'bypass',
  'document-title',
  'html-has-lang',
];

/**
 * The axe-core violations inside `element`, one readable line each, for `toEqual([])`.
 *
 * axe's defaults already cover WCAG 2.0, 2.1 and 2.2 A/AA and the best-practice rules. The one
 * WCAG 2.2 rule they leave out, `target-size`, measures rendered boxes, which jsdom doesn't have;
 * check it in a browser instead.
 */
export async function axeViolations(element: Element): Promise<string[]> {
  const result = await axe.run(element, {
    rules: Object.fromEntries(PAGE_LEVEL_RULES.map(id => [id, { enabled: false }])),
    resultTypes: ['violations'],
  });
  return result.violations.map(
    violation =>
      `${violation.id}: ${violation.help} (${violation.nodes.map(node => node.target.join(' ')).join(', ')})`
  );
}
