import { TestBed, ComponentFixture } from '@angular/core/testing';
import { Component, ComponentRef } from '@angular/core';
import { FormArray, FormControl, ReactiveFormsModule } from '@angular/forms';
import { By } from '@angular/platform-browser';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { of } from 'rxjs';
import { provideTranslateService } from '@ngx-translate/core';
import { SettingControlComponent, summarizeHelp } from './setting-control.component';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { RcConfigOption } from '@app/types';

@Component({
  imports: [ReactiveFormsModule, SettingControlComponent],
  template: '<app-setting-control [option]="option" [formControl]="value" />',
})
class SettingControlHost {
  readonly option: RcConfigOption = {
    Name: 'timeout',
    FieldName: 'timeout',
    Help: '',
    Type: 'Duration',
    DefaultStr: '0s',
  };
  readonly value = new FormControl('10m');
}

describe('SettingControlComponent', () => {
  let fixture: ComponentFixture<SettingControlComponent>;
  let component: SettingControlComponent;
  let componentRef: ComponentRef<SettingControlComponent>;
  let appSettingsServiceMock: {
    selectSetting: ReturnType<typeof vi.fn>;
  };
  let remoteServiceMock: {
    obscureValue: ReturnType<typeof vi.fn>;
  };
  let fileSystemMock: {
    selectFile: ReturnType<typeof vi.fn>;
    selectFolder: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    appSettingsServiceMock = {
      selectSetting: vi.fn().mockReturnValue(of({ value: false })),
    };
    remoteServiceMock = {
      obscureValue: vi.fn().mockResolvedValue('obscured_pass'),
    };

    fileSystemMock = {
      selectFile: vi.fn().mockResolvedValue('/keys/id_ed25519'),
      selectFolder: vi.fn().mockResolvedValue('/keys'),
    };

    TestBed.configureTestingModule({
      imports: [SettingControlComponent, SettingControlHost],
      providers: [
        provideTranslateService(),
        { provide: AppSettingsService, useValue: appSettingsServiceMock },
        { provide: RemoteManagementService, useValue: remoteServiceMock },
        { provide: FileSystemService, useValue: fileSystemMock },
      ],
    });

    fixture = TestBed.createComponent(SettingControlComponent);
    component = fixture.componentInstance;
    componentRef = fixture.componentRef;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it.each(['[]string', 'CommaSepList', 'SpaceSepList'])(
    'uses an array editor for %s without predefined choices',
    type => {
      componentRef.setInput('option', {
        Name: 'custom-array',
        FieldName: 'CustomArray',
        Help: '',
        Type: type,
        DefaultStr: '',
      } satisfies RcConfigOption);
      fixture.detectChanges();
      expect(component.isMultiselectOption()).toBe(true);
      expect(component.controlType()).toBe('array');
    }
  );

  it('should return select for exclusive options with Examples', () => {
    const opt: RcConfigOption = {
      Name: 'vfs_cache_mode',
      FieldName: 'VfsCacheMode',
      Help: 'Cache mode',
      Type: 'string',
      DefaultStr: 'off',
      Examples: [
        { Value: 'off', Help: 'Disable cache' },
        { Value: 'minimal', Help: 'Minimal cache' },
        { Value: 'writes', Help: 'Cache writes' },
        { Value: 'full', Help: 'Full cache' },
      ],
    };

    componentRef.setInput('option', opt);
    fixture.detectChanges();
    expect(component.controlType()).toBe('select');
  });

  it('names its fields after the title its row shows, not the raw option name', () => {
    const title = (): string =>
      (fixture.nativeElement.querySelector('app-setting-row .title') as HTMLElement).textContent
        ?.replace('*', '')
        .trim() ?? '';

    componentRef.setInput('option', {
      Name: 'vfs_cache_mode',
      FieldName: 'VfsCacheMode',
      Help: '',
      Type: 'string',
      DefaultStr: 'off',
      Examples: [{ Value: 'off', Help: 'Disable cache' }],
    } satisfies RcConfigOption);
    fixture.detectChanges();
    // mat-select takes its name from its aria-label input; a plain attribute would be replaced.
    const select = fixture.nativeElement.querySelector('mat-select') as HTMLElement;
    expect(select.getAttribute('aria-label')).toBe(title());
    expect(select.getAttribute('aria-label')).not.toBe('vfs_cache_mode');

    componentRef.setInput('option', {
      Name: 'attr_timeout',
      FieldName: 'AttrTimeout',
      Help: '',
      Type: 'string',
      DefaultStr: '1s',
    } satisfies RcConfigOption);
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('aria-label')).toBe(title());
  });

  it('offers to obscure only the options rclone marks as passwords', () => {
    const obscureButton = (): Element | null =>
      fixture.nativeElement.querySelector('button[title="Obscure Value"], button.action-button');
    const base = { FieldName: 'F', Help: '', Type: 'string', DefaultStr: '' } as const;

    componentRef.setInput('option', { ...base, Name: 'host', Sensitive: true });
    fixture.detectChanges();
    expect(component.isPasswordField()).toBe(true);
    expect(obscureButton()).toBeNull();

    componentRef.setInput('option', { ...base, Name: 'pass', IsPassword: true });
    fixture.detectChanges();
    expect(obscureButton()).not.toBeNull();

    componentRef.setInput('showObscureButton', false);
    fixture.detectChanges();
    expect(obscureButton()).toBeNull();
  });

  it('always masks a password, and other secrets only while values are restricted', () => {
    const input = (): HTMLInputElement => fixture.nativeElement.querySelector('input');
    const base = { FieldName: 'F', Help: '', Type: 'string', DefaultStr: '' } as const;

    componentRef.setInput('option', { ...base, Name: 'host', Sensitive: true });
    component.restrictMode.set(false);
    fixture.detectChanges();
    expect(input().type).toBe('text');

    component.restrictMode.set(true);
    fixture.detectChanges();
    expect(input().type).toBe('password');

    componentRef.setInput('option', { ...base, Name: 'pass', IsPassword: true });
    component.restrictMode.set(false);
    fixture.detectChanges();
    expect(input().type).toBe('password');
  });

  describe('an option that holds a path or a program', () => {
    const keyFile: RcConfigOption = {
      Name: 'key_file',
      FieldName: 'KeyFile',
      Help: 'Path to PEM-encoded private key file.',
      Type: 'string',
      DefaultStr: '',
      IsPath: true,
    };
    const browse = (): HTMLButtonElement | null =>
      (fixture.nativeElement as HTMLElement).querySelector('button[title="common.browse"]');
    const show = (option: RcConfigOption): void => {
      componentRef.setInput('option', option);
      fixture.detectChanges();
    };

    it('is not masked because its name says key, unless rclone marks it as secret', () => {
      show(keyFile);
      expect(component.isPasswordField()).toBe(false);

      show({ ...keyFile, Sensitive: true });
      expect(component.isPasswordField()).toBe(true);
    });

    it('offers the picker only for a path', () => {
      show(keyFile);
      expect(browse()).not.toBeNull();

      show({ ...keyFile, IsPath: false });
      expect(browse()).toBeNull();
    });

    it('takes the path the picker returns', () => {
      show(keyFile);
      component.onPathPicked('/keys/id_ed25519');
      expect(component.control()?.value).toBe('/keys/id_ed25519');
      expect(component.control()?.dirty).toBe(true);
    });

    it('gives each item of a list of paths its own picker', () => {
      show({ ...keyFile, Name: 'files_from', Type: '[]string' });
      expect(component.controlType()).toBe('array');
      component.addArrayItem();
      fixture.detectChanges();
      expect(
        (fixture.nativeElement as HTMLElement).querySelectorAll('app-path-pick-button')
      ).toHaveLength(1);

      show({ ...keyFile, Name: 'include', Type: '[]string', IsPath: false });
      expect(
        (fixture.nativeElement as HTMLElement).querySelectorAll('app-path-pick-button')
      ).toHaveLength(0);
    });

    it('says in its details that rclone runs a program', () => {
      const command: RcConfigOption = {
        Name: 'password_command',
        FieldName: 'PasswordCommand',
        Help: 'Command for supplying the config password.',
        Type: 'SpaceSepList',
        DefaultStr: '',
        Exec: true,
      };
      show(command);
      expect(component.hasDetails()).toBe(true);
      component.detailsOpen.set(true);
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('shared.settingControl.runsProgram');
    });
  });

  it('edits log format Bits as a list when rclone supplies no examples', () => {
    componentRef.setInput('option', {
      Name: 'log_format',
      FieldName: 'Format',
      Help: 'Comma separated list of log format options',
      Type: 'Bits',
      DefaultStr: 'date,time',
      Value: 'date,time',
      ValueStr: 'date,time',
    } satisfies RcConfigOption);
    fixture.detectChanges();

    expect(component.control()).toBeInstanceOf(FormArray);
    expect(component.controlType()).toBe('array');
    expect(component.control()?.value).toEqual(['date', 'time']);
    expect(component.isValueChanged()).toBe(false);
    expect(fixture.debugElement.queryAll(By.css('input')).length).toBe(2);

    const onChange = vi.fn();
    component.registerOnChange(onChange);
    fixture.debugElement.queryAll(By.css('app-list-field button')).at(-1)?.nativeElement.click();
    fixture.detectChanges();
    expect(fixture.debugElement.queryAll(By.css('input')).length).toBe(3);
    component.formArrayControls()[2].setValue('UTC');
    expect(onChange).toHaveBeenLastCalledWith('date,time,UTC');
    expect(component.isValueChanged()).toBe(true);

    component.removeArrayItem(0);
    expect(onChange).toHaveBeenLastCalledWith('time,UTC');
    component.resetToDefault();
    expect(component.control()?.value).toEqual(['date', 'time']);
    expect(onChange).toHaveBeenLastCalledWith('date,time');
    expect(component.isValueChanged()).toBe(false);

    component.writeValue('json,pid');
    expect(component.control()?.value).toEqual(['json', 'pid']);
    component.writeValue('');
    expect(component.control()?.value).toEqual([]);
    component.addArrayItem();
    expect(component.control()?.value).toEqual(['']);
    component.writeValue(null);
    expect(component.control()?.value).toEqual(['date', 'time']);
  });

  it.each(['SpaceSepList', 'CommaSepList'])(
    'sends %s to rclone as a JSON array while preserving individual arguments',
    type => {
      const defaults = ['/path with spaces/helper', '--vault', '旅行, Arşiv'];
      componentRef.setInput('option', {
        Name: 'password_command',
        FieldName: 'PasswordCommand',
        Help: '',
        Type: type,
        Default: defaults,
        DefaultStr: '"/path with spaces/helper" --vault "旅行, Arşiv"',
        Value: defaults,
      } satisfies RcConfigOption);
      fixture.detectChanges();
      expect(component.control()?.value).toEqual(defaults);
      expect(component.isValueChanged()).toBe(false);

      const onChange = vi.fn();
      component.registerOnChange(onChange);
      component.addArrayItem();
      component.formArrayControls()[3].setValue('secret name');
      expect(onChange).toHaveBeenLastCalledWith([...defaults, 'secret name']);
      component.resetToDefault();
      expect(onChange).toHaveBeenLastCalledWith(defaults);
      expect(component.isValueChanged()).toBe(false);
      component.writeValue([]);
      component.addArrayItem();
      component.formArrayControls()[0].setValue('helper');
      expect(onChange).toHaveBeenLastCalledWith(['helper']);
      component.removeArrayItem(0);
      expect(onChange).toHaveBeenLastCalledWith([]);
    }
  );

  it.each([
    { examples: [{ Value: 'date' }, { Value: 'time' }], editor: 'multiSelect' },
    { examples: [{ Value: 'date,time' }, { Value: 'json' }], editor: 'select' },
  ])('preserves the $editor editor for Bits with examples', ({ examples, editor }) => {
    componentRef.setInput('option', {
      Name: 'log_format',
      FieldName: 'Format',
      Help: '',
      Type: 'Bits',
      DefaultStr: 'date,time',
      Examples: examples.map(example => ({ ...example, Help: '' })),
    } satisfies RcConfigOption);
    fixture.detectChanges();
    expect(component.controlType()).toBe(editor);
    expect(component.control()).toBeInstanceOf(FormControl);
    expect(component.control()?.value).toEqual(
      editor === 'select' ? 'date,time' : ['date', 'time']
    );
  });

  it('should return autocomplete for options with Exclusive: false to allow custom input', () => {
    const opt: RcConfigOption = {
      Name: 'custom_header',
      FieldName: 'CustomHeader',
      Help: 'Custom header value',
      Type: 'string',
      DefaultStr: '',
      Exclusive: false,
      Examples: [
        { Value: 'Header-1', Help: 'First Header' },
        { Value: 'Header-2', Help: 'Second Header' },
      ],
    };

    componentRef.setInput('option', opt);
    fixture.detectChanges();
    expect(component.controlType()).toBe('autocomplete');
  });

  it('should validate format for typed values on convertible types like Duration', () => {
    const opt: RcConfigOption = {
      Name: 'min_age',
      FieldName: 'MinAge',
      Help: 'Minimum age of files',
      Type: 'Duration',
      DefaultStr: '0s',
    };

    componentRef.setInput('option', opt);
    fixture.detectChanges();
    const ctrl = component.control();
    expect(ctrl).toBeTruthy();

    // Valid duration formats
    ctrl?.setValue('10m');
    expect(ctrl?.valid).toBe(true);

    ctrl?.setValue('1h30m');
    expect(ctrl?.valid).toBe(true);

    // Invalid duration format
    ctrl?.setValue('not-a-duration');
    expect(ctrl?.valid).toBe(false);
    expect(ctrl?.hasError('duration')).toBe(true);
  });

  it.each(['min_age', 'max_age'])(
    'displays and resets %s to rclone’s disabled default while preserving explicit zero',
    name => {
      const durationOff = JSON.parse('9223372036854775807') as number;
      componentRef.setInput('option', {
        Name: name,
        FieldName: name === 'min_age' ? 'MinAge' : 'MaxAge',
        Help: '',
        Type: 'Duration',
        Default: durationOff,
        DefaultStr: 'off',
        Value: durationOff,
        ValueStr: '9223372036854775807',
      } satisfies RcConfigOption);
      fixture.detectChanges();

      expect(component.control()?.value).toBe('off');
      expect(component.displayDefault()).toBe('off');
      expect(component.isValueChanged()).toBe(false);
      expect(component.control()?.valid).toBe(true);
      expect(component.controlType()).toBe('autocomplete');

      component.writeValue(durationOff);
      expect(component.control()?.value).toBe('off');
      component.writeValue(null);
      expect(component.control()?.value).toBe('off');

      const onChange = vi.fn();
      component.registerOnChange(onChange);
      component.writeValue(0);
      expect(component.control()?.value).toBe('0s');
      expect(component.isValueChanged()).toBe(true);
      component.control()?.setValue('7d');
      expect(onChange).toHaveBeenLastCalledWith('7d');
      expect(component.control()?.valid).toBe(true);
      component.resetToDefault();
      expect(component.control()?.value).toBe('off');
      expect(onChange).toHaveBeenLastCalledWith('off');
      expect(component.isValueChanged()).toBe(false);
    }
  );

  it('retains the field control when new metadata is structurally unchanged', () => {
    const option: RcConfigOption = {
      Name: 'region',
      FieldName: 'region',
      Help: '',
      Type: 'string',
      DefaultStr: '',
      Examples: [{ Value: 'eu', Help: '' }],
    };
    componentRef.setInput('option', option);
    fixture.detectChanges();
    const control = component.control();
    componentRef.setInput('option', { ...option, Examples: [{ Value: 'eu', Help: '' }] });
    fixture.detectChanges();
    expect(component.control()).toBe(control);
  });

  it('updates choices, defaults and validation when only metadata changes', () => {
    const option: RcConfigOption = {
      Name: 'region',
      FieldName: 'region',
      Help: '',
      Type: 'string',
      DefaultStr: '',
      Exclusive: true,
      Examples: [{ Value: 'old', Help: '' }],
    };
    componentRef.setInput('option', option);
    fixture.detectChanges();
    component.control()?.setValue('old');
    componentRef.setInput('option', {
      ...option,
      Required: true,
      DefaultStr: 'new',
      Examples: [{ Value: 'new', Help: '' }],
    });
    fixture.detectChanges();
    expect(component.controlOptionsList()).toEqual([{ Value: 'new', Help: '' }]);
    expect(component.uiDefaultValue()).toBe('new');
    expect(component.control()?.value).toBe('old');
    component.control()?.setValue('');
    expect(component.control()?.hasError('required')).toBe(true);
    componentRef.setInput('option', { ...option, Required: false });
    fixture.detectChanges();
    expect(component.control()?.hasError('required')).toBe(false);
  });

  it('should enforce required validator only when option.Required is true', () => {
    const opt: RcConfigOption = {
      Name: 'bucket',
      FieldName: 'Bucket',
      Help: 'Target bucket',
      Type: 'string',
      DefaultStr: '',
      Required: true,
    };

    componentRef.setInput('option', opt);
    fixture.detectChanges();
    const ctrl = component.control();
    expect(ctrl).toBeTruthy();

    ctrl?.setValue('');
    expect(ctrl?.valid).toBe(false);
    expect(ctrl?.hasError('required')).toBe(true);

    ctrl?.setValue('my-bucket');
    expect(ctrl?.valid).toBe(true);
  });

  it('should automatically provide autocomplete options for Duration and SizeSuffix types even without explicit Examples', () => {
    const durationOpt: RcConfigOption = {
      Name: 'timeout',
      FieldName: 'Timeout',
      Help: 'Connect timeout',
      Type: 'Duration',
      DefaultStr: '1m',
    };

    componentRef.setInput('option', durationOpt);
    fixture.detectChanges();
    expect(component.controlType()).toBe('autocomplete');
    expect(component.controlOptionsList().length).toBeGreaterThan(0);

    const sizeOpt: RcConfigOption = {
      Name: 'buffer_size',
      FieldName: 'BufferSize',
      Help: 'Buffer size',
      Type: 'SizeSuffix',
      DefaultStr: '16M',
    };

    componentRef.setInput('option', sizeOpt);
    fixture.detectChanges();
    expect(component.controlType()).toBe('autocomplete');
    expect(component.controlOptionsList().length).toBeGreaterThan(0);
  });
  it('reports typed format errors through the parent form control', () => {
    const host = TestBed.createComponent(SettingControlHost);
    host.detectChanges();
    host.componentInstance.value.setValue('not-a-duration');
    host.detectChanges();
    expect(host.componentInstance.value.hasError('duration')).toBe(true);
    host.componentInstance.value.setValue('30s');
    host.detectChanges();
    expect(host.componentInstance.value.valid).toBe(true);
  });

  it('propagates disabled state from the parent and restores editable controls', () => {
    const host = TestBed.createComponent(SettingControlHost);
    host.detectChanges();
    const setting = host.debugElement.query(By.directive(SettingControlComponent))
      .componentInstance as SettingControlComponent;
    host.componentInstance.value.disable();
    host.detectChanges();
    expect(setting.control()?.disabled).toBe(true);
    expect(setting.dateControl().disabled).toBe(true);
    host.componentInstance.value.enable();
    host.detectChanges();
    expect(setting.control()?.enabled).toBe(true);
  });

  it('retains a disabled state received before internal controls are created', () => {
    component.setDisabledState(true);
    componentRef.setInput('option', {
      Name: 'token',
      FieldName: 'token',
      Help: '',
      Type: 'string',
    });
    fixture.detectChanges();
    expect(component.control()?.disabled).toBe(true);
  });
  describe('its row', () => {
    const cacheMode: RcConfigOption = {
      Name: 'vfs_cache_mode',
      FieldName: 'CacheMode',
      Help: 'Cache mode off|minimal|writes|full\nFull caches both reads and writes.',
      Type: 'string',
      DefaultStr: 'off',
      NoPrefix: true,
    };
    const q = <T extends HTMLElement>(selector: string): T | null =>
      (fixture.nativeElement as HTMLElement).querySelector<T>(selector);
    const show = (option: RcConfigOption, inputs: Record<string, unknown> = {}): void => {
      componentRef.setInput('option', option);
      for (const [name, value] of Object.entries(inputs)) componentRef.setInput(name, value);
      fixture.detectChanges();
    };

    it('shows the first line of the help under the title and keeps the rest for the details', () => {
      show(cacheMode);
      expect(q('.subtitle')?.textContent?.trim()).toBe('Cache mode off|minimal|writes|full');
      expect(component.hasDetails()).toBe(true);
      expect(q('.details')).toBeNull();

      q<HTMLButtonElement>('.details-toggle')?.click();
      fixture.detectChanges();
      expect(q('.details .help-text')?.textContent).toContain('Full caches both reads and writes.');
    });

    it('keeps the flag and the default in the details, whatever the help is', () => {
      show({ ...cacheMode, Help: 'Only allow read-only access' });
      expect(component.hasDetails()).toBe(true);
      expect(q('[caption]')).toBeNull();
      expect(q('.meta')).toBeNull();

      q<HTMLButtonElement>('.details-toggle')?.click();
      fixture.detectChanges();
      expect(q('.details .meta code')?.textContent).toBe('--vfs-cache-mode');
      expect(q('.details .meta')?.textContent).toContain('shared.settingControl.default');
    });

    it('has no details for a short help when the flag is left out', () => {
      show({ ...cacheMode, Help: 'Cache mode' }, { showFlag: false });
      expect(component.hasDetails()).toBe(false);
      expect(q('.details-toggle')).toBeNull();
      componentRef.setInput('option', { ...cacheMode, Help: 'Cache mode\nMore' });
      fixture.detectChanges();
      expect(component.hasDetails()).toBe(true);
    });

    it('opens the details when the search matches the flag only, and marks it', () => {
      show({ ...cacheMode, Help: 'Cache mode' }, { highlight: '--vfs-cache=full' });
      expect(component.detailsOpen()).toBe(true);
      expect(q('.details .meta mark')?.textContent).toBe('vfs-cache');
      expect(q('.title mark')).toBeNull();
      // The words of a flag are not the words of the title or the help.
      expect(q('.subtitle mark')).toBeNull();
    });

    it('opens the details when the search matches only the rest of the help, and marks it', () => {
      show(cacheMode, { highlight: 'caches both' });
      expect(component.detailsOpen()).toBe(true);
      expect(
        Array.from(fixture.nativeElement.querySelectorAll('.details .help-text mark')).map(
          mark => (mark as HTMLElement).textContent
        )
      ).toEqual(['caches', 'both']);
    });

    it('closes the details it opened when the search ends, and leaves one the user opened', () => {
      show(cacheMode, { highlight: 'caches both' });
      expect(component.detailsOpen()).toBe(true);
      componentRef.setInput('highlight', '');
      fixture.detectChanges();
      expect(component.detailsOpen()).toBe(false);

      component.detailsOpen.set(true);
      componentRef.setInput('highlight', 'cache');
      fixture.detectChanges();
      componentRef.setInput('highlight', '');
      fixture.detectChanges();
      expect(component.detailsOpen()).toBe(true);
    });

    it('leaves the details closed when the search matches what is shown anyway', () => {
      show(cacheMode, { highlight: 'cache mode' });
      expect(component.detailsOpen()).toBe(false);
    });

    it.each([
      ['bool', 'inline'],
      ['int', 'compact'],
      ['Time', 'block'],
      ['Duration', 'field'],
      ['string', 'block'],
      ['[]string', 'block'],
    ] as const)('seats the control of a %s option %s', (Type, layout) => {
      show({ ...cacheMode, Name: 'thing', Type, Help: '' });
      expect(component.rowLayout()).toBe(layout);
    });

    it('seats a choice from a list beside the text', () => {
      show({ ...cacheMode, Examples: [{ Value: 'off', Help: '' }] });
      expect(component.rowLayout()).toBe('field');
    });

    it('names the controls after the title and shows a reset only for a changed value', () => {
      show({ ...cacheMode, Name: 'attr_timeout', Type: 'Duration', DefaultStr: '1s', Help: '' });
      expect(q('input')?.getAttribute('aria-label')).toBe(q('.title')?.textContent?.trim());
      expect(q('.reset')).toBeNull();
      component.control()?.setValue('5s');
      fixture.detectChanges();
      expect(q('.reset')).not.toBeNull();
      q<HTMLButtonElement>('.reset')?.click();
      fixture.detectChanges();
      expect(component.control()?.value).toBe('1s');
      expect(q('.reset')).toBeNull();
    });

    it('shows an error only once the user has touched the field', () => {
      show({ ...cacheMode, Name: 'min_age', Type: 'Duration', DefaultStr: '0s', Help: '' });
      component.control()?.setValue('not-a-duration');
      fixture.detectChanges();
      expect(q('.error')).toBeNull();
      component.control()?.markAsTouched();
      fixture.detectChanges();
      expect(q('.error')).not.toBeNull();
    });

    it('switches an on/off option when its text is clicked, and reports it', () => {
      show({ ...cacheMode, Name: 'read_only', Type: 'bool', DefaultStr: 'false', Help: '' });
      const committed = vi.fn();
      component.valueCommit.subscribe(committed);
      q('.text')?.click();
      fixture.detectChanges();
      expect(component.control()?.value).toBe(true);
      expect(committed).toHaveBeenCalledTimes(1);
      q('.text')?.click();
      expect(component.control()?.value).toBe(false);
    });

    it('does not switch a disabled option', () => {
      show({ ...cacheMode, Name: 'read_only', Type: 'bool', DefaultStr: 'false', Help: '' });
      component.setDisabledState(true);
      q('.text')?.click();
      expect(component.control()?.value).toBe(false);
    });

    it('gives an unsigned number a minimum of zero and a float its decimals', () => {
      show({ ...cacheMode, Name: 'transfers', Type: 'uint32', DefaultStr: '4', Help: '' });
      expect(component.numericMin()).toBe(0);
      expect(component.isFloatOption()).toBe(false);
      show({ ...cacheMode, Name: 'ratio', Type: 'float32', DefaultStr: '1', Help: '' });
      expect(component.numericMin()).toBeUndefined();
      expect(component.isFloatOption()).toBe(true);
    });

    it('offers all three states of a tristate', () => {
      show({ ...cacheMode, Name: 'fast_list', Type: 'Tristate', DefaultStr: 'unset', Help: '' });
      expect(component.controlType()).toBe('tristate');
      expect(fixture.nativeElement.querySelectorAll('mat-button-toggle').length).toBe(3);
    });
  });

  describe('summarizeHelp', () => {
    it('splits at the first line, on real and written line breaks', () => {
      expect(summarizeHelp('One\nTwo\nThree')).toEqual({ summary: 'One', rest: 'Two\nThree' });
      expect(summarizeHelp('One\\nTwo')).toEqual({ summary: 'One', rest: 'Two' });
      expect(summarizeHelp('  Just one  ')).toEqual({ summary: 'Just one', rest: '' });
      expect(summarizeHelp('')).toEqual({ summary: '', rest: '' });
    });

    it('keeps the markdown of both parts, for the row and the details to turn into text', () => {
      expect(
        summarizeHelp('Get it from [the site](https://rclone.org) or `rclone config`\nMore')
      ).toEqual({
        summary: 'Get it from [the site](https://rclone.org) or `rclone config`',
        rest: 'More',
      });
    });
  });
});
