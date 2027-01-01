import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { MatIconRegistry } from '@angular/material/icon';
import { By } from '@angular/platform-browser';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { RemoteProviderOverview } from '@app/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteConfigStepComponent } from './remote-config-step.component';
import { IconService } from 'src/app/services/ui/icon.service';
import { UiStateService } from 'src/app/services/ui/state/ui-state.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { JsonEditorComponent } from 'src/app/shared/components/json-editor/json-editor.component';

describe('RemoteConfigStepComponent field state', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [RemoteConfigStepComponent],
      providers: [
        provideTranslateService(),
        { provide: IconService, useValue: { getIconName: (): string => 'cloud' } },
        { provide: UiStateService, useValue: { showJsonMode: signal(false) } },
      ],
    }).overrideComponent(RemoteConfigStepComponent, { set: { template: '', imports: [] } });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('excludes hidden provider requirements from the parent form', () => {
    const fixture = TestBed.createComponent(RemoteConfigStepComponent);
    const form = new FormGroup({
      type: new FormControl('s3'),
      name: new FormControl('drive'),
      provider: new FormControl('aws'),
      aws_secret: new FormControl('value', Validators.required),
      other_secret: new FormControl('', Validators.required),
    });
    fixture.componentRef.setInput('form', form);
    fixture.componentRef.setInput('remoteFields', [
      {
        Name: 'provider',
        FieldName: 'provider',
        Type: 'string',
        DefaultStr: '',
        Help: '',
        Examples: [{ Value: 'aws' }, { Value: 'other' }],
      },
      {
        Name: 'aws_secret',
        FieldName: 'aws_secret',
        Type: 'string',
        DefaultStr: '',
        Help: '',
        Provider: 'aws',
        Required: true,
      },
      {
        Name: 'other_secret',
        FieldName: 'other_secret',
        Type: 'string',
        DefaultStr: '',
        Help: '',
        Provider: 'other',
        Required: true,
      },
    ]);
    fixture.detectChanges();
    expect(form.controls.other_secret.disabled).toBe(true);
    expect(form.valid).toBe(true);
    form.controls.provider.setValue('other');
    fixture.detectChanges();
    expect(form.controls.aws_secret.disabled).toBe(true);
    expect(form.controls.other_secret.enabled).toBe(true);
    expect(form.invalid).toBe(true);
  });

  it('finds the displayed provider flag and reveals advanced matches only while searching', () => {
    const fixture = TestBed.createComponent(RemoteConfigStepComponent);
    fixture.componentRef.setInput(
      'form',
      new FormGroup({
        type: new FormControl('drive'),
        shared_with_me: new FormControl(false),
      })
    );
    fixture.componentRef.setInput('remoteFields', [
      {
        Name: 'shared_with_me',
        FieldName: '',
        Help: 'Only show shared files.',
        Type: 'bool',
        DefaultStr: 'false',
        Advanced: true,
      },
    ]);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    expect(component.advancedOptionsVisible()).toBe(false);

    fixture.componentRef.setInput('searchQuery', '--drive-shared-with-me');
    fixture.detectChanges();
    expect(component.advancedFields().map(f => f.Name)).toEqual(['shared_with_me']);
    expect(component.advancedOptionsVisible()).toBe(true);
    expect(component.showAdvancedOptions()).toBe(false);

    fixture.componentRef.setInput('searchQuery', '');
    fixture.detectChanges();
    expect(component.advancedOptionsVisible()).toBe(false);
    fixture.componentRef.setInput('showAdvancedOptions', true);
    fixture.detectChanges();
    expect(component.advancedOptionsVisible()).toBe(true);
  });

  it('accepts an explicitly empty command-options input', () => {
    const fixture = TestBed.createComponent(RemoteConfigStepComponent);
    fixture.componentRef.setInput('form', new FormGroup({ type: new FormControl('drive') }));
    fixture.componentRef.setInput('commandOptions', []);
    fixture.detectChanges();
    expect(fixture.componentInstance.commandOptions()).toEqual([]);
  });

  it('offers the obscure button only while noObscure is on', () => {
    const fixture = TestBed.createComponent(RemoteConfigStepComponent);
    fixture.componentRef.setInput('form', new FormGroup({ type: new FormControl('drive') }));
    fixture.componentRef.setInput('commandOptions', [{ key: 'obscure', value: true }]);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    expect(component.showObscureButton()).toBe(false);

    component.commandOptions.set([]);
    expect(component.showObscureButton()).toBe(false);

    component.commandOptions.set([{ key: 'noObscure', value: false }]);
    expect(component.showObscureButton()).toBe(false);

    component.commandOptions.set([{ key: 'noObscure', value: true }]);
    expect(component.showObscureButton()).toBe(true);
  });

  it('groups available types once and ranks exact names above partial matches', () => {
    const fixture = TestBed.createComponent(RemoteConfigStepComponent);
    fixture.componentRef.setInput('form', new FormGroup({ type: new FormControl('') }));
    const step = fixture.componentInstance;
    expect(step.typeChoices().types).toEqual([]);
    fixture.componentRef.setInput('remoteTypes', [
      { value: 'z', label: 'Z' },
      { value: 'onedrive', label: 'Microsoft OneDrive' },
      { value: 'drive', label: 'Google Drive' },
      { value: 'a', label: 'A & B' },
    ]);
    fixture.detectChanges();
    expect(step.typeChoices().types.map(t => t.value)).toEqual(['drive', 'onedrive']);
    expect(step.typeChoices().more).toBe(true);
    step.showOtherTypes.set(true);
    expect(step.typeChoices().types.map(t => t.value)).toEqual(['a', 'z']);
    step.typeQuery.set('  DRIVE ');
    expect(step.typeChoices().types.map(t => t.value)).toEqual(['drive', 'onedrive']);
    step.typeQuery.set('a & b');
    expect(step.typeChoices().types.map(t => t.value)).toEqual(['a']);
    fixture.componentRef.setInput('remoteTypes', [{ value: 'local', label: 'Local Disk' }]);
    expect(step.typeChoices().types).toEqual([]);
    // What people call it in their language (the key stands for the words here).
    step.typeQuery.set('words device');
    expect(step.typeChoices().types.map(t => t.value)).toEqual(['local']);
  });
});

