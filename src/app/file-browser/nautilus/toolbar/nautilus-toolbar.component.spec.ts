import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Component, NO_ERRORS_SCHEMA, TemplateRef, signal, viewChild } from '@angular/core';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { IconService } from 'src/app/services/ui/icon.service';
import { NautilusService } from 'src/app/services/ui/nautilus.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { AppMenuComponent } from 'src/app/shared/components/app-menu/app-menu.component';
import { WindowControlsComponent } from 'src/app/shared/components/window-controls/window-controls.component';
import { NautilusToolbarComponent } from './nautilus-toolbar.component';

@Component({ template: '<ng-template #menu></ng-template>' })
class MenuHostComponent {
  readonly menu = viewChild.required<TemplateRef<unknown>>('menu');
}

describe('NautilusToolbarComponent', () => {
  let fixture: ComponentFixture<NautilusToolbarComponent>;

  beforeEach(async () => {
    // jsdom has neither; the path bar uses them to keep the last segment in view.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      }
    );
    Element.prototype.scrollTo = vi.fn();

    await TestBed.configureTestingModule({
      imports: [NautilusToolbarComponent, MatIconTestingModule],
      providers: [
        provideTranslateService(),
        { provide: IconService, useValue: { getIconName: (type: string): string => type } },
        {
          provide: NautilusService,
          useValue: { isStandaloneWindow: signal(false), isBrowserOverlayOpen: signal(true) },
        },
        { provide: UiStateService, useValue: { defaultView: signal('general') } },
        {
          provide: PathService,
          useValue: { pathStyleForRemote: (): string => 'posix', setRemoteNames: vi.fn() },
        },
      ],
    })
      // The app menu and window controls talk to the backend; the path bar doesn't need them.
      .overrideComponent(NautilusToolbarComponent, {
        remove: { imports: [AppMenuComponent, WindowControlsComponent] },
        add: { schemas: [NO_ERRORS_SCHEMA] },
      })
      .compileComponents();

    const host = TestBed.createComponent(MenuHostComponent);
    host.detectChanges();

    fixture = TestBed.createComponent(NautilusToolbarComponent);
    const inputs: Record<string, unknown> = {
      isMobile: false,
      canGoBack: false,
      canGoForward: false,
      isSearchMode: false,
      searchFilter: '',
      isEditingPath: false,
      starredMode: false,
      activeRemote: { name: 'gdrive', label: 'gdrive', type: 'drive', isLocal: false },
      pathSegments: [],
      isDragging: false,
      hoveredSegmentIndex: null,
      fullPathInput: '',
      layout: 'grid',
      viewMenu: host.componentInstance.menu(),
    };
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
  });

  afterEach(() => vi.unstubAllGlobals());

  const current = (): string[] =>
    [...(fixture.nativeElement as HTMLElement).querySelectorAll('.path-segment')]
      .filter(segment => segment.getAttribute('aria-current') === 'page')
      .map(segment => (segment.textContent ?? '').trim());

  it('marks the remote itself as the current location at its root', () => {
    expect(current()).toEqual(['gdrive']);
  });

  it('marks only the last path segment as the current location', () => {
    fixture.componentRef.setInput('pathSegments', [
      { name: 'Documents', path: 'Documents' },
      { name: 'Taxes', path: 'Documents/Taxes' },
    ]);
    fixture.detectChanges();

    expect(current()).toEqual(['Taxes']);
  });

  it('marks Starred as the current location in starred mode', () => {
    fixture.componentRef.setInput('starredMode', true);
    fixture.detectChanges();

    expect(current()).toEqual(['nautilus.titles.starred']);
  });
});
