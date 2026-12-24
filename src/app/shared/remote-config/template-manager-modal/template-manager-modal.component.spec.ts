import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { By } from '@angular/platform-browser';

import {
  TemplateManagerModalComponent,
  TemplateManagerModalData,
} from './template-manager-modal.component';
import { FlagConfigService } from 'src/app/services/remote/flag-config.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { RemotePresetsService } from 'src/app/services/remote/remote-presets';
import { UserTemplateService } from 'src/app/services/remote/user-template.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { UserPresetTemplate } from '@app/types';
import {
  TemplateEditorComponent,
  templateSection,
} from '../template-editor/template-editor.component';

const FAST_S3: UserPresetTemplate = {
  id: 'tpl-1',
  name: 'Fast S3',
  description: 'Optimized S3 transfer settings',
  values: { vfs: { dir_cache_time: '1h' }, backend: { transfers: 8 } },
};
const PHOTOS: UserPresetTemplate = {
  id: 'tpl-2',
  name: 'Photo backup',
  values: { copy: { no_traverse: true } },
};

describe('TemplateManagerModalComponent', () => {
  let fixture: ComponentFixture<TemplateManagerModalComponent>;
  let component: TemplateManagerModalComponent;
  const dialogRef = { close: vi.fn() };
  const confirmModal = vi.fn();
  const openQuickRunEditor = vi.fn();
  const openRemoteConfig = vi.fn();
  const drive = { name: 'drive', type: 'drive' };
  const templates = signal<UserPresetTemplate[]>([]);
  const service = {
    userTemplates: templates,
    saveTemplate: vi.fn(),
    updateTemplate: vi.fn(),
    deleteTemplate: vi.fn(),
  };

  function create(data: TemplateManagerModalData): void {
    TestBed.configureTestingModule({
      imports: [TemplateManagerModalComponent],
      providers: [
        provideTranslateService(),
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: NotificationService, useValue: { confirmModal, showError: vi.fn() } },
        {
          provide: FlagConfigService,
          useValue: {
            loadConfigFields: vi.fn().mockResolvedValue({}),
            loadServeFlagFields: vi.fn().mockResolvedValue([]),
          },
        },
        {
          provide: RemoteManagementService,
          useValue: {
            getRemoteTypes: vi.fn().mockResolvedValue([]),
            getRemoteConfigFields: vi.fn().mockResolvedValue([]),
          },
        },
        {
          provide: RemotePresetsService,
          useValue: {
            getBuiltInTemplates: (): unknown[] => [
              { key: 'recommended', values: { vfs: { vfs_cache_mode: 'full' }, remote: {} } },
              { key: 'objectStorage', remoteType: 's3', values: { remote: { chunk_size: '32M' } } },
            ],
          },
        },
        { provide: ModalService, useValue: { openQuickRunEditor, openRemoteConfig } },
        {
          provide: RemoteFacadeService,
          useValue: {
            orderedVisibleRemotes: signal([drive]),
            remoteSettings: signal({ drive: { syncConfigs: { 'Photo backup': {} } } }),
          },
        },
        { provide: UserTemplateService, useValue: service },
      ],
    });
    fixture = TestBed.createComponent(TemplateManagerModalComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    templates.set([FAST_S3, PHOTOS]);
  });

  it('opens on the list in manage mode', () => {
    create({ mode: 'manage' });
    expect(component.editing()).toBeNull();
    expect(component.visibleCards().map(card => card.template.id)).toEqual([
      'tpl-1',
      'tpl-2',
      'builtin:recommended',
      'builtin:objectStorage',
    ]);
  });

  it('lists the user templates and the built-in ones in groups of their own', () => {
    create({ mode: 'manage' });
    expect(component.groups().map(group => [group.key, group.cards.length])).toEqual([
      ['mine', 2],
      ['builtIn', 2],
    ]);
    const [recommended] = component.groups()[1].cards;
    expect(recommended.builtIn).toBe(true);
    expect(recommended.template.values).toEqual({ vfs: { vfs_cache_mode: 'full' } });
  });

  it('keeps the heading of the user templates while there are none', () => {
    templates.set([]);
    create({ mode: 'manage' });
    expect(component.groups().map(group => [group.key, group.cards.length])).toEqual([
      ['mine', 0],
      ['builtIn', 2],
    ]);
    component.query.set('zzz');
    expect(component.groups()).toEqual([]);
  });

  it('edits a built-in template only as a new template made from a copy', () => {
    create({ mode: 'manage' });
    const [recommended] = component.groups()[1].cards;
    component.edit(recommended.template);
    expect(component.editing()?.id).toBeUndefined();
    expect(component.editing()?.draft.values).toEqual({ vfs: { vfs_cache_mode: 'full' } });
    expect(component.editing()?.draft.name).toBe('templates.builtIn.recommended');
    component.onSaved({ name: 'Mine', values: { vfs: { vfs_cache_mode: 'full' } } });
    expect(service.saveTemplate).toHaveBeenCalled();
    expect(service.updateTemplate).not.toHaveBeenCalled();
  });

  it('counts the options of each section, in category order', () => {
    create({ mode: 'manage' });
    const [card] = component.visibleCards();
    expect(card.sections.map(section => [section.key, section.count])).toEqual([
      ['vfs', 1],
      ['backend', 1],
    ]);
    expect(card.look.icon).toBe(templateSection('vfs').icon);
  });

  it('lists the options of a section as name = value lines for the pill title', () => {
    templates.set([
      {
        id: 'tpl-3',
        name: 'Mixed',
        values: { vfs: { dir_cache_time: '1h', read_only: false, x: { a: 1 } } },
      },
    ]);
    create({ mode: 'manage' });
    const [card] = component.visibleCards();
    expect(card.sections[0].details).toBe('dir_cache_time = 1h\nread_only = false\nx = {"a":1}');
  });

  it('does not show passwords and keys in the pill title', () => {
    templates.set([
      {
        id: 'tpl-4',
        name: 'Secret',
        values: { remote: { pass: 'obscured', client_secret: 'x', region: 'eu' } },
      },
    ]);
    create({ mode: 'manage' });
    const [card] = component.visibleCards();
    expect(card.sections[0].details).toBe('pass = •••\nclient_secret = •••\nregion = eu');
  });

  it('offers only the categories some template uses as filters', () => {
    create({ mode: 'manage' });
    expect(component.categories().map(category => category.key)).toEqual([
      'copy',
      'vfs',
      'backend',
      'remote',
    ]);
  });

  it('narrows the list by category and by search text', () => {
    create({ mode: 'manage' });
    component.toggleFilter('copy');
    expect(component.visibleCards().map(card => card.template.id)).toEqual(['tpl-2']);
    component.toggleFilter('copy');
    expect(component.visibleCards()).toHaveLength(4);
    component.query.set('fast s3');
    expect(component.visibleCards().map(card => card.template.id)).toEqual(['tpl-1']);
  });

  it('applies no template and offers no saving without an editor behind it', () => {
    create({ mode: 'manage' });
    expect(component.inContext).toBe(false);
  });

  describe('opened from an editor', () => {
    const data: TemplateManagerModalData = {
      mode: 'manage',
      currentValues: { vfs: { dir_cache_time: '30m' }, filter: {} },
      applicableCategories: ['vfs', 'filter'],
    };

    it('saves the editor values as a template, without the empty sections', () => {
      create(data);
      expect(component.inContext).toBe(true);
      component.saveCurrent();
      expect(component.editing()).toEqual({
        draft: { name: '', values: { vfs: { dir_cache_time: '30m' } } },
        fromCurrent: true,
      });
    });

    it('names the sections a template can fill', () => {
      create({ ...data, applicableCategories: ['copy', 'filter'] });
      expect(component.sectionNames()).toBe(
        'modals.remoteConfig.steps.copy, modals.remoteConfig.steps.filter'
      );
    });

    it('hands the picked template to the editor and closes', () => {
      create(data);
      component.apply(FAST_S3);
      expect(dialogRef.close).toHaveBeenCalledWith({ template: FAST_S3 });
    });

    it('applies only a template that has a section the editor has', () => {
      create({ ...data, applicableCategories: ['copy'] });
      const [fast, photos] = component.visibleCards();
      expect(fast.canApply).toBe(false);
      expect(fast.sections.every(section => !section.applicable)).toBe(true);
      expect(photos.canApply).toBe(true);
    });
  });

  it('opens an empty editor in new mode', () => {
    create({ mode: 'new' });
    expect(component.editing()).toEqual({
      draft: { name: '', values: {} },
      fromCurrent: false,
    });
  });

  it('creates a template from a new draft and returns to the list', () => {
    create({ mode: 'new' });
    const draft = { name: 'Mine', values: { vfs: { dir_cache_time: '1h' } } };
    component.onSaved(draft);
    expect(service.saveTemplate).toHaveBeenCalledWith(draft);
    expect(service.updateTemplate).not.toHaveBeenCalled();
    expect(component.editing()).toBeNull();
  });

  it('updates the template that is being edited', () => {
    create({ mode: 'manage' });
    component.edit(FAST_S3);
    expect(component.editing()?.id).toBe('tpl-1');
    component.onSaved({ name: 'Faster S3', values: FAST_S3.values });
    expect(service.updateTemplate).toHaveBeenCalledWith({
      id: 'tpl-1',
      name: 'Faster S3',
      values: FAST_S3.values,
    });
  });

  it('edits a copy, not the saved template', () => {
    create({ mode: 'manage' });
    component.edit(FAST_S3);
    const draft = component.editing()?.draft;
    if (draft?.values.vfs) draft.values.vfs['dir_cache_time'] = '2h';
    expect(FAST_S3.values.vfs).toEqual({ dir_cache_time: '1h' });
  });

  it('duplicates a template under a copy name', () => {
    create({ mode: 'manage' });
    component.duplicate(FAST_S3);
    expect(service.saveTemplate).toHaveBeenCalledWith({
      name: 'templates.copyName',
      description: FAST_S3.description,
      values: FAST_S3.values,
    });
  });

  it('deletes only after the user confirms', async () => {
    create({ mode: 'manage' });
    confirmModal.mockResolvedValueOnce(false);
    await component.remove(FAST_S3);
    expect(service.deleteTemplate).not.toHaveBeenCalled();
    confirmModal.mockResolvedValueOnce(true);
    await component.remove(FAST_S3);
    expect(service.deleteTemplate).toHaveBeenCalledWith('tpl-1');
  });

  it('asks before giving up edits that were not saved', async () => {
    create({ mode: 'new' });
    const name = fixture.debugElement.query(By.directive(TemplateEditorComponent)).componentInstance
      .meta.controls.name;
    name.setValue('Mine');
    name.markAsDirty();
    confirmModal.mockResolvedValueOnce(false);
    await component.back();
    expect(component.editing()).not.toBeNull();
    await component.onClose();
    expect(dialogRef.close).not.toHaveBeenCalled();
    confirmModal.mockResolvedValueOnce(true);
    await component.back();
    expect(component.editing()).toBeNull();
  });

  it('opens a Quick Run of the template with its first operation', () => {
    create({ mode: 'manage' });
    component.createQuickRun(PHOTOS);
    expect(dialogRef.close).toHaveBeenCalled();
    expect(openQuickRunEditor).toHaveBeenCalledWith({ initialOpType: 'copy', template: PHOTOS });
  });

  it('opens the profile editor of the chosen remote on a new profile made of the template', () => {
    create({ mode: 'manage' });
    expect(component.canAddProfile(PHOTOS)).toBe(true);
    component.addProfile(PHOTOS, drive as never);
    expect(dialogRef.close).toHaveBeenCalled();
    expect(openRemoteConfig).toHaveBeenCalledWith({
      remoteName: 'drive',
      remoteType: 'drive',
      editTarget: 'copy',
      targetProfile: 'Photo backup',
      initialProfile: {
        type: 'copy',
        name: 'Photo backup',
        settings: { copyConfigs: { 'Photo backup': { app: {}, rclone: { no_traverse: true } } } },
      },
    });
  });

  it('offers no profile for a template without an operation', () => {
    create({ mode: 'manage' });
    const onlyShared: UserPresetTemplate = { id: 'tpl-3', name: 'VFS', values: { vfs: { a: 1 } } };
    expect(component.canAddProfile(onlyShared)).toBe(false);
    component.addProfile(onlyShared, drive as never);
    expect(openRemoteConfig).not.toHaveBeenCalled();
  });

  it('opens a Quick Run as a sync when the template has no operation', () => {
    create({ mode: 'manage' });
    const onlyShared: UserPresetTemplate = { id: 'tpl-3', name: 'VFS', values: { vfs: { a: 1 } } };
    component.createQuickRun(onlyShared);
    expect(openQuickRunEditor).toHaveBeenCalledWith({
      initialOpType: 'sync',
      template: onlyShared,
    });
  });

  it('closes the dialog', async () => {
    create({ mode: 'manage' });
    await component.onClose();
    expect(dialogRef.close).toHaveBeenCalled();
  });

  it('opens on the search it was given', () => {
    create({ mode: 'manage', search: 'Photo' });
    expect(component.isSearchVisible()).toBe(true);
    expect(component.query()).toBe('Photo');
  });
});
