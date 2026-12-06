import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconRegistry } from '@angular/material/icon';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PreferencesModalComponent } from './preferences-modal.component';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { LocalStorageService } from 'src/app/services/ui/state/local-storage.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';

describe('PreferencesModalComponent', () => {
  let fixture: ComponentFixture<PreferencesModalComponent>;
  let component: PreferencesModalComponent;
  const openTransferOptions = vi.fn();
  const getSettingValue = vi.fn();
  const saveSetting = vi.fn();
  const showError = vi.fn();
  const dialogData: { category?: string; title?: string } = {};
  /** The file browser's preferences, as its menu opens them. */
  const openFileBrowserPreferences = (): void => {
    dialogData.category = 'nautilus';
    dialogData.title = 'modals.preferences.fileBrowserTitle';
    component = TestBed.createComponent(PreferencesModalComponent).componentInstance;
  };

  beforeEach(() => {
    delete dialogData.category;
    delete dialogData.title;
    TestBed.configureTestingModule({
      imports: [PreferencesModalComponent],
      providers: [
        provideTranslateService({ lang: 'tr' }),
        { provide: MatDialogRef, useValue: {} },
        { provide: MAT_DIALOG_DATA, useValue: dialogData },
        { provide: FileSystemService, useValue: {} },
        { provide: LocalStorageService, useValue: {} },
        {
          provide: MatIconRegistry,
          useValue: {
            getNamedSvgIcon: (): Observable<SVGElement> =>
              of(document.createElementNS('http://www.w3.org/2000/svg', 'svg')),
          },
        },
        { provide: ModalService, useValue: { openTransferOptions } },
        { provide: NotificationService, useValue: { showError } },
        {
          provide: BackendTranslationService,
          useValue: { translateBackendMessage: (error: unknown): string => `translated: ${error}` },
        },
        {
          provide: AppSettingsService,
          useValue: {
            options$: of({
              'general.background_enabled': {
                value_type: 'bool',
                default: false,
                value: false,
                metadata: {
                  label: 'settings.backgroundLabel',
                  description: 'settings.backgroundHelp',
                },
              },
              'general.background_hint': {
                value_type: 'bool',
                default: false,
                value: true,
                metadata: {
                  label: 'settings.hintLabel',
                  depends_on: 'general.background_enabled',
                },
              },
              'general.orphan_hint': {
                value_type: 'bool',
                default: false,
                value: true,
                metadata: { label: 'settings.hintLabel', depends_on: 'general.missing' },
              },
              'general.default_view': {
                value_type: 'select',
                default: 'main',
                value: 'main',
                metadata: { label: 'settings.viewLabel' },
                options: [{ value: 'main', label: 'settings.mainView' }],
              },
              'general.poll_interval': {
                value_type: 'int',
                default: 5,
                value: 5,
                metadata: { label: 'settings.intervalLabel' },
              },
              'general.profile_name': {
                value_type: 'string',
                default: '',
                value: 'Kim',
                metadata: { label: 'settings.profileLabel' },
              },
              'general.binary_path': {
                value_type: 'file',
                default: '',
                value: '/tmp/rclone',
                metadata: { label: 'settings.pathLabel' },
              },
              'general.flags': {
                value_type: 'string[]',
                default: [],
                value: [],
                metadata: { label: 'settings.flagsLabel' },
              },
              'unknown.hidden': { default: false, metadata: { label: 'settings.backgroundLabel' } },
              'nautilus.starred': {
                default: [],
                value: [],
                metadata: { hidden: true },
              },
              'nautilus.ask_transfer_options': {
                default: false,
                value: true,
                metadata: { label: 'settings.askLabel' },
              },
            }),
            getSettingValue,
            saveSetting,
          },
        },
      ],
    });
    TestBed.inject(TranslateService).setTranslation('tr', {
      settings: {
        backgroundLabel: 'Arka planda çalış',
        backgroundHelp: 'Pencere kapalıyken devam et.',
        viewLabel: 'Başlangıç görünümü',
        mainView: 'Ana menü',
        intervalLabel: 'Yenileme aralığı',
        profileLabel: 'Profil adı',
        pathLabel: 'Rclone yolu',
        flagsLabel: 'Ek bayraklar',
        hintLabel: 'İpucu',
      },
      modals: {
        preferences: {
          resetToDefault: 'Varsayılana sıfırla',
          aria: {
            filePathFor: '{{name}} için dosya yolu',
            browseFor: '{{name}} için gözat',
            addNewItem: 'Yeni {{name}} öğesi ekle',
          },
        },
      },
    });
    fixture = TestBed.createComponent(PreferencesModalComponent);
    component = fixture.componentInstance;
  });

  it.each([
    ['Arka planda çalış', 'button[role="switch"]', 'Arka planda çalış'],
    ['Başlangıç görünümü', '[role="combobox"]', 'Başlangıç görünümü'],
    ['Yenileme aralığı', 'app-number-input input', 'Yenileme aralığı'],
    ['Profil adı', 'input', 'Profil adı'],
    ['Rclone yolu', 'input', 'Rclone yolu için dosya yolu'],
    ['Rclone yolu', 'button[matSuffix]', 'Rclone yolu için gözat'],
    ['Rclone yolu', '.reset-btn', 'Varsayılana sıfırla: Rclone yolu'],
    ['Ek bayraklar', 'button', 'Yeni Ek bayraklar öğesi ekle'],
  ])('uses the translated title of %s to name its %s', (title, selector, name) => {
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const row = Array.from(root.querySelectorAll('.setting-item')).find(
      item => item.querySelector('.setting-title span')?.textContent?.trim() === title
    );

    expect(row?.querySelector(selector)?.getAttribute('aria-label')).toBe(name);
  });

  it('shows why a setting could not be saved and puts the control back', async () => {
    saveSetting.mockRejectedValueOnce('The entry could not be written');
    const control = component.getFormControl('general', 'background_enabled');
    control?.setValue(true);
    component.updateSetting('general', 'background_enabled', true);
    await vi.waitFor(() =>
      expect(showError).toHaveBeenCalledWith('translated: The entry could not be written')
    );
    expect(saveSetting).toHaveBeenCalledWith('general', 'background_enabled', true);
    expect(control?.value).toBe(false);
  });

  it('disables a setting while the one it depends on is off, and keeps it on its tab', () => {
    const hint = component.getFormControl('general', 'background_hint');
    const parent = component.getFormControl('general', 'background_enabled');
    expect(hint.disabled).toBe(true);
    expect(component.selectedTabKeys()).toContain('background_hint');

    parent.setValue(true);
    expect(hint.enabled).toBe(true);
    parent.setValue(false);
    expect(hint.disabled).toBe(true);
    // The value is kept for when the parent comes back on.
    expect(hint.value).toBe(true);
  });

  it('leaves a setting enabled when the one it depends on is not in the form', () => {
    expect(component.getFormControl('general', 'orphan_hint').enabled).toBe(true);
  });

  it.each([
    '  arka  planda ',
    'kapalıyken devam',
    'background enabled',
    'general.background_enabled',
  ])('finds translated settings and technical keys using %s', query => {
    component.onSearchTextChange(query);
    expect(component.searchResults()).toEqual([{ category: 'general', key: 'background_enabled' }]);
  });

  it('moves between the tabs with the arrow keys, Home and End', () => {
    // Only the selected tab is in the Tab order, so the keys are the only way to the others.
    const list = document.createElement('div');
    const buttons = component.tabs.map(() => {
      const button = document.createElement('button');
      button.setAttribute('role', 'tab');
      button.addEventListener('keydown', event =>
        (component as unknown as { onTabKey(e: KeyboardEvent): void }).onTabKey(event)
      );
      list.appendChild(button);
      return button;
    });
    document.body.appendChild(list);
    const press = (key: string): void => {
      (document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      );
    };

    buttons[0].focus();
    press('ArrowRight');
    expect(component.selectedTabIndex()).toBe(1);
    expect(document.activeElement).toBe(buttons[1]);
    press('End');
    expect(component.selectedTabIndex()).toBe(buttons.length - 1);
    press('ArrowRight');
    expect(component.selectedTabIndex()).toBe(0);
    press('ArrowLeft');
    expect(component.selectedTabIndex()).toBe(buttons.length - 1);
    press('Home');
    expect(component.selectedTabIndex()).toBe(0);
    expect(document.activeElement).toBe(buttons[0]);
    list.remove();
  });

  it("keeps the file browser's preferences out of the app's and opens them alone", () => {
    expect(component.tabs.map(tab => tab.key)).toEqual(['general', 'core', 'developer']);
    expect(component.title).toBe('modals.preferences.title');
    component.onSearchTextChange('ask_transfer');
    expect(component.searchResults()).toEqual([]);

    openFileBrowserPreferences();
    expect(component.tabs.map(tab => tab.key)).toEqual(['nautilus']);
    expect(component.title).toBe('modals.preferences.fileBrowserTitle');
    component.onSearchTextChange('ask_transfer');
    expect(component.searchResults()).toEqual([
      { category: 'nautilus', key: 'ask_transfer_options' },
    ]);
  });

  it('leaves the data a feature keeps off its tab and out of the search', () => {
    openFileBrowserPreferences();
    expect(component.selectedTabKeys()).toEqual(['ask_transfer_options']);
    component.onSearchTextChange('starred');
    expect(component.searchResults()).toEqual([]);
  });

  it('edits the options every file browser transfer starts from', async () => {
    const defaults = { copy: { check_first: true } };
    getSettingValue.mockResolvedValueOnce(defaults);
    openFileBrowserPreferences();
    await component.openDefaultTransferOptions();
    expect(getSettingValue).toHaveBeenCalledExactlyOnceWith('nautilus.transfer_options');
    expect(openTransferOptions).toHaveBeenCalledExactlyOnceWith({
      mode: 'default',
      values: defaults,
    });
  });

  it('treats whitespace as an empty search and requires all words', () => {
    component.onSearchTextChange(' \t ');
    expect(component.hasSearchResults()).toBe(false);
    expect(component.searchResults()).toEqual([]);
    component.onSearchTextChange('arka unrelated');
    expect(component.searchResults()).toEqual([]);
  });
});
