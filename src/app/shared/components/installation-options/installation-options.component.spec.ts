import { describe, it, expect, beforeEach } from 'vitest';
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

  const tabs = (): HTMLButtonElement[] => [
    ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.option-tab'),
  ];
  const pressed = (): string[] => tabs().map(tab => tab.getAttribute('aria-pressed') ?? '');

  it('tells assistive tech which location is chosen', () => {
    expect(pressed()).toEqual(['true', 'false', 'false']);

    tabs()[2].click();
    fixture.detectChanges();
    expect(pressed()).toEqual(['false', 'false', 'true']);
    expect(fixture.componentInstance.installLocation()).toBe('existing');
  });

  it('has no axe violations', async () => {
    expect(await axeViolations(fixture.nativeElement)).toEqual([]);
  });
});
