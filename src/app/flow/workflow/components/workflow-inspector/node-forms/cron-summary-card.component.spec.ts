import { describe, it, expect, beforeEach } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { CronSummaryCardComponent } from './cron-summary-card.component';

describe('CronSummaryCardComponent', () => {
  let fixture: ComponentFixture<CronSummaryCardComponent>;
  let component: CronSummaryCardComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CronSummaryCardComponent],
      providers: [provideTranslateService()],
    }).compileComponents();

    fixture = TestBed.createComponent(CronSummaryCardComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('renders default cron expression and props', () => {
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.operation-summary-card')).toBeTruthy();
    expect(el.textContent).toContain('0 2 * * *');
  });

  it('puts the expression in words', () => {
    fixture.componentRef.setInput('cronExpression', '*/5 * * * *');
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent;
    expect(text).toContain('*/5 * * * *');
    expect(text).toContain('Every 5 minutes');
  });

  it('says that an expression is invalid', () => {
    fixture.componentRef.setInput('cronExpression', 'invalid-cron');
    fixture.detectChanges();
    const warning = (fixture.nativeElement as HTMLElement).querySelector('.text-warn');
    expect(warning?.textContent).toContain('flow.workflow.inspector.invalidCron');
  });

  it('falls back to the daily schedule for a node without an expression', () => {
    fixture.componentRef.setInput('cronExpression', undefined);
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent;
    expect(text).toContain('0 2 * * *');
    expect(text).toContain('flow.workflow.inspector.cronDaily');
  });

  it('emits openDetailed on button click', () => {
    let clicked = false;
    component.openDetailed.subscribe(() => {
      clicked = true;
    });

    const btn = fixture.nativeElement.querySelector('.btn-edit-config') as HTMLButtonElement;
    expect(btn).toBeTruthy();
    btn.click();
    expect(clicked).toBe(true);
  });
});