describe('RemoteConfigStepComponent provider overview', () => {
  let fixture: ComponentFixture<RemoteConfigStepComponent>;
  let form: FormGroup;
  let element: HTMLElement;
  const jsonMode = signal(false);

  beforeEach(() => {
    jsonMode.set(false);
    TestBed.configureTestingModule({
      imports: [RemoteConfigStepComponent],
      providers: [
        provideTranslateService({ lang: 'en' }),
        { provide: IconService, useValue: { getIconName: (): string => 'cloud' } },
        {
          provide: UiStateService,
          useValue: {
            showJsonMode: jsonMode,
            setShowJsonMode: (value: boolean): void => jsonMode.set(value),
          },
        },
        {
          provide: AppSettingsService,
          useValue: { selectSetting: (): Observable<{ value: boolean }> => of({ value: false }) },
        },
        {
          provide: MatIconRegistry,
          useValue: {
            getNamedSvgIcon: (): Observable<SVGElement> =>
              of(document.createElementNS('http://www.w3.org/2000/svg', 'svg')),
          },
        },
      ],
    }).overrideComponent(JsonEditorComponent, { set: { template: '', imports: [] } });
    TestBed.inject(TranslateService).setTranslation('en', {
      nautilus: { titles: { localDisk: 'Yerel Disk' } },
      wizards: { remoteConfig: { providerOverview: { title: 'Provider features' } } },
    });
    fixture = TestBed.createComponent(RemoteConfigStepComponent);
    form = new FormGroup({ type: new FormControl('drive') });
    fixture.componentRef.setInput('form', form);
    fixture.componentRef.setInput('visibility', {
      type: false,
      name: false,
      commands: false,
      advanced: false,
    });
    element = fixture.nativeElement;
  });

  afterEach(() => TestBed.resetTestingModule());

  function setOverview(overview?: RemoteProviderOverview | null): void {
    fixture.componentRef.setInput('visibility', { name: false, commands: false, advanced: false });
    fixture.componentRef.setInput('remoteTypes', [{ value: 'drive', label: 'Drive', overview }]);
    fixture.detectChanges();
  }

  function infoButton(): HTMLButtonElement | null {
    return element.querySelector('button[aria-label="Provider features"]');
  }

  function requiredElement<T extends HTMLElement>(selector: string): T {
    const found = element.querySelector<T>(selector);
    if (!found) throw new Error(`Missing element: ${selector}`);
    return found;
  }

  it('searches local storage by its translated title and the rclone identifier', () => {
    fixture.componentRef.setInput('remoteTypes', [{ value: 'local', label: 'Local Disk' }]);
    const step = fixture.componentInstance;
    for (const term of ['yerel', 'local']) {
      step.typeQuery.set(term);
      expect(step.typeChoices().types[0].title).toBe('Yerel Disk');
    }
  });

  it('finds S3 by vendor without putting the vendor list in the heading', () => {
    fixture.componentRef.setInput('visibility', { name: false });
    fixture.componentRef.setInput('remoteTypes', [
      { value: 's3', label: 'Amazon S3 including AWS, Minio' },
    ]);
    form.get('type')?.setValue('');
    fixture.detectChanges();
    fixture.componentInstance.typeQuery.set('minio');
    fixture.detectChanges();
    requiredElement<HTMLButtonElement>('.type-list button').click();
    fixture.detectChanges();
    expect(requiredElement('h2').textContent?.trim()).toBe('Amazon S3');
  });

  it('keeps edits when returning from the picker and only reloads a different type', () => {
    fixture.componentRef.setInput('visibility', {});
    fixture.componentRef.setInput('existingRemotes', ['drive', 'drive-1']);
    form.addControl('name', new FormControl(''));
    form.get('type')?.setValue('');
    fixture.detectChanges();
    const step = fixture.componentInstance;
    const changed = vi.fn();
    step.remoteTypeChanged.subscribe(changed);
    step.onTypeSelected('drive');
    fixture.detectChanges();
    expect(form.get('name')?.value).toBe('drive-2');
    form.get('name')?.setValue('Photos');
    form.get('name')?.markAsDirty();
    step.changingType.set(true);
    fixture.detectChanges();
    requiredElement<HTMLButtonElement>('.type-search button').click();
    fixture.detectChanges();
    expect(step.pickingType()).toBe(false);
    expect(changed).toHaveBeenCalledOnce();
    step.onTypeSelected('local');
    expect(form.getRawValue()).toMatchObject({ type: 'local', name: 'Photos' });
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('offers the rclone.conf import only where the parent asks for it, and hands over the remote', () => {
    fixture.componentRef.setInput('visibility', {});
    fixture.componentRef.setInput('remoteTypes', [{ value: 's3', label: 'Amazon S3' }]);
    form.addControl('name', new FormControl(''));
    form.get('type')?.setValue('');
    fixture.detectChanges();
    const importEntry = (): HTMLButtonElement | undefined =>
      Array.from(element.querySelectorAll<HTMLButtonElement>('.type-list button')).find(b =>
        b.textContent?.includes('wizards.confImport.title')
      );
    expect(importEntry()).toBeUndefined();

    fixture.componentRef.setInput('allowConfImport', true);
    fixture.detectChanges();
    importEntry()?.click();
    fixture.detectChanges();
    const textarea = requiredElement<HTMLTextAreaElement>('app-rclone-conf-import textarea');
    expect(element.querySelector('.type-list')).toBeNull();

    const imported = vi.fn();
    fixture.componentInstance.confImported.subscribe(imported);
    textarea.value = '[my-s3]\ntype = s3\nprovider = Minio\n';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    requiredElement<HTMLButtonElement>(
      'app-rclone-conf-import button[data-tone="primary"]'
    ).click();

    expect(imported).toHaveBeenCalledWith({
      name: 'my-s3',
      type: 's3',
      options: { provider: 'Minio' },
    });
    fixture.detectChanges();
    expect(element.querySelector('app-rclone-conf-import')).toBeNull();
  });

  it('opens the client ID field from JSON mode without hiding required fields', async () => {
    fixture.componentRef.setInput('visibility', {});
    form.addControl('name', new FormControl('drive'));
    form.addControl('client_id', new FormControl(''));
    const field = { Name: 'client_id', FieldName: '', Help: '', Type: 'string', DefaultStr: '' };
    const token = { ...field, Name: 'token', Advanced: true };
    fixture.componentRef.setInput('remoteFields', [field, token]);
    fixture.detectChanges();
    expect(element.querySelector('[data-option="client_id"]')).toBeNull();
    jsonMode.set(true);
    fixture.detectChanges();
    fixture.componentInstance.focusClientId();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(jsonMode()).toBe(false);
    expect(document.activeElement).toBe(requiredElement('[data-option="client_id"] input'));
    fixture.componentRef.setInput('remoteFields', [{ ...field, Required: true }, token]);
    fixture.componentInstance.showConnectionOptions.set(false);
    fixture.detectChanges();
    expect(element.querySelector('[data-option="client_id"]')).not.toBeNull();
  });

  it('collapses only OAuth options, and keeps them collapsible while a client ID is typed', () => {
    fixture.componentRef.setInput('visibility', {});
    form.addControl('name', new FormControl('box'));
    form.addControl('client_id', new FormControl(''));
    const field = { Name: 'client_id', FieldName: '', Help: '', Type: 'string', DefaultStr: '' };
    fixture.componentRef.setInput('remoteFields', [field]);
    fixture.detectChanges();
    const step = fixture.componentInstance;
    expect(step.canCollapseOptions()).toBe(false);
    expect(element.querySelector('[data-option="client_id"]')).not.toBeNull();
    fixture.componentRef.setInput('remoteFields', [
      field,
      { ...field, Name: 'token', Advanced: true },
    ]);
    form.get('client_id')?.setValue('typed');
    expect(step.canCollapseOptions()).toBe(true);
  });

  it('asks a new remote for its connection only, and keeps the rest with the advanced options', () => {
    fixture.componentRef.setInput('visibility', {});
    const option = { FieldName: '', Help: '', Type: 'string', DefaultStr: '' };
    const names = ['url', 'bearer_token', 'pass', 'chunk_size'];
    for (const name of ['name', ...names]) form.addControl(name, new FormControl(''));
    fixture.componentRef.setInput(
      'remoteFields',
      names.map(Name => ({ ...option, Name, Advanced: Name === 'chunk_size' }))
    );
    fixture.detectChanges();
    const step = fixture.componentInstance;
    const shown = (): string[][] => step.fieldGroups().map(g => g.fields.map(({ Name }) => Name));
    expect(shown()).toEqual([['url', 'pass']]);
    expect(step.showsExpertTools()).toBe(false);
    step.showAdvancedOptions.set(true);
    expect(shown()).toEqual([
      ['url', 'pass'],
      ['bearer_token', 'chunk_size'],
    ]);
    expect(step.showsExpertTools()).toBe(true);
    // Who edits a remote finds the options where rclone has them.
    step.showAdvancedOptions.set(false);
    fixture.componentRef.setInput('isTypeLocked', true);
    expect(shown()).toEqual([['url', 'bearer_token', 'pass']]);
  });

  it('renders the searched advanced flag and restores its visibility after clearing search', () => {
    form.addControl('shared_with_me', new FormControl(false));
    fixture.componentRef.setInput('remoteFields', [
      {
        Name: 'shared_with_me',
        FieldName: '',
        Help: '',
        Type: 'bool',
        DefaultStr: 'false',
        Advanced: true,
      },
    ]);
    fixture.detectChanges();
    expect(element.querySelector('#section-advanced')).toBeNull();
    fixture.componentRef.setInput('searchQuery', '--drive-shared-with-me');
    fixture.detectChanges();
    expect(requiredElement('#section-advanced code').textContent).toBe('--drive-shared-with-me');
    fixture.componentRef.setInput('searchQuery', '');
    fixture.detectChanges();
    expect(element.querySelector('#section-advanced')).toBeNull();
    expect(form.get('shared_with_me')?.value).toBe(false);
  });

  it('shows the shared empty state only for a completed search without matching remote fields', () => {
    form.addControl('shared_with_me', new FormControl(false));
    fixture.componentRef.setInput('remoteFields', [
      {
        Name: 'shared_with_me',
        FieldName: '',
        Help: '',
        Type: 'bool',
        DefaultStr: 'false',
        Advanced: true,
      },
    ]);
    fixture.componentRef.setInput('searchQuery', 'rdf');
    fixture.detectChanges();
    expect(element.querySelector('.provider-fields .empty-state')?.textContent).toContain(
      'shared.search.title'
    );
    expect(element.querySelector('.provider-fields .empty-state')?.textContent).toContain(
      'shared.search.description'
    );
    fixture.componentRef.setInput('isLoading', true);
    fixture.detectChanges();
    expect(element.querySelector('.provider-fields .empty-state')).toBeNull();
    fixture.componentRef.setInput('isLoading', false);
    fixture.componentRef.setInput('searchQuery', '--drive-shared-with-me');
    fixture.detectChanges();
    expect(element.querySelector('.provider-fields .empty-state')).toBeNull();
    expect(element.querySelector('#section-advanced app-setting-control')).not.toBeNull();
    fixture.componentRef.setInput('searchQuery', '  ');
    fixture.detectChanges();
    expect(element.querySelector('.provider-fields .empty-state')).toBeNull();
    expect(form.get('shared_with_me')?.value).toBe(false);
  });

  it('uses the same provider scope for form results and JSON chips', () => {
    form.get('type')?.setValue('s3');
    form.addControl('provider', new FormControl('aws'));
    form.addControl('aws_only', new FormControl(true));
    form.addControl('other_only', new FormControl(false));
    fixture.componentRef.setInput('remoteFields', [
      {
        Name: 'provider',
        FieldName: '',
        Help: '',
        Type: 'string',
        DefaultStr: '',
        Examples: [{ Value: 'aws' }, { Value: 'other' }],
      },
      {
        Name: 'aws_only',
        FieldName: '',
        Help: '',
        Type: 'bool',
        DefaultStr: 'false',
        Advanced: true,
        Provider: 'aws',
      },
      {
        Name: 'other_only',
        FieldName: '',
        Help: '',
        Type: 'bool',
        DefaultStr: 'false',
        Advanced: true,
        Provider: 'other',
      },
    ]);
    fixture.componentRef.setInput('searchQuery', '--s3-other-only');
    fixture.detectChanges();
    expect(fixture.componentInstance.advancedFields()).toEqual([]);
    jsonMode.set(true);
    fixture.detectChanges();
    const editor = fixture.debugElement.query(By.directive(JsonEditorComponent))
      .componentInstance as JsonEditorComponent;
    expect(editor.chips()).toEqual([]);
    fixture.componentRef.setInput('searchQuery', '--s3-aws-only');
    fixture.detectChanges();
    expect(editor.chips().map(chip => chip.displayKey)).toEqual(['aws_only']);
    expect(form.getRawValue()).toMatchObject({ aws_only: true, other_only: false });
    form.get('provider')?.setValue('other');
    fixture.detectChanges();
    expect(editor.chips()).toEqual([]);
    fixture.componentRef.setInput('searchQuery', '--s3-other-only');
    fixture.detectChanges();
    expect(editor.chips().map(chip => chip.displayKey)).toEqual(['other_only']);
  });

  it('opens a collapsed panel from the header without submitting the form', () => {
    setOverview({ Tier: 'Tier 1', Hashes: ['md5', 'sha1'], Features: ['Copy', 'PublicLink'] });
    const submit = vi.fn();
    element.querySelector('form')?.addEventListener('submit', submit);
    const button = requiredElement<HTMLButtonElement>('button[aria-label="Provider features"]');
    expect(button.closest('.selected-type')).not.toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(element.querySelector('.provider-overview')).toBeNull();

    button.click();
    fixture.detectChanges();
    const panel = requiredElement('.provider-overview');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.textContent).toContain('Tier 1');
    expect(panel.textContent).toContain('md5');
    expect(panel.textContent).toContain('sha1');
    expect(panel.querySelector('a')?.getAttribute('href')).toBe('https://rclone.org/overview/');
    expect(submit).not.toHaveBeenCalled();

    button.click();
    fixture.detectChanges();
    expect(element.querySelector('.provider-overview')).toBeNull();
  });

  it.each([undefined, null])('hides the controls when overview is %s', overview => {
    setOverview(overview);
    expect(infoButton()).toBeNull();
    expect(element.querySelector('.selected-type [appPill]')).toBeNull();
  });

  it.each([
    ['Tier 1', 'primary'],
    ['Tier 2', 'yellow'],
    ['Tier 3', 'orange'],
    ['Tier 4', 'warn'],
    ['Tier 5', 'warn'],
  ])('keeps %s, in %s, with the details of the provider', (tier, colour) => {
    setOverview({ Tier: tier });
    expect(element.querySelector('.selected-type [appPill]')).toBeNull();
    infoButton()?.click();
    fixture.detectChanges();
    const pill = requiredElement('.provider-overview > [appPill]');
    expect(pill.textContent?.trim()).toBe(tier);
    expect(pill.dataset['tone']).toBe(colour);
  });

  it('shows only selected provider capabilities and closes when the type changes', () => {
    setOverview({ Features: ['Copy', 'WriteMetadata', 'InternalFeature'], Hashes: [] });
    expect(fixture.componentInstance.providerCapabilities()).toEqual([
      'wizards.remoteConfig.providerOverview.copy',
      'wizards.remoteConfig.providerOverview.writeMetadata',
    ]);
    infoButton()?.click();
    fixture.detectChanges();
    form.get('type')?.setValue('other');
    fixture.detectChanges();
    expect(infoButton()).toBeNull();
    expect(element.querySelector('.provider-overview')).toBeNull();
    form.get('type')?.setValue('drive');
    fixture.detectChanges();
    expect(infoButton()?.getAttribute('aria-expanded')).toBe('false');
  });

  it('handles null capability lists and unrecognised tiers without inventing support', () => {
    setOverview({ Tier: 'Unknown', Features: null, Hashes: null });
    infoButton()?.click();
    fixture.detectChanges();
    expect(element.querySelector('.selected-type [appPill]')).toBeNull();
    const panel = requiredElement('.provider-overview');
    expect(panel.textContent).toContain('wizards.remoteConfig.providerOverview.noHashes');
    expect(panel.textContent).toContain('wizards.remoteConfig.providerOverview.noFeatures');
  });

  it('explains inherited capabilities for virtual providers', () => {
    setOverview({ Tier: 'Tier 1', Virtual: true, Features: ['Copy'], Hashes: ['md5'] });
    infoButton()?.click();
    fixture.detectChanges();
    const panel = requiredElement('.provider-overview');
    expect(panel.textContent).toContain('wizards.remoteConfig.providerOverview.virtualNote');
    expect(panel.querySelector('.provider-capabilities')).toBeNull();
    expect(fixture.componentInstance.providerCapabilities()).toEqual([]);
  });
});
