import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TiaGuideService } from './tia-guide.service';

describe('TiaGuideService', () => {
  let service: TiaGuideService;
  const texts = (): string[] => service.steps().map(({ text }) => text);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        { provide: TranslateService, useValue: { instant: (key: string): string => key } },
      ],
    });
    service = TestBed.inject(TiaGuideService);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('points at one thing until it is closed', () => {
    expect(service.steps()).toEqual([]);
    const step = { target: '#field', text: 'Change this.' };
    service.show(step);
    expect(service.steps()).toEqual([step]);
    service.close();
    expect(service.steps()).toEqual([]);
  });

  it.each(['main_menu', 'nautilus', 'flow'] as const)('has words for each stop in %s', place => {
    service.tour(place);
    expect(texts().length).toBeGreaterThan(2);
    expect(new Set(texts()).size).toBe(texts().length);
  });

  it('says nothing about a right click on a phone', () => {
    service.tour('nautilus');
    expect(texts()).toContain('modals.tia.guide.files.items');
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    vi.stubGlobal('__TAURI_OS_PLUGIN_INTERNALS__', { platform: 'android' });
    service.tour('nautilus');
    expect(texts()).not.toContain('modals.tia.guide.files.items');
  });
});
