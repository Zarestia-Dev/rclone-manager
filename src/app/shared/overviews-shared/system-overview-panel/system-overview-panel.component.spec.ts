import { describe, it, expect, beforeEach } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { axeViolations } from 'src/testing/axe';
import { RcloneStatusService } from 'src/app/services/infrastructure/maintenance/rclone-status.service';
import { SystemOverviewPanelComponent } from './system-overview-panel.component';

describe('SystemOverviewPanelComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SystemOverviewPanelComponent],
      providers: [
        provideTranslateService(),
        {
          provide: RcloneStatusService,
          useValue: {
            rcloneStatus: signal('active'),
            rcloneInfo: signal({
              version: 'v1.76.0',
              os: 'linux',
              arch: 'amd64',
              goVersion: 'go1.25',
            }),
            rclonePID: signal(4242),
            isLoading: signal(false),
            memoryUsage: signal(null),
            uptime: signal(0),
          },
        },
      ],
    }).compileComponents();
  });

  function render(): HTMLElement {
    const fixture = TestBed.createComponent(SystemOverviewPanelComponent);
    fixture.componentRef.setInput('expanded', true);
    fixture.componentRef.setInput('totalCount', 3);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  // A static list of facts: a table, not an interactive grid without keyboard support.
  it('exposes the facts as a named table with a row header per row', () => {
    const table = render().querySelector('.info-grid') as HTMLElement;
    expect(table.getAttribute('role')).toBe('table');
    expect(table.getAttribute('aria-label')).toBeTruthy();
    const rows = Array.from(table.querySelectorAll('[role="row"]'));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(Array.from(row.children).map(cell => cell.getAttribute('role'))).toEqual([
        'rowheader',
        'cell',
      ]);
    }
    expect(table.querySelector('[role="gridcell"]')).toBeNull();
  });

  it('has no axe violations', async () => {
    expect(await axeViolations(render())).toEqual([]);
  });
});
