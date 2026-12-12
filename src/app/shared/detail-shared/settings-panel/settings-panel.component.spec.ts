import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ComponentRef } from '@angular/core';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsPanelConfig } from '@app/types';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { SettingsPanelComponent } from './settings-panel.component';

describe('SettingsPanelComponent', () => {
  let fixture: ComponentFixture<SettingsPanelComponent>;
  let componentRef: ComponentRef<SettingsPanelComponent>;

  const config = (extra: Partial<SettingsPanelConfig> = {}): SettingsPanelConfig => ({
    section: { key: 'remote-config', title: 'Remote', icon: 'wrench' },
    settings: { type: 's3' },
    buttonLabel: 'edit',
    ...extra,
  });
  const editButtons = (): HTMLElement[] =>
    Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(
        'button[title="edit"], button.full-action-button'
      )
    );

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [SettingsPanelComponent],
      providers: [
        provideTranslateService(),
        {
          provide: AppSettingsService,
          useValue: {
            selectSetting: vi.fn().mockReturnValue(of({ value: false })),
            isTrayAvailable: vi.fn().mockReturnValue(true),
          },
        },
      ],
    });
    fixture = TestBed.createComponent(SettingsPanelComponent);
    componentRef = fixture.componentRef;
  });

  it('offers to edit the settings', () => {
    componentRef.setInput('config', config());
    fixture.detectChanges();
    expect(editButtons().length).toBeGreaterThan(0);
    expect(fixture.nativeElement.querySelector('.read-only-note')).toBeNull();
  });

  it('shows why settings cannot be edited, and no way to edit them', () => {
    componentRef.setInput(
      'config',
      config({ readOnlyNote: 'detailShared.settings.environmentRemote' })
    );
    fixture.detectChanges();
    expect(editButtons()).toEqual([]);
    expect(fixture.nativeElement.querySelector('.read-only-note')?.textContent).toContain(
      'detailShared.settings.environmentRemote'
    );
  });
});
