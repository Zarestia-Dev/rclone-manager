import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WizardService } from 'src/app/services/flow/wizard.service';
import { MANUAL_SCHEDULE, resolvePlan, WizardGoalId } from 'src/app/shared/utils/wizard.util';
import { TiaAdviceService } from './tia-advice.service';
import { ReadySetup, TiaPlanService } from './tia-plan.service';

describe('TiaAdviceService', () => {
  const ready = signal<ReadySetup | null>(null);
  const wizard = { folderSize: vi.fn(), cloudUsage: vi.fn(), localFree: vi.fn() };
  let service: TiaAdviceService;

  const show = (goal: WizardGoalId): void => {
    const plan = resolvePlan(goal, { deleted: 'keep' });
    if (!plan) throw new Error('no plan');
    const targets = { remoteName: 'gdrive', remotePath: 'Docs', localPath: '/docs' };
    ready.set({ plan, targets, schedule: MANUAL_SCHEDULE });
    TestBed.tick();
  };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    ready.set(null);
    TestBed.configureTestingModule({
      providers: [
        TiaAdviceService,
        { provide: TiaPlanService, useValue: { ready } },
        { provide: WizardService, useValue: wizard },
      ],
    });
    service = TestBed.inject(TiaAdviceService);
  });
  afterEach(() => vi.useRealTimers());

  it('measures both sides once the typing is over, and only once', async () => {
    wizard.folderSize.mockResolvedValue(20);
    wizard.cloudUsage.mockResolvedValue({ free: 10 });
    show('backup');
    expect(wizard.folderSize).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(800);
    expect(service.advice()).toMatchObject({ key: 'cloudTooFull', bytes: { size: 20, free: 10 } });
    show('backup');
    await vi.advanceTimersByTimeAsync(800);
    expect(wizard.folderSize).toHaveBeenCalledOnce();
  });

  it('counts a folder once for the card and the full setup, and again what could not be read', async () => {
    wizard.folderSize.mockResolvedValueOnce(undefined).mockResolvedValue(7);
    expect(await service.folderSize('/docs')).toBeUndefined();
    expect(await Promise.all([service.folderSize('/docs'), service.folderSize('/docs')])).toEqual([
      7, 7,
    ]);
    expect(wizard.folderSize).toHaveBeenCalledTimes(2);
  });

  it('asks whether a download fits on this device', async () => {
    wizard.folderSize.mockResolvedValue(5);
    wizard.localFree.mockResolvedValue(100);
    show('download');
    await vi.advanceTimersByTimeAsync(800);
    expect(wizard.folderSize).toHaveBeenCalledWith('gdrive:Docs');
    expect(service.advice()?.key).toBe('fitsOnDisk');
  });
});
