import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { TiaSaysComponent } from './tia-says.component';

@Component({ imports: [TiaSaysComponent], template: `<app-tia-says>Hello</app-tia-says>` })
class HostComponent {}

describe('TiaSaysComponent', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the words when Tia is hidden', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const isMascotShown = signal(true);
    TestBed.configureTestingModule({
      providers: [
        { provide: AppSettingsService, useValue: { isMascotShown } },
        provideTranslateService(),
      ],
    });
    const fixture = TestBed.createComponent(HostComponent);
    const page: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();
    expect(page.querySelector('app-mascot')).not.toBeNull();
    expect(page.querySelector('.tia-balloon')?.textContent).toBe('Hello');

    isMascotShown.set(false);
    fixture.detectChanges();
    expect(page.querySelector('app-mascot')).toBeNull();
    expect(page.querySelector('.tia-balloon')?.textContent).toBe('Hello');
  });
});
