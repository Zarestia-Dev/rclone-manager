import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { MultiRenameModalComponent, MultiRenameData } from './multi-rename-modal.component';
import { PathService } from '../../../services/infrastructure/platform/path.service';
import { RemoteFileOperationsService } from '../../../services/remote/remote-file-operations.service';
import { NotificationService } from '../../../services/ui/notification.service';
import { FileBrowserItem, ExplorerRoot } from '@app/types';

describe('MultiRenameModalComponent', () => {
  let fixture: ComponentFixture<MultiRenameModalComponent>;
  let component: MultiRenameModalComponent;
  let dialogRefSpy: { close: ReturnType<typeof vi.fn> };
  let pathServiceSpy: {
    normalizeRemoteForRclone: ReturnType<typeof vi.fn>;
    normalizeExplorerRoot: ReturnType<typeof vi.fn>;
    getParentPath: ReturnType<typeof vi.fn>;
    joinPath: ReturnType<typeof vi.fn>;
  };
  let remoteOpsSpy: {
    rename: ReturnType<typeof vi.fn>;
    renameBatch: ReturnType<typeof vi.fn>;
  };
  let notificationServiceSpy: {
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
  };

  const mockRemote: ExplorerRoot = {
    name: 'my-remote',
    label: 'My Remote',
    type: 'drive',
    isLocal: false,
  };

  const mockItems: FileBrowserItem[] = [
    {
      entry: {
        ID: 'id-1',
        Path: 'photos/photo1.jpg',
        Name: 'photo1.jpg',
        Size: 1024,
        MimeType: 'image/jpeg',
        ModTime: '2025-01-01T00:00:00Z',
        IsDir: false,
      },
      meta: {
        remote: 'my-remote',
        isLocal: false,
      },
    },
    {
      entry: {
        ID: 'id-2',
        Path: 'photos/photo2.PNG',
        Name: 'photo2.PNG',
        Size: 2048,
        MimeType: 'image/png',
        ModTime: '2025-01-01T00:00:00Z',
        IsDir: false,
      },
      meta: {
        remote: 'my-remote',
        isLocal: false,
      },
    },
    {
      entry: {
        ID: 'id-3',
        Path: 'photos/vacation_folder',
        Name: 'vacation_folder',
        Size: -1,
        MimeType: 'inode/directory',
        ModTime: '2025-01-01T00:00:00Z',
        IsDir: true,
      },
      meta: {
        remote: 'my-remote',
        isLocal: false,
      },
    },
  ];

  const mockData: MultiRenameData = {
    items: mockItems,
    remote: mockRemote,
    existingNames: [],
  };

  beforeEach(async () => {
    dialogRefSpy = { close: vi.fn() };
    pathServiceSpy = {
      normalizeRemoteForRclone: vi.fn().mockReturnValue('my-remote:'),
      normalizeExplorerRoot: vi.fn().mockReturnValue('my-remote:'),
      getParentPath: vi.fn().mockReturnValue('photos'),
      joinPath: vi.fn().mockImplementation((parent, name) => `${parent}/${name}`),
    };
    remoteOpsSpy = {
      rename: vi.fn().mockResolvedValue({}),
      renameBatch: vi.fn().mockResolvedValue('job-123'),
    };
    notificationServiceSpy = {
      showSuccess: vi.fn(),
      showError: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [MultiRenameModalComponent],
      providers: [
        provideTranslateService(),
        { provide: MatDialogRef, useValue: dialogRefSpy },
        {
          provide: MAT_DIALOG_DATA,
          useValue: { ...mockData, items: structuredClone(mockItems), existingNames: [] },
        },
        { provide: PathService, useValue: pathServiceSpy },
        { provide: RemoteFileOperationsService, useValue: remoteOpsSpy },
        { provide: NotificationService, useValue: notificationServiceSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(MultiRenameModalComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should initialize with default values and preview matching original names', () => {
    expect(component.mode()).toBe('template');
    expect(component.form.controls.targetScope.value).toBe('all');
    expect(component.form.controls.caseTransform.value).toBe('none');
    expect(component.form.controls.preserveExtension.value).toBe(true);

    const previews = component.previewItems();
    expect(previews.length).toBe(3);
    expect(previews[0].newName).toBe('photo1.jpg');
    expect(previews[1].newName).toBe('photo2.PNG');
    expect(previews[2].newName).toBe('vacation_folder');
    expect(component.hasChanges()).toBe(false);
    expect(component.hasErrors()).toBe(false);
  });

  it('should format names with template, prefix, suffix, and counter', () => {
    component.form.patchValue({
      template: 'item_[Counter]',
      counterStart: 1,
      counterStep: 1,
      counterPadding: 3,
      prefix: 'IMG_',
      suffix: '_raw',
    });

    const previews = component.previewItems();
    expect(previews[0].newName).toBe('IMG_item_001_raw.jpg');
    expect(previews[1].newName).toBe('IMG_item_002_raw.PNG');
    expect(previews[2].newName).toBe('IMG_item_003_raw');
    expect(component.hasChanges()).toBe(true);
    expect(component.changedCount()).toBe(3);
  });

  it('should format names with [ModDate] placeholder', () => {
    component.form.patchValue({
      template: 'item_[ModDate]',
    });

    const previews = component.previewItems();
    expect(previews[0].newName).toBe('item_2025-01-01.jpg');
    expect(previews[1].newName).toBe('item_2025-01-01.PNG');
    expect(previews[2].newName).toBe('item_2025-01-01');
  });

  it('should filter targets based on targetScope', () => {
    // 1. Files only
    component.form.patchValue({
      targetScope: 'files',
      template: 'file_[Counter]',
    });

    let previews = component.previewItems();
    expect(previews[0].newName).toBe('file_01.jpg');
    expect(previews[1].newName).toBe('file_02.PNG');
    expect(previews[2].newName).toBe('vacation_folder'); // Unchanged directory
    expect(component.changedCount()).toBe(2);
    expect(component.unchangedCount()).toBe(1);

    // 2. Folders only
    component.form.patchValue({
      targetScope: 'folders',
      template: 'folder_[Counter]',
    });

    previews = component.previewItems();
    expect(previews[0].newName).toBe('photo1.jpg'); // Unchanged file
    expect(previews[1].newName).toBe('photo2.PNG'); // Unchanged file
    expect(previews[2].newName).toBe('folder_01'); // Renamed directory
    expect(component.changedCount()).toBe(1);
    expect(component.unchangedCount()).toBe(2);
  });

  it('should apply case conversions correctly', () => {
    component.form.patchValue({
      caseTransform: 'uppercase',
    });

    let previews = component.previewItems();
    expect(previews[0].newName).toBe('PHOTO1.jpg'); // Extension preserved in lowercase
    expect(previews[1].newName).toBe('PHOTO2.PNG');
    expect(previews[2].newName).toBe('VACATION_FOLDER');

    component.form.patchValue({
      caseTransform: 'lowercase',
    });

    previews = component.previewItems();
    expect(previews[0].newName).toBe('photo1.jpg');
    expect(previews[1].newName).toBe('photo2.PNG');
    expect(previews[2].newName).toBe('vacation_folder');

    component.form.patchValue({
      template: 'my vacation folder',
      caseTransform: 'titlecase',
    });

    previews = component.previewItems();
    expect(previews[2].newName).toBe('My Vacation Folder');
  });

  it('should replace text in find and replace mode (standard and regex)', () => {
    component.setMode('replace');

    // Standard literal replace
    component.form.patchValue({
      findText: 'photo',
      replaceWith: 'image_',
    });

    let previews = component.previewItems();
    expect(previews[0].newName).toBe('image_1.jpg');
    expect(previews[1].newName).toBe('image_2.PNG');
    expect(previews[2].newName).toBe('vacation_folder');

    // Regex replace
    component.form.patchValue({
      findText: '(\\d+)',
      replaceWith: '00$1',
      useRegex: true,
    });

    previews = component.previewItems();
    expect(previews[0].newName).toBe('photo001.jpg');
    expect(previews[1].newName).toBe('photo002.PNG');
  });

  it('should detect invalid regex and expose regexError', () => {
    component.setMode('replace');
    component.form.patchValue({
      findText: '[unclosed',
      useRegex: true,
    });

    expect(component.regexError()).toBeTruthy();
    expect(component.hasErrors()).toBe(true);
  });

  it('should detect illegal filename characters and flag errors', () => {
    component.form.patchValue({
      template: 'invalid:name*?',
    });

    const previews = component.previewItems();
    expect(previews[0].hasError).toBe(true);
    expect(component.hasErrors()).toBe(true);
  });

  it('should detect duplicate names and flag errors', () => {
    component.form.patchValue({
      template: 'same_name',
    });

    component.previewItems();
    // photo1.jpg -> same_name.jpg
    // photo2.PNG -> same_name.PNG
    // vacation_folder -> same_name
    expect(component.hasErrors()).toBe(false);

    // Make both files conflict
    component.form.patchValue({
      template: 'same_name',
      preserveExtension: false,
    });

    expect(component.hasErrors()).toBe(true);
    expect(component.conflictCount()).toBeGreaterThan(0);
  });

  it('should execute batch rename and dismiss on confirm', async () => {
    component.form.patchValue({
      template: 'renamed_[Counter]',
    });

    await component.onConfirm();

    expect(remoteOpsSpy.renameBatch).toHaveBeenCalledTimes(1);
    expect(remoteOpsSpy.renameBatch).toHaveBeenCalledWith(
      [
        {
          remote: 'my-remote:',
          srcPath: 'photos/photo1.jpg',
          dstPath: 'photos/renamed_01.jpg',
          isDir: false,
        },
        {
          remote: 'my-remote:',
          srcPath: 'photos/photo2.PNG',
          dstPath: 'photos/renamed_02.PNG',
          isDir: false,
        },
        {
          remote: 'my-remote:',
          srcPath: 'photos/vacation_folder',
          dstPath: 'photos/renamed_03',
          isDir: true,
        },
      ],
      'filemanager'
    );
    expect(notificationServiceSpy.showSuccess).not.toHaveBeenCalled();
    expect(dialogRefSpy.close).toHaveBeenCalledWith(true);
  });

  it('should handle rename error and notify user', async () => {
    remoteOpsSpy.renameBatch.mockRejectedValueOnce(new Error('Batch failed'));

    component.form.patchValue({
      template: 'renamed_[Counter]',
    });

    await component.onConfirm();

    expect(notificationServiceSpy.showError).toHaveBeenCalled();
    expect(component.isSaving()).toBe(false);
    expect(dialogRefSpy.close).not.toHaveBeenCalled();
  });

  it('shows the translated backend error a Tauri command rejected with', async () => {
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', {
      backendErrors: { test: { denied: 'Access to {{path}} denied' } },
      nautilus: { errors: { renameManyFailed: 'Rename failed: {{error}}' } },
    });
    translate.use('en');
    // Tauri rejects with the Rust error string itself, here a localized key.
    remoteOpsSpy.renameBatch.mockRejectedValueOnce(
      JSON.stringify({ key: 'backendErrors.test.denied', params: { path: 'photos' } })
    );
    component.form.patchValue({ template: 'renamed_[Counter]' });

    await component.onConfirm();

    expect(notificationServiceSpy.showError).toHaveBeenCalledExactlyOnceWith(
      'Rename failed: Access to photos denied'
    );
  });

  it('should flip a switch from the row text', () => {
    expect(component.form.controls.useRegex.value).toBe(false);
    component.flip('useRegex');
    expect(component.form.controls.useRegex.value).toBe(true);
    component.flip('useRegex');
    expect(component.form.controls.useRegex.value).toBe(false);
    component.flip('preserveExtension');
    expect(component.form.controls.preserveExtension.value).toBe(false);
  });

  it('should start with the options folded and offer every template placeholder the preview knows', () => {
    expect(component.optionsOpen()).toBe(false);
    const tokens = component.placeholders.map(p => p.token);
    expect(tokens).toEqual([
      '[Original file name]',
      '[Counter]',
      '[Date]',
      '[ModDate]',
      '[Extension]',
    ]);
    component.form.patchValue({ template: '[Counter]' });
    expect(component.showCounterConfig()).toBe(true);
  });

  it('should cut the template at the placeholders so the field can mark them', () => {
    component.form.patchValue({ template: 'Trip - [Counter][Extension] [Unknown]' });
    expect(component.templateSegments()).toEqual([
      { text: 'Trip - ', token: false },
      { text: '[Counter]', token: true },
      { text: '[Extension]', token: true },
      { text: ' ', token: false },
      { text: '[Unknown]', token: false },
    ]);
    expect([...component.usedTokens()]).toEqual(['[Counter]', '[Extension]']);

    component.form.patchValue({ template: '' });
    expect(component.templateSegments()).toEqual([]);
    expect(component.showCounterConfig()).toBe(false);
  });

  describe('names that are already taken', () => {
    const file = (name: string): FileBrowserItem => ({
      entry: {
        ID: name,
        Path: `photos/${name}`,
        Name: name,
        Size: 1,
        MimeType: '',
        ModTime: '',
        IsDir: false,
      },
      meta: { remote: 'my-remote', isLocal: false },
    });
    const select = (...names: string[]): void => {
      component.data.items.splice(0, component.data.items.length, ...names.map(file));
      component.form.patchValue({ template: '[Original file name]' });
    };
    const counter = (counterStart: number, counterStep = 1): void =>
      component.form.patchValue({ template: '[Counter]', counterStart, counterStep });

    it('refuses a name that an unselected entry already has, whatever its case', () => {
      component.data.existingNames.splice(0, 1, 'Taken.jpg');
      component.form.patchValue({ template: 'taken', preserveExtension: true });
      const [first, second] = component.previewItems();
      expect(first.hasError).toBe(true);
      expect(second.hasError).toBe(false);
      expect(component.hasErrors()).toBe(true);
    });

    it('refuses a name that another selected entry keeps', () => {
      select('a.txt', 'b.txt');
      component.setMode('replace');
      // a.txt would become b.txt, which the second file keeps.
      component.form.patchValue({ findText: 'a', replaceWith: 'b' });
      expect(component.previewItems().map(p => p.hasError)).toEqual([true, true]);
    });

    it('runs a shift of names from the end, so no rename replaces a name still in use', async () => {
      select('1.txt', '2.txt', '3.txt');
      counter(2);
      component.form.patchValue({ counterPadding: 1 });
      expect(component.previewItems().map(p => p.newName)).toEqual(['2.txt', '3.txt', '4.txt']);
      expect(component.hasErrors()).toBe(false);

      await component.onConfirm();
      const sent = remoteOpsSpy.renameBatch.mock.calls[0][0];
      expect(sent.map((r: { srcPath: string }) => r.srcPath)).toEqual([
        'photos/3.txt',
        'photos/2.txt',
        'photos/1.txt',
      ]);
    });

    it('refuses a swap, which no order of moves can do', () => {
      select('1.txt', '2.txt');
      counter(2, -1);
      component.form.patchValue({ counterPadding: 1 });
      expect(component.previewItems().map(p => p.newName)).toEqual(['2.txt', '1.txt']);
      expect(component.previewItems().every(p => p.hasError)).toBe(true);
      expect(component.hasErrors()).toBe(true);
    });
  });

  describe('names', () => {
    it('capitalises each word, also after letters that are not ASCII', () => {
      component.form.patchValue({ template: 'çay saati', caseTransform: 'titlecase' });
      expect(component.previewItems()[0].newName).toBe('Çay Saati.jpg');
      component.form.patchValue({ template: "it's öğle", caseTransform: 'titlecase' });
      expect(component.previewItems()[0].newName).toBe("It's Öğle.jpg");
    });

    it('inserts a replacement text as typed unless it is a pattern', () => {
      component.setMode('replace');
      component.form.patchValue({ findText: 'photo', replaceWith: '$&-$1', useRegex: false });
      expect(component.previewItems()[0].newName).toBe('$&-$11.jpg');
      component.form.patchValue({ findText: '(photo)', replaceWith: '$1-x', useRegex: true });
      expect(component.previewItems()[0].newName).toBe('photo-x1.jpg');
    });

    it('resolves placeholders in one pass and leaves other brackets alone', () => {
      component.data.items[0].entry.Name = '[Counter].jpg';
      component.form.patchValue({ template: '[Original file name] [Other] [Date]' });
      const name = component.previewItems()[0].newName;
      expect(name).toMatch(/^\[Counter\] \[Other\] \d{4}-\d{2}-\d{2}\.jpg$/);
    });
  });
});
