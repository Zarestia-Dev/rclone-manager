import { TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach } from 'vitest';
import { provideTranslateService } from '@ngx-translate/core';

import { ProvisionProgressComponent } from './provision-progress.component';
import { axeViolations } from 'src/testing/axe';

describe('ProvisionProgressComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProvisionProgressComponent],
      providers: [provideTranslateService()],
    }).compileComponents();
  });

  const render = (stage: 'downloading' | 'extracting'): HTMLElement => {
    const fixture = TestBed.createComponent(ProvisionProgressComponent);
    fixture.componentRef.setInput('progress', {
      component: 'rclone',
      stage,
      downloadedBytes: 10,
      totalBytes: 100,
    });
    fixture.detectChanges();
    return fixture.nativeElement;
  };

  it('names the progress bar after the current stage', () => {
    const bar = render('downloading').querySelector('[role="progressbar"]');
    expect(bar?.getAttribute('aria-label')).toBe('provision.stages.downloading');
  });

  it('reports stage changes as a status, not every byte count', () => {
    const el = render('extracting');
    const status = el.querySelector('[role="status"]');
    expect(status?.textContent).toContain('provision.stages.extracting');
    expect(el.querySelector('.progress-stats')?.closest('[role="status"]')).toBeNull();
  });

  it('has no axe violations', async () => {
    expect(await axeViolations(render('downloading'))).toEqual([]);
  });
});
