import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { KpiStripComponent } from './kpi-strip.component';

describe('KpiStripComponent', () => {
  let fixture: ComponentFixture<KpiStripComponent>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [KpiStripComponent],
      providers: [provideTranslateService()],
    });
    fixture = TestBed.createComponent(KpiStripComponent);
  });

  it('shows each figure with its bar, note and tone', () => {
    fixture.componentRef.setInput('kpis', [
      { key: 'a', labelKey: 'a', format: 'count', value: 3, tone: 'warn' },
      { key: 'b', labelKey: 'b', format: 'percent', value: 40, progress: 40, subText: 'note' },
    ]);
    fixture.detectChanges();
    const [first, second] = fixture.nativeElement.querySelectorAll('.kpi');
    expect(first.dataset.tone).toBe('warn');
    expect(first.querySelector('mat-progress-bar')).toBeNull();
    expect(second.querySelector('mat-progress-bar')).not.toBeNull();
    expect(second.querySelector('.kpi-sub').textContent).toContain('note');
  });

  it('draws the speed only once there are two samples', () => {
    const line = (): Element | null => fixture.nativeElement.querySelector('.spark-line');
    fixture.componentRef.setInput('kpis', [
      { key: 's', labelKey: 's', format: 'rate', value: 1, sparkline: true },
    ]);
    fixture.componentRef.setInput('speedHistory', [1]);
    fixture.detectChanges();
    expect(line()).toBeNull();
    fixture.componentRef.setInput('speedHistory', [1, 2]);
    fixture.detectChanges();
    expect(line()).not.toBeNull();
  });
});
