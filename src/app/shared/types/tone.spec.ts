import { describe, it, expect } from 'vitest';
import { OPERATION_REGISTRY, OPERATION_TONE } from './operation-registry';
import { ALL_PANELS, ALL_QUICK_RUN_PANELS, PANEL_TONE } from './ui';
import { PILL_TONES, PILL_TONE_VAR } from './pill';

describe('pill tones', () => {
  it.each(PILL_TONES)('knows the colour token of %s', tone => {
    expect(PILL_TONE_VAR[tone]).toMatch(/^var\(--[a-z-]+\)$/);
  });

  it('gives every operation a tone', () => {
    for (const op of OPERATION_REGISTRY) expect(PILL_TONES).toContain(op.tone);
  });
});

describe('overview panel tones', () => {
  it('gives every panel of every overview a tone', () => {
    for (const panel of [...ALL_PANELS, ...ALL_QUICK_RUN_PANELS]) {
      expect(PILL_TONES).toContain(PANEL_TONE[panel.id]);
    }
  });

  it('reads the tone of mounts and serves from their operations', () => {
    expect(PANEL_TONE.mounts).toBe(OPERATION_TONE['mount']);
    expect(PANEL_TONE.serves).toBe(OPERATION_TONE['serve']);
    expect(PANEL_TONE.serves).toBe('accent');
  });

  it('keeps automations out of the accent colour that mounts and serves use', () => {
    expect(PANEL_TONE.automations).not.toBe('accent');
  });
});
