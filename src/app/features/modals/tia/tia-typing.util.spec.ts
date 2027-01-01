import { describe, expect, it } from 'vitest';
import { completed, vocabularyOf } from './tia-typing.util';

describe('completed', () => {
  const known = vocabularyOf(
    ['stop, unmount, files were copied, empty {} trash', '卸载, 取消挂载'],
    ['karanlık mod, koyu mod'],
    ['Bandwidth Limit', 'Dark theme']
  );
  const as = (text: string): string => completed(text, known);

  it('finishes a word that is half typed', () => {
    expect(as('unmou')).toBe('unmount');
    expect(as('Unm')).toBe('unmount');
    expect(as('bandw lim')).toBe('bandwidth limit');
  });

  it('finishes what something is called, but not a question', () => {
    expect(as('karanlık')).toBe('karanlik mod');
    expect(as('karnlık')).toBe('karanlik mod');
    expect(as('files')).toBe('files');
  });

  it('puts one wrong, missing, extra or swapped letter right', () => {
    for (const typed of ['unmuont', 'unmont', 'unmounnt', 'unnount']) {
      expect(as(typed), typed).toBe('unmount');
    }
    expect(as('bandwith limit')).toBe('bandwidth limit');
    expect(as('badnwi')).toBe('bandwidth');
  });

  it('leaves a word that is understood with its ending', () => {
    const turkish = vocabularyOf(['yedek, sakla', 'yedeklemem bitti mi'], [], []);
    expect(completed('yedekl', turkish)).toBe('yedekl');
    expect(completed('yedekliyorum', turkish)).toBe('yedekliyorum');
  });

  it('leaves what it knows, what is near nothing, and what is too short', () => {
    for (const text of ['stop', 'zebra', 'un', 'dark theme', '', '卸载']) {
      expect(as(text), text).toBe(text);
    }
  });
});
