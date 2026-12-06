import { describe, expect, it } from 'vitest';
import { ALL_PRIMARY_ACTIONS } from './operations';
import { operationsOfTab, tabOfOperation } from './ui';

describe('tabOfOperation', () => {
  it('gives a mount and a serve their own tab and everything else the operations tab', () => {
    expect(tabOfOperation('mount')).toBe('mount');
    expect(tabOfOperation('serve')).toBe('serve');
    expect(tabOfOperation('sync')).toBe('operations');
    expect(tabOfOperation('check')).toBe('operations');
  });

  it('puts every operation on a tab that is about it', () => {
    for (const operation of ALL_PRIMARY_ACTIONS) {
      expect(operationsOfTab(tabOfOperation(operation))).toContain(operation);
    }
  });
});
