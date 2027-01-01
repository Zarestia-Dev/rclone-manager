import { describe, expect, it } from 'vitest';
import { fold } from 'src/app/services/remote/utils/remote-config.utils';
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

  it('leaves an everyday word that only looks like one it knows', () => {
    const words = vocabularyOf(['last backup, same options', 'sildim, yedekle'], [], []);
    for (const text of ['my files are lost', 'some files', 'şimdi yedekle', 'hemen şimdi']) {
      expect(completed(text, words), text).toBe(fold(text));
    }
  });

  it('prefers a letter that is missing or out of place to one that is wrong', () => {
    const words = vocabularyOf(['save, share'], [], []);
    expect(completed('sare link', words)).toBe('share link');
  });

  it('takes a word that is followed by another for a finished one', () => {
    const words = vocabularyOf(['start, status'], [], []);
    expect(completed('stat', words)).toBe('status');
    expect(completed('stat my backup', words)).toBe('start my backup');
  });

  it('leaves what it knows, what is near nothing, and what is too short', () => {
    for (const text of ['stop', 'zebra', 'un', 'dark theme', '', '卸载']) {
      expect(as(text), text).toBe(text);
    }
  });
});
