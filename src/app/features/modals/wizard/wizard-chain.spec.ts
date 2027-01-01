import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { NewJob } from 'src/app/shared/utils/wizard.util';
import { TiaPlanService } from '../tia/tia-plan.service';
import { WizardChain } from './wizard-chain';

describe('WizardChain', () => {
  let chain: WizardChain;
  const setup = (key: string, kind: string, operationType: string): object => ({
    key,
    kind,
    operationType,
  });
  const keys = (): string[] => chain.jobs().map(({ key }) => key);

  beforeEach(() => {
    const setups = signal([setup('a', 'quick_run', 'sync'), setup('b', 'profile', 'copy')]);
    TestBed.configureTestingModule({
      providers: [WizardChain, { provide: TiaPlanService, useValue: { setups } }],
    });
    chain = TestBed.inject(WizardChain);
  });

  it('keeps the order jobs were picked in, until one is moved up', () => {
    chain.add('b');
    chain.add('a');
    expect(keys()).toEqual(['b', 'a']);
    expect(chain.rest()).toEqual([]);
    chain.moveUp(1);
    expect(keys()).toEqual(['a', 'b']);
  });

  it('offers a job again once it is removed, and forgets one that was only described here', () => {
    chain.add('a');
    chain.addNew(setup('new', 'new', 'sync') as NewJob);
    expect(keys()).toEqual(['a', 'new']);
    chain.remove('a');
    chain.remove('new');
    expect(keys()).toEqual([]);
    expect(chain.rest().map(({ key }) => key)).toEqual(['a', 'b']);
  });

  it('tells when a profile is copied into the workflow', () => {
    chain.add('a');
    expect(chain.copiesProfile()).toBe(false);
    chain.add('b');
    expect(chain.copiesProfile()).toBe(true);
  });
});
