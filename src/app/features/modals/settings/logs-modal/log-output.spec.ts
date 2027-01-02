import { describe, expect, it } from 'vitest';
import { extractCommandOutput } from './log-output';

describe('extractCommandOutput', () => {
  it('returns what the command printed as it is, before any error', () => {
    const text = '\u001b[31m<error> & failure\u001b[0m\n\tmore details\n';
    const status = { success: false, error: 'exit status 1' };
    expect(extractCommandOutput({ status: { ...status, output: { result: text } } })).toBe(text);
    expect(extractCommandOutput({ status: { ...status, output: { output: text } } })).toBe(text);
  });

  it('falls back to the error of the job or of the entry', () => {
    expect(extractCommandOutput({ status: { error: 'connection failed' } })).toBe(
      'connection failed'
    );
    expect(extractCommandOutput({ error: 'bad token' })).toBe('bad token');
  });

  it('finds nothing in a job without text', () => {
    for (const context of [
      null,
      undefined,
      {},
      { status: { error: '', output: {} } },
      { status: { output: null } },
      { status: { output: { results: [{}] } } },
      { error: { message: 'an object' } },
    ]) {
      expect(extractCommandOutput(context)).toBeNull();
    }
  });
});
