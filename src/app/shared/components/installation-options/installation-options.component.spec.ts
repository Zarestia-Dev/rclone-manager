import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { axeViolations } from 'src/testing/axe';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { SystemInfoService } from 'src/app/services/infrastructure/system/system-info.service';
import { InstallationOptionsComponent } from './installation-options.component';

describe('InstallationOptionsComponent', () => {
  let fixture: ComponentFixture<InstallationOptionsComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [InstallationOptionsComponent, MatIconTestingModule],
      providers: [
        provideTranslateService(),
        { provide: FileSystemService, useValue: {} },
        { provide: SystemInfoService, useValue: {} },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(InstallationOptionsComponent);
    fixture.detectChanges();
  });

  const radios = (): HTMLButtonElement[] => [
    ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('[role="radio"]'),
  ];
  const checked = (): string[] => radios().map(radio => radio.getAttribute('aria-checked') ?? '');

  it('tells assistive tech which location is chosen', () => {
    expect(checked()).toEqual(['true', 'false', 'false']);

    radios()[2].click();
    fixture.detectChanges();
    expect(checked()).toEqual(['false', 'false', 'true']);
    expect(fixture.componentInstance.installLocation()).toBe('existing');
  });

  it('offers only the default and another file for a config', () => {
    fixture.componentRef.setInput('mode', 'config');
    fixture.detectChanges();
    expect(radios().length).toBe(2);
  });

  it('starts at the custom path in use and keeps it while another choice is looked at', () => {
    const data = vi.fn();
    fixture.componentInstance.dataChange.subscribe(data);
    fixture.componentRef.setInput('mode', 'config');
    fixture.componentRef.setInput('initialPath', '/etc/rclone.conf');
    fixture.detectChanges();
    expect(checked()).toEqual(['false', 'true']);

    radios()[0].click();
    expect(data).toHaveBeenLastCalledWith(expect.objectContaining({ installLocation: 'default' }));
    radios()[1].click();
    expect(data).toHaveBeenLastCalledWith(
      expect.objectContaining({ installLocation: 'custom', customPath: '/etc/rclone.conf' })
    );
  });

  it('has no axe violations', async () => {
    expect(await axeViolations(fixture.nativeElement)).toEqual([]);
  });
});
