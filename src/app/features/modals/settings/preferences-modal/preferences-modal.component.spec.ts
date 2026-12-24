import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatIconRegistry } from '@angular/material/icon';
import { provideTranslateService, TranslateService, TranslationObject } from '@ngx-translate/core';
import { FormArray } from '@angular/forms';
import { Observable, of, Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PreferencesModalComponent } from './preferences-modal.component';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { LocalStorageService } from 'src/app/services/ui/state/local-storage.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { TiaTip, TiaTipsService } from 'src/app/services/ui/tia-tips.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';

describe('PreferencesModalComponent', () => {
  let fixture: ComponentFixture<PreferencesModalComponent>;
  let component: PreferencesModalComponent;
  const openTransferOptions = vi.fn();
  const getSettingValue = vi.fn();
  const saveSetting = vi.fn();
  const showError = vi.fn();
  const resetSetting = vi.fn();
  const isDialogStandalone = vi.fn();
  const closeDialog = vi.fn();
  const tips = { offerInSettings: vi.fn(), markSeen: vi.fn(), follow: vi.fn() };
  let closed: Subject<void>;
  const dialogData: { category?: string; title?: string; search?: string } = {};
  /** The file browser's preferences, as its menu opens them. */
  const openFileBrowserPreferences = (): void => {
    dialogData.category = 'nautilus';
    dialogData.title = 'modals.preferences.fileBrowserTitle';
    component = TestBed.createComponent(PreferencesModalComponent).componentInstance;
  };

  beforeEach(() => {
    saveSetting.mockReset().mockResolvedValue(undefined);
    isDialogStandalone.mockReset().mockReturnValue(false);
    closeDialog.mockReset();
    tips.offerInSettings.mockReset().mockReturnValue(null);
    tips.markSeen.mockReset();
    tips.follow.mockReset();
    closed = new Subject();
    delete dialogData.category;
    delete dialogData.title;
    delete dialogData.search;
    TestBed.configureTestingModule({
      imports: [PreferencesModalComponent],
      providers: [
        provideTranslateService({ lang: 'tr' }),
        {
          provide: MatDialogRef,
          useValue: { close: closeDialog, afterClosed: (): Subject<void> => closed },
        },
        { provide: TiaTipsService, useValue: tips },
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
        { provide: ModalService, useValue: { openTransferOptions, isDialogStandalone } },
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
              'general.locked_flag': {
                value_type: 'bool',
                default: false,
                value: true,
                metadata: {
                  label: 'settings.lockedLabel',
                  env_override: true,
                  env_var: 'RCLONE_MANAGER_GENERAL_LOCKED_FLAG',
                },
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
                metadata: {
                  label: 'settings.intervalLabel',
                  env_var: 'RCLONE_MANAGER_GENERAL_POLL_INTERVAL',
                },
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
                reserved: ['--rc'],
                metadata: { label: 'settings.flagsLabel' },
              },
              'core.engine_flag': {
                value_type: 'string',
                default: '',
                value: 'a',
                metadata: { label: 'settings.engineLabel', engine_restart: true },
              },
              'general.show_mascot': {
                value_type: 'bool',
                default: true,
                value: true,
                metadata: { label: 'settings.mascotLabel' },
              },
              'wizard.after_remote': {
                value_type: 'bool',
                default: true,
                value: true,
                metadata: { label: 'settings.wizardLabel' },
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
            isMascotShown: (): boolean => false,
            saveSetting,
            resetSetting,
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
        engineLabel: 'Motor bayrağı',
        lockedLabel: 'Kilitli ayar',
      },
      shared: {
        settingControl: {
          resetToDefault: 'Varsayılana sıfırla',
          details: 'Ayrıntılar',
          aria: { addItem: 'Yeni {{name}} öğesi ekle' },
        },
      },
      modals: {
        preferences: {
          aria: {
            filePathFor: '{{name}} için dosya yolu',
            browseFor: '{{name}} için gözat',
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
    ['Rclone yolu', '.reset', 'Varsayılana sıfırla: Rclone yolu'],
    ['Ek bayraklar', 'button', 'Yeni Ek bayraklar öğesi ekle'],
  ])('uses the translated title of %s to name its %s', (title, selector, name) => {
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const row = Array.from(root.querySelectorAll('app-setting-row')).find(
      item => item.querySelector('.title')?.textContent?.trim() === title
    );

    expect(row?.querySelector(selector)?.getAttribute('aria-label')).toBe(name);
  });

  it('opens on the search it was given', () => {
    expect(component.searchVisible()).toBe(false);
    dialogData.search = 'tray';
    component = TestBed.createComponent(PreferencesModalComponent).componentInstance;
    expect(component.searchVisible()).toBe(true);
    expect(component.searchQuery()).toBe('tray');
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
    expect(component.selectedTabViewModels().map(vm => vm.key)).toContain('background_hint');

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

  it('keeps what is about Tia and the wizard in a card of its own, which a search for it finds', async () => {
    const keysOf = (items: { category: string; key: string }[]): string[] =>
      items.map(({ category, key }) => `${category}.${key}`);
    const [settings, tia] = component.selectedTabGroups();
    expect(keysOf(tia.items)).toEqual(['general.show_mascot', 'wizard.after_remote']);
    expect(keysOf(settings.items)).not.toContain('general.show_mascot');

    component.onSearchTextChange('modals.preferences.tiaGroup');
    expect(keysOf(component.searchResults())).toEqual([
      'general.show_mascot',
      'wizard.after_remote',
    ]);
    expect(component.searchResultGroups()).toHaveLength(1);

    component.updateSetting('wizard', 'after_remote', false);
    expect(saveSetting).toHaveBeenCalledWith('wizard', 'after_remote', false);

    component.selectTab(1);
    expect(component.selectedTabGroups()).toHaveLength(1);
  });

  it('leaves the data a feature keeps off its tab and out of the search', () => {
    openFileBrowserPreferences();
    expect(component.selectedTabViewModels().map(vm => vm.key)).toEqual(['ask_transfer_options']);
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

  it('offers search suggestions in the language of the app, also after it changes', () => {
    const translate = TestBed.inject(TranslateService);
    const words = (startup: string): TranslationObject => ({
      modals: {
        preferences: { searchSuggestions: { startup, tray: 't', bandwidth: 'b', log: 'l' } },
      },
    });
    translate.setTranslation('tr', words('başlangıç'), true);
    translate.setTranslation('en', words('startup'));
    const { searchSuggestions } =
      TestBed.createComponent(PreferencesModalComponent).componentInstance;
    expect(searchSuggestions()).toEqual(['başlangıç', 't', 'b', 'l']);
    translate.use('en');
    expect(searchSuggestions()).toEqual(['startup', 't', 'b', 'l']);
  });

  it('treats whitespace as an empty search and requires all words', () => {
    component.onSearchTextChange(' \t ');
    expect(component.hasSearchResults()).toBe(false);
    expect(component.searchResults()).toEqual([]);
    component.onSearchTextChange('arka unrelated');
    expect(component.searchResults()).toEqual([]);
  });

  it('switches an on/off setting when its text is clicked, and saves it', () => {
    component.toggleSetting('general', 'background_enabled');
    expect(component.getFormControl('general', 'background_enabled').value).toBe(true);
    expect(saveSetting).toHaveBeenCalledWith('general', 'background_enabled', true);
  });

  it('does not switch a setting that is disabled', () => {
    component.toggleSetting('general', 'background_hint');
    expect(component.getFormControl('general', 'background_hint').value).toBe(true);
    expect(saveSetting).not.toHaveBeenCalled();
  });

  describe('settings that need the engine to restart', () => {
    it('wait with their names until the user decides', () => {
      expect(component.hasPendingRestartChanges()).toBe(false);
      component.updateSetting('core', 'engine_flag', 'b');
      expect(component.hasPendingRestartChanges()).toBe(true);
      expect(component.pendingNames()).toBe('Motor bayrağı');
      expect(saveSetting).not.toHaveBeenCalled();
    });

    it('are forgotten when the value returns to what is saved', () => {
      component.updateSetting('core', 'engine_flag', 'b');
      component.updateSetting('core', 'engine_flag', 'a');
      expect(component.hasPendingRestartChanges()).toBe(false);
    });

    it('are saved together on restart, and put back on discard', async () => {
      component.getFormControl('core', 'engine_flag').setValue('b');
      component.updateSetting('core', 'engine_flag', 'b');
      component.discardPendingChanges();
      expect(component.getFormControl('core', 'engine_flag').value).toBe('a');
      expect(component.hasPendingRestartChanges()).toBe(false);

      component.updateSetting('core', 'engine_flag', 'c');
      await component.savePendingChanges();
      expect(saveSetting).toHaveBeenCalledExactlyOnceWith('core', 'engine_flag', 'c');
      expect(component.hasPendingRestartChanges()).toBe(false);
    });

    it('show a bar with both answers, and no bar when nothing waits', () => {
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.restart-bar')).toBeNull();
      component.updateSetting('core', 'engine_flag', 'b');
      fixture.detectChanges();
      const bar: HTMLElement = fixture.nativeElement.querySelector('.restart-bar');
      expect(bar.textContent).toContain('Motor bayrağı');
      expect(bar.querySelectorAll('button').length).toBe(2);
    });
  });

  it('shows the message of the first list item that is not valid on the setting itself', () => {
    component.addArrayItem('general', 'flags');
    const item = component.getFormControl('general', 'flags') as FormArray;
    item.at(0).setValue('--rc');
    item.at(0).markAsTouched();
    const flags = component.selectedTabViewModels().find(vm => vm.key === 'flags');
    expect(flags?.isInvalid).toBe(true);
    expect(flags?.validationMessage).toContain('reserved');
  });

  it('groups the search results by tab and marks what they matched', () => {
    component.onSearchTextChange('arka planda');
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(component.searchResultGroups().map(group => group.items.map(vm => vm.key))).toEqual([
      ['background_enabled'],
    ]);
    expect(
      Array.from(root.querySelectorAll('app-setting-row .title mark')).map(m => m.textContent)
    ).toEqual(['Arka', 'planda']);
  });

  describe('the tip', () => {
    const tip: TiaTip = {
      id: 'backup',
      text: 'tip.text',
      icon: 'export',
      action: 'tip.action',
      open: vi.fn(),
    };
    const create = (): HTMLElement => {
      fixture = TestBed.createComponent(PreferencesModalComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
      return fixture.nativeElement;
    };

    it('leads to its place once the settings are closed', () => {
      tips.offerInSettings.mockReturnValue(tip);
      const root = create();
      expect(root.querySelector('app-tia-says p')?.textContent).toBe('tip.text');
      root.querySelector<HTMLButtonElement>('.tip-actions button')?.click();
      expect(tips.markSeen).toHaveBeenCalledExactlyOnceWith('backup');
      expect(closeDialog).toHaveBeenCalledOnce();
      expect(tips.follow).not.toHaveBeenCalled();
      closed.next();
      expect(tips.follow).toHaveBeenCalledExactlyOnceWith(tip);
    });

    it('shows the setting it is about in place', () => {
      tips.offerInSettings.mockReturnValue({ ...tip, setting: 'Arka planda çalış' });
      const root = create();
      root.querySelector<HTMLButtonElement>('.tip-actions button')?.click();
      fixture.detectChanges();
      expect(closeDialog).not.toHaveBeenCalled();
      expect(component.searchVisible()).toBe(true);
      expect(component.searchResultGroups()[0].items[0].key).toBe('background_enabled');
      expect(root.querySelector('app-tia-says')).toBeNull();
    });

    it('goes away when it is closed', () => {
      tips.offerInSettings.mockReturnValue(tip);
      const root = create();
      root.querySelector<HTMLButtonElement>('.tip-actions button:last-child')?.click();
      fixture.detectChanges();
      expect(tips.markSeen).toHaveBeenCalledExactlyOnceWith('backup');
      expect(root.querySelector('app-tia-says')).toBeNull();
    });

    it('is not told in settings that were opened for something, or in a window of their own', () => {
      tips.offerInSettings.mockClear().mockReturnValue(tip);
      dialogData.search = 'tray';
      create();
      delete dialogData.search;
      openFileBrowserPreferences();
      delete dialogData.category;
      isDialogStandalone.mockReturnValue(true);
      create();
      expect(tips.offerInSettings).not.toHaveBeenCalled();
    });
  });

  describe('settings an environment variable sets', () => {
    const row = (root: HTMLElement, title: string): HTMLElement | undefined =>
      (Array.from(root.querySelectorAll('app-setting-row')) as HTMLElement[]).find(
        item => item.querySelector('.title')?.textContent?.trim() === title
      );

    it('are disabled and cannot be switched, with nothing to depend on', () => {
      const control = component.getFormControl('general', 'locked_flag');
      expect(control.disabled).toBe(true);
      component.toggleSetting('general', 'locked_flag');
      expect(control.value).toBe(true);
      expect(saveSetting).not.toHaveBeenCalled();
      expect(component.getFormControl('general', 'poll_interval').enabled).toBe(true);
    });

    it('stay disabled when the setting they depend on is on', () => {
      component.getFormControl('general', 'background_enabled').setValue(true);
      expect(component.getFormControl('general', 'background_hint').enabled).toBe(true);
      expect(component.getFormControl('general', 'locked_flag').disabled).toBe(true);
    });

    it('say so under the title and offer no reset, though the value is not the default', () => {
      fixture.detectChanges();
      const locked = row(fixture.nativeElement, 'Kilitli ayar');
      expect(locked?.querySelector('.env-note')?.textContent).toContain('modals.preferences.env');
      expect(locked?.querySelector('.reset')).toBeNull();
      expect(row(fixture.nativeElement, 'Yenileme aralığı')?.querySelector('.env-note')).toBeNull();
    });

    it('name the variable in the details of every setting that has one', () => {
      fixture.detectChanges();
      const root: HTMLElement = fixture.nativeElement;
      expect(row(root, 'Profil adı')?.querySelector('.details-toggle')).toBeNull();

      const interval = row(root, 'Yenileme aralığı');
      interval?.querySelector<HTMLButtonElement>('.details-toggle')?.click();
      fixture.detectChanges();
      expect(interval?.querySelector('.env-var code')?.textContent).toBe(
        'RCLONE_MANAGER_GENERAL_POLL_INTERVAL'
      );
    });
  });
});
