import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';

import { TemplateDraft, TemplateEditorComponent, templateLook } from './template-editor.component';
import { FlagConfigService } from 'src/app/services/remote/flag-config.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { RcConfigOption } from '@app/types';
import { ImportResult } from 'src/app/services/remote/cli-flag-mapper.service';

const field = (Name: string, Default: unknown = ''): RcConfigOption =>
  ({
    Name,
    FieldName: Name,
    Help: '',
    Default,
    DefaultStr: String(Default),
    Value: null,
    Type: 'string',
    Advanced: false,
  }) as RcConfigOption;

describe('TemplateEditorComponent', () => {
  let fixture: ComponentFixture<TemplateEditorComponent>;
  let component: TemplateEditorComponent;
  const loadConfigFields = vi.fn();
  const loadServeFlagFields = vi.fn();
  const getRemoteTypes = vi.fn();
  const getRemoteConfigFields = vi.fn();
  const showSuccess = vi.fn();

  async function create(draft: TemplateDraft, isNew = false): Promise<void> {
    fixture = TestBed.createComponent(TemplateEditorComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('draft', draft);
    fixture.componentRef.setInput('isNew', isNew);
    fixture.detectChanges();
    await vi.waitFor(() => expect(Object.keys(component.flagFields()).length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(component.isLoading()).toBe(false));
    fixture.detectChanges();
  }

  beforeEach(() => {
    vi.resetAllMocks();
    loadConfigFields.mockResolvedValue({
      vfs: [field('dir_cache_time', '5m0s'), field('vfs_cache_mode', 'off')],
      mount: [field('allow_other', false)],
    });
    loadServeFlagFields.mockResolvedValue([field('type'), field('addr')]);
    getRemoteTypes.mockResolvedValue([{ name: 's3', description: 'Amazon S3', overview: null }]);
    getRemoteConfigFields.mockResolvedValue([field('region')]);
    TestBed.configureTestingModule({
      imports: [TemplateEditorComponent],
      providers: [
        provideTranslateService(),
        { provide: FlagConfigService, useValue: { loadConfigFields, loadServeFlagFields } },
        { provide: RemoteManagementService, useValue: { getRemoteTypes, getRemoteConfigFields } },
        { provide: NotificationService, useValue: { showError: vi.fn(), showSuccess } },
      ],
    });
  });

  it('counts the options a template changes and leaves out the defaults', async () => {
    await create({
      name: 'Media',
      values: {
        vfs: { dir_cache_time: '1h', vfs_cache_mode: 'off' },
        mount: { allow_other: true },
      },
    });
    expect(component.counts()['vfs']).toBe(1);
    expect(component.counts()['mount']).toBe(1);
    expect(component.total()).toBe(2);
  });

  it('stands for a template by its first section that has options', async () => {
    await create({
      name: 'Media',
      values: { vfs: { dir_cache_time: '1h' }, mount: { allow_other: true } },
    });
    expect(component.head().icon).toBe(templateLook(key => key === 'mount').icon);
    expect(component.summary().map(section => section.key)).toEqual(['mount', 'vfs']);
    expect(templateLook(() => false)).toEqual({ icon: 'bookmark', tone: 'dim' });
  });

  it('saves the trimmed name and only the sections that have options', async () => {
    await create({ name: '  Media ', description: ' ', values: { vfs: { dir_cache_time: '1h' } } });
    const saved = vi.fn();
    component.saved.subscribe(saved);
    component.save();
    expect(saved).toHaveBeenCalledWith({
      name: 'Media',
      description: undefined,
      values: { vfs: { dir_cache_time: '1h' } },
    });
  });

  it('cannot save without a name or without any option', async () => {
    await create({ name: '', values: { vfs: { dir_cache_time: '1h' } } }, true);
    expect(component.canSave()).toBe(false);
    component.meta.controls.name.setValue('Media');
    expect(component.canSave()).toBe(true);

    await create({ name: 'Empty', values: {} }, true);
    expect(component.canSave()).toBe(false);
  });

  it('keeps the remote values as they are while no provider is known', async () => {
    await create({ name: 'Remote', values: { remote: { endpoint: 'https://s3.example' } } });
    expect(component.counts()['remote']).toBe(1);
    const saved = vi.fn();
    component.saved.subscribe(saved);
    component.save();
    expect(saved).toHaveBeenCalledWith({
      name: 'Remote',
      description: undefined,
      values: { remote: { endpoint: 'https://s3.example' } },
      remoteType: undefined,
    });
  });

  it('loads the remote form of the provider the template was saved with', async () => {
    await create({
      name: 'Remote',
      remoteType: 's3',
      values: { remote: { region: 'eu-west-1' } },
    });
    await vi.waitFor(() => expect(component.remoteFields()).toHaveLength(1));
    expect(getRemoteConfigFields).toHaveBeenCalledWith('s3');
    expect(component.remoteForm.controls.type.value).toBe('s3');
    expect(component.remoteForm.get('region')?.value).toBe('eu-west-1');
    const saved = vi.fn();
    component.saved.subscribe(saved);
    component.save();
    expect(saved.mock.calls[0][0]).toMatchObject({
      remoteType: 's3',
      values: { remote: { region: 'eu-west-1' } },
    });
  });

  it('does not store the default serve protocol on its own', async () => {
    await create({
      name: 'Serve',
      values: { serve: { type: 'http' }, vfs: { dir_cache_time: '1h' } },
    });
    expect(component.counts()['serve']).toBeUndefined();
  });

  it('keeps a serve protocol that is not the default', async () => {
    loadServeFlagFields.mockResolvedValue([field('type'), field('addr')]);
    await create({ name: 'Serve', values: { serve: { type: 'webdav' } } });
    expect(loadServeFlagFields).toHaveBeenCalledWith('webdav');
    expect(component.counts()['serve']).toBe(1);
  });

  it('titles a new template by its purpose and a saved one by its name', async () => {
    await create({ name: 'Media', values: { vfs: { dir_cache_time: '1h' } } });
    expect(component.titleKey()).toBeNull();
    expect(component.name()).toBe('Media');
    await create({ name: '', values: {} }, true);
    expect(component.titleKey()).toBe('templates.newTitle');
  });

  it('is dirty only after something was changed', async () => {
    await create({ name: 'Media', values: { vfs: { dir_cache_time: '1h' } } });
    expect(component.isDirty()).toBe(false);
    component.meta.controls.name.setValue('Media 2');
    component.meta.controls.name.markAsDirty();
    expect(component.isDirty()).toBe(true);
  });

  describe('CLI import', () => {
    const imported = (
      classified: { fieldName: string; flagType: string; value: unknown }[],
      serveSubtype?: string
    ): ImportResult =>
      ({
        serveSubtype,
        classified: classified.map(({ fieldName, flagType, value }) => ({
          flag: { key: fieldName, raw: `--${fieldName}` },
          status: 'mapped',
          flagType,
          fieldName,
          coercedValue: value,
        })),
      }) as unknown as ImportResult;

    it('puts each imported option in its own section and marks the editor changed', async () => {
      await create({ name: 'Media', values: {} }, true);
      await component.onCliImportApply({
        result: imported([
          { fieldName: 'dir_cache_time', flagType: 'vfs', value: '1h' },
          { fieldName: 'allow_other', flagType: 'mount', value: true },
        ]),
      });
      expect(component.counts()['vfs']).toBe(1);
      expect(component.counts()['mount']).toBe(1);
      expect(component.isDirty()).toBe(true);
      expect(component.highlightedFields()).toEqual(new Set(['dir_cache_time', 'allow_other']));
      expect(component.tools.cliImportVisible()).toBe(false);
      expect(showSuccess).toHaveBeenCalled();
    });

    it('switches to the serve protocol of the command before filling the options', async () => {
      await create({ name: 'Serve', values: {} }, true);
      await component.onCliImportApply({
        result: imported([{ fieldName: 'addr', flagType: 'serve', value: ':8080' }], 'webdav'),
      });
      expect(loadServeFlagFields).toHaveBeenCalledWith('webdav');
      expect(component.form.get('serveConfig.options.addr')?.value).toBe(':8080');
    });
  });

  it('offers the obscure tool the password options of the section on show', async () => {
    loadConfigFields.mockResolvedValue({
      vfs: [field('dir_cache_time')],
      backend: [{ ...field('password'), IsPassword: true }],
    });
    await create({ name: 'Media', values: {} }, true);
    component.select('backend');
    expect(component.activeSensitiveFields().map(f => f.key)).toEqual(['password']);
    component.applyObscuredValue('password', 'obscured');
    expect(component.form.get('backendConfig.options.password')?.value).toBe('obscured');
    component.select('vfs');
    expect(component.activeSensitiveFields()).toEqual([]);
  });
});
