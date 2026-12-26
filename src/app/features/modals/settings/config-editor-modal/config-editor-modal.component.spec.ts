import { signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import type { EditorView } from 'codemirror';
import type { RcloneConfigFile } from '@app/types';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { BackendTranslationService } from 'src/app/services/i18n/backend-translation.service';
import { NotificationService } from 'src/app/services/ui/notification.service';
import { RemoteFacadeService } from 'src/app/services/facade/remote-facade.service';
import { WorkflowStorageService } from 'src/app/services/flow/workflow-storage.service';
import { RemoteUsageService, type RemoteUsage } from 'src/app/services/remote/remote-usage.service';
import { AppSettingsService } from 'src/app/services/settings/app-settings.service';
import { IconService } from 'src/app/services/ui/icon.service';
import { ModalService } from 'src/app/services/ui/modal.service';
import { Observable, of } from 'rxjs';
import { ConfigEditorModalComponent, type OutlineRow } from './config-editor-modal.component';

describe('ConfigEditorModalComponent', () => {
  let fixture: ComponentFixture<ConfigEditorModalComponent>;
  let component: ConfigEditorModalComponent;
  const mascotShown = signal(true);
  const dialogRef = { close: vi.fn() };
  const backend = {
    readConfigFile: vi.fn(),
    writeConfigFile: vi.fn(),
    activeBackend: signal('Local'),
  };
  const modals = {
    openBackend: vi.fn(() => ({ afterClosed: (): Observable<undefined> => of(undefined) })),
  };
  const notifications = { confirmModal: vi.fn(), showSuccess: vi.fn(), showError: vi.fn() };
  const empty: RemoteUsage = {
    mounts: [],
    serves: [],
    jobs: [],
    profiles: [],
    quickRuns: [],
    automations: [],
  };
  const usages = signal<Record<string, Partial<RemoteUsage>>>({});
  const workflows: Record<string, { id: string; name: string }[]> = {};
  const listWorkflows = vi.fn(async (names: string[]): Promise<Record<string, object[]>> =>
    Object.fromEntries(names.map(name => [name, workflows[name] ?? []]))
  );

  const plain: RcloneConfigFile = {
    path: '/home/user/.config/rclone/rclone.conf',
    encrypted: false,
    content: '[drive]\ntype = drive\n',
    revision: 'rev-1',
  };
  const locked: RcloneConfigFile = { ...plain, encrypted: true, content: null };

  async function create(file: RcloneConfigFile): Promise<void> {
    backend.readConfigFile.mockResolvedValue(file);
    fixture = TestBed.createComponent(ConfigEditorModalComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function editor(): EditorView {
    const view = component.codeEditor();
    if (!view) throw new Error('the editor is not open');
    return view;
  }

  /** The rows of the remotes in the text that something uses. */
  function used(): OutlineRow[] {
    return component.outline().filter(row => row.mark && !row.missing);
  }

  async function settle(): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
    TestBed.tick();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    usages.set({});
    mascotShown.set(true);
    localStorage.clear();
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    );
    for (const name of Object.keys(workflows)) delete workflows[name];
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        {
          provide: RemoteUsageService,
          useValue: { usage: (name: string): RemoteUsage => ({ ...empty, ...usages()[name] }) },
        },
        {
          provide: RemoteFacadeService,
          useValue: { getRemote: (): object => ({ type: 'drive' }) },
        },
        {
          provide: WorkflowStorageService,
          useValue: { listWorkflowsUsingRemotes: listWorkflows },
        },
        {
          provide: IconService,
          useValue: { getIconName: (type: string): string => `icon-${type}` },
        },
        { provide: AppSettingsService, useValue: { isMascotShown: mascotShown } },
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MatDialog, useValue: { openDialogs: [] } },
        { provide: BackendService, useValue: backend },
        { provide: ModalService, useValue: modals },
        { provide: NotificationService, useValue: notifications },
        {
          provide: BackendTranslationService,
          useValue: {
            translateBackendMessage: (error: unknown): string =>
              typeof error === 'string' ? error : String(error),
          },
        },
      ],
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('opens a plain file without asking for a password', async () => {
    await create(plain);

    expect(backend.readConfigFile).toHaveBeenCalledWith(undefined);
    expect(component.file()).toEqual(plain);
    expect(component.codeEditor()?.state.doc.toString()).toBe(plain.content);
    expect(component.dirty()).toBe(false);
  });

  it('keeps an encrypted file closed until its password is accepted', async () => {
    await create(locked);
    expect(component.codeEditor()).toBeNull();

    backend.readConfigFile.mockRejectedValueOnce('backendErrors.security.incorrectPassword');
    component.password = 'wrong';
    await component.unlock();
    expect(component.passwordError()).toBe('backendErrors.security.incorrectPassword');
    expect(component.password).toBe('wrong');
    expect(component.codeEditor()).toBeNull();

    backend.readConfigFile.mockResolvedValueOnce({ ...plain, encrypted: true });
    component.password = 'right';
    await component.unlock();
    await settle();
    expect(backend.readConfigFile).toHaveBeenLastCalledWith('right');
    expect(component.passwordError()).toBe('');
    expect(component.password).toBe('');
    expect(component.codeEditor()?.state.doc.toString()).toBe(plain.content);
  });

  it('saves the edited text from the revision it read, with the password it was opened with', async () => {
    await create(locked);
    backend.readConfigFile.mockResolvedValueOnce({ ...plain, encrypted: true });
    component.password = 'right';
    await component.unlock();
    await settle();

    const view = editor();
    view.dispatch({ changes: { from: view.state.doc.length, insert: '[b]\ntype = local\n' } });
    expect(component.dirty()).toBe(true);

    backend.writeConfigFile.mockResolvedValue('rev-2');
    await component.save();

    expect(backend.writeConfigFile).toHaveBeenCalledWith(
      '[drive]\ntype = drive\n[b]\ntype = local\n',
      'rev-1',
      'right'
    );
    expect(dialogRef.close).toHaveBeenCalledWith(true);
  });

  it('saves a file of \\r\\n line breaks with \\r\\n, and an undone edit leaves it unchanged', async () => {
    await create({ ...plain, content: '[drive]\r\ntype = drive\r\n' });
    const view = editor();
    view.dispatch({ changes: { from: 0, insert: 'x' } });
    view.dispatch({ changes: { from: 0, to: 1, insert: '' } });
    expect(component.dirty()).toBe(false);

    view.dispatch({ changes: { from: view.state.doc.length, insert: '[b]\ntype = local\n' } });
    backend.writeConfigFile.mockResolvedValue('rev-2');
    await component.save();

    expect(backend.writeConfigFile).toHaveBeenCalledWith(
      '[drive]\r\ntype = drive\r\n[b]\r\ntype = local\r\n',
      'rev-1',
      undefined
    );
  });

  it('keeps the edits and offers a refresh when the file changed on disk', async () => {
    await create(plain);
    const view = editor();
    view.dispatch({ changes: { from: 0, insert: '# note\n' } });

    backend.writeConfigFile.mockRejectedValue('backendErrors.configEditor.changedOnDisk');
    await component.save();

    expect(component.changedOnDisk()).toBe(true);
    expect(component.saveError()).toContain('changedOnDisk');
    expect(component.dirty()).toBe(true);
    expect(dialogRef.close).not.toHaveBeenCalled();
  });

  it('asks before throwing edits away and keeps them when the answer is no', async () => {
    await create(plain);
    editor().dispatch({ changes: { from: 0, insert: '# note\n' } });

    notifications.confirmModal.mockResolvedValueOnce(false);
    await component.close();
    expect(dialogRef.close).not.toHaveBeenCalled();

    notifications.confirmModal.mockResolvedValueOnce(true);
    await component.close();
    expect(dialogRef.close).toHaveBeenCalledWith();
  });

  it('closes without asking when nothing changed, and when an edit is undone', async () => {
    await create(plain);
    await component.close();
    expect(notifications.confirmModal).not.toHaveBeenCalled();
    expect(dialogRef.close).toHaveBeenCalled();

    const view = editor();
    view.dispatch({ changes: { from: 0, insert: 'x' } });
    expect(component.dirty()).toBe(true);
    view.dispatch({ changes: { from: 0, to: 1, insert: '' } });
    expect(component.dirty()).toBe(false);
  });

  it('shows the translated reason when the file cannot be read', async () => {
    backend.readConfigFile.mockRejectedValue('backendErrors.configEditor.readFailed');
    fixture = TestBed.createComponent(ConfigEditorModalComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component.loadError()).toBe('backendErrors.configEditor.readFailed');
    expect(component.file()).toBeNull();
    expect(component.loading()).toBe(false);
  });

  it('asks for the workflows of all remotes at once', async () => {
    await create({
      ...plain,
      content: '[a]\ntype = drive\n[b]\ntype = drive\n[a]\ntype = local\n',
    });

    expect(listWorkflows).toHaveBeenCalledTimes(1);
    expect(listWorkflows).toHaveBeenCalledWith(['a', 'b']);
  });

  it('shows a section that appears twice once for each', async () => {
    await create({ ...plain, content: '[a]\ntype = drive\n[a]\ntype = local\n' });
    expect(component.outline().map(row => row.name)).toEqual(['a', 'a']);
  });

  describe('a name used by more than one section', () => {
    const twice: RcloneConfigFile = {
      ...plain,
      content: '[a]\ntype = drive\n[b]\ntype = local\n[a]\ntype = alias\n',
    };

    it('lists it and warns above the editor', async () => {
      await create(twice);
      expect(component.duplicateRemotes()).toEqual(['a']);
      expect(fixture.nativeElement.querySelector('.editor-pane app-alert-banner')).not.toBeNull();
    });

    it('asks before saving it and keeps the file when the answer is no', async () => {
      await create(twice);
      editor().dispatch({ changes: { from: 0, insert: '# note\n' } });
      notifications.confirmModal.mockResolvedValueOnce(false);
      await component.save();

      expect(notifications.confirmModal).toHaveBeenCalledWith(
        'modals.configEditor.duplicateTitle',
        expect.stringContaining('a'),
        'common.save',
        'common.cancel',
        expect.anything()
      );
      expect(backend.writeConfigFile).not.toHaveBeenCalled();
    });

    it('saves after the answer yes, and a unique file asks nothing', async () => {
      await create(twice);
      editor().dispatch({ changes: { from: 0, insert: '# note\n' } });
      notifications.confirmModal.mockResolvedValueOnce(true);
      backend.writeConfigFile.mockResolvedValue('rev-2');
      await component.save();
      expect(backend.writeConfigFile).toHaveBeenCalledTimes(1);

      vi.clearAllMocks();
      await create(plain);
      editor().dispatch({ changes: { from: 0, insert: '# note\n' } });
      backend.writeConfigFile.mockResolvedValue('rev-3');
      await component.save();
      expect(notifications.confirmModal).not.toHaveBeenCalled();
    });
  });

  it('keeps the remote list while typing inside a section', async () => {
    await create(plain);
    const before = component.outline();
    editor().dispatch({ changes: { from: editor().state.doc.length, insert: '# note\n' } });
    await settle();
    expect(component.outline()).toBe(before);

    editor().dispatch({ changes: { from: 0, insert: '[b]\ntype = local\n' } });
    await settle();
    expect(component.outline().map(row => row.name)).toEqual(['b', 'drive']);
  });

  it('asks for the password again when the file was encrypted with another one meanwhile', async () => {
    await create(locked);
    backend.readConfigFile.mockResolvedValueOnce({ ...plain, encrypted: true });
    component.password = 'old';
    await component.unlock();
    await settle();

    backend.writeConfigFile.mockRejectedValue('backendErrors.configEditor.changedOnDisk');
    editor().dispatch({ changes: { from: 0, insert: '# edit\n' } });
    await component.save();
    expect(component.changedOnDisk()).toBe(true);

    backend.readConfigFile.mockRejectedValue('backendErrors.security.incorrectPassword');
    await component.load();
    await settle();

    expect(component.loadError()).toBe('');
    expect(component.passwordError()).toBe('backendErrors.security.incorrectPassword');
    expect(component.file()?.content).toBeNull();
    expect(fixture.nativeElement.querySelector('.unlock-card')).not.toBeNull();

    backend.readConfigFile.mockResolvedValue({ ...plain, encrypted: true, revision: 'rev-2' });
    component.password = 'new';
    await component.unlock();
    await settle();
    expect(backend.readConfigFile).toHaveBeenLastCalledWith('new');
    expect(component.codeEditor()?.state.doc.toString()).toBe(plain.content);
  });

  describe('security settings', () => {
    it('opens the backend on its Security tab and keeps the editor when the file is the same', async () => {
      await create(plain);
      await component.openSecurity();

      expect(modals.openBackend).toHaveBeenCalledWith({ securityOf: 'Local' });
      expect(backend.readConfigFile).toHaveBeenCalledTimes(2);
      expect(component.codeEditor()?.state.doc.toString()).toBe(plain.content);
    });

    it('reads the file again without the old password after it was encrypted there', async () => {
      await create(locked);
      backend.readConfigFile.mockResolvedValueOnce({ ...plain, encrypted: true });
      component.password = 'old';
      await component.unlock();
      await settle();

      backend.readConfigFile.mockResolvedValue({ ...locked, revision: 'rev-2' });
      await component.openSecurity();
      await settle();

      expect(backend.readConfigFile).toHaveBeenLastCalledWith(undefined);
      expect(component.file()?.content).toBeNull();
      expect(fixture.nativeElement.querySelector('.unlock-card')).not.toBeNull();
    });

    it('leaves unsaved edits alone; the save then finds the changed file', async () => {
      await create(plain);
      const view = editor();
      view.dispatch({ changes: { from: 0, insert: '# edit\n' } });
      await component.openSecurity();

      expect(backend.readConfigFile).toHaveBeenCalledTimes(1);
      expect(view.state.doc.toString()).toContain('# edit');
    });
  });

  it('slides the remote list away after a pick when it covers the editor', async () => {
    await create(plain);
    component.sidebarMode.set('over');
    component.isSidebarOpen.set(true);
    component.goToRemote('drive');
    expect(component.isSidebarOpen()).toBe(false);
  });

  describe('remotes in use', () => {
    const file: RcloneConfigFile = {
      ...plain,
      content: '[drive]\ntype = drive\n\n[nas]\ntype = sftp\n\n[old]\ntype = local\n',
    };
    const mount = { fs: 'drive:', mount_point: '/mnt/drive' } as never;

    it('copies a section as the editor has it now, and a remote name', async () => {
      const clipboard = vi.spyOn(TestBed.inject(Clipboard), 'copy').mockReturnValue(true);
      await create(file);
      await settle();
      const view = editor();
      view.dispatch({ changes: { from: view.state.doc.length, insert: '# unsaved\n' } });

      component.copySection('old');
      expect(clipboard).toHaveBeenLastCalledWith('[old]\ntype = local\n# unsaved');
      component.copy('nas');
      expect(clipboard).toHaveBeenLastCalledWith('nas');
      expect(notifications.showSuccess).toHaveBeenCalledTimes(2);

      clipboard.mockReturnValue(false);
      component.copy('nas');
      expect(notifications.showError).toHaveBeenCalledTimes(1);

      clipboard.mockClear();
      component.copySection('gone');
      expect(clipboard).not.toHaveBeenCalled();
    });

    describe('pasting from the clipboard', () => {
      function clipboardHolds(read: () => Promise<string>): void {
        Object.defineProperty(navigator, 'clipboard', {
          value: { readText: read },
          configurable: true,
        });
      }

      afterEach(() => {
        Reflect.deleteProperty(navigator, 'clipboard');
      });

      it('adds the sections after a blank line, shows them and lists the new remote', async () => {
        clipboardHolds(async () => '\uFEFF[new]\r\ntype = s3\r\n');
        await create(file);
        await settle();
        const view = editor();

        await component.pasteRemote();

        expect(view.state.doc.toString()).toBe(`${file.content}\n[new]\ntype = s3\n`);
        expect(view.state.doc.lineAt(view.state.selection.main.head).text).toBe('[new]');
        expect(component.outline().map(row => row.name)).toContain('new');
        expect(notifications.showError).not.toHaveBeenCalled();
      });

      it('keeps exactly one blank line, also after a text without a final newline or an empty one', async () => {
        clipboardHolds(async () => '[b]\nx = 1');
        await create(file);
        await settle();
        const view = editor();
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '[a]' } });
        await component.pasteRemote();
        expect(view.state.doc.toString()).toBe('[a]\n\n[b]\nx = 1\n');

        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '' } });
        await component.pasteRemote();
        expect(view.state.doc.toString()).toBe('[b]\nx = 1\n');
      });

      it('leaves the text alone and says why when the clipboard holds something else', async () => {
        clipboardHolds(async () => 'just some words');
        await create(file);
        await settle();
        const view = editor();

        await component.pasteRemote();

        expect(view.state.doc.toString()).toBe(file.content);
        expect(notifications.showError).toHaveBeenCalledWith('modals.configEditor.pasteInvalid');
      });

      it('says so when the clipboard cannot be read', async () => {
        clipboardHolds(async () => {
          throw new Error('denied');
        });
        await create(file);
        await settle();

        await component.pasteRemote();

        expect(editor().state.doc.toString()).toBe(file.content);
        expect(notifications.showError).toHaveBeenCalledWith(
          'modals.configEditor.clipboardUnreadable'
        );
      });
    });

    it('marks the remotes that run or keep something, running work first in its tone', async () => {
      usages.set({ drive: { mounts: [mount] }, nas: { quickRuns: [{ id: 'q' } as never] } });
      workflows['old'] = [{ id: 'w', name: 'Nightly' }];
      await create(file);
      await settle();
      // The workflows come from the backend, so the third remote joins a moment later.
      await settle();

      expect(used().map(r => [r.name, r.mark])).toEqual([
        ['drive', 'active'],
        ['nas', 'saved'],
        ['old', 'saved'],
      ]);
      expect(used()[0].usage).toContain('/mnt/drive');
      // Each mark explains itself: the running work is not listed under the saved items.
      expect(used()[0].saved).toBe('');
      expect(used()[1].usage).toBe('');
      expect(used()[1].saved).not.toBe('');
      const lines = [...fixture.nativeElement.querySelectorAll('.cm-line')] as HTMLElement[];
      const marked = lines.filter(line => /cm-remote-/.test(line.className));
      expect(
        marked.map(line => [line.textContent, line.className.match(/cm-remote-\w+/)?.[0]])
      ).toEqual([
        ['[drive]', 'cm-remote-active'],
        ['[nas]', 'cm-remote-saved'],
        ['[old]', 'cm-remote-saved'],
      ]);
      const rows = [...fixture.nativeElement.querySelectorAll('.outline-row')] as HTMLElement[];
      expect(rows.map(row => row.querySelectorAll('.row-marks .app-pill').length)).toEqual([
        1, 1, 1,
      ]);
    });

    it('lists nothing when no remote has work', async () => {
      await create(file);
      await settle();
      expect(used()).toEqual([]);
      // Every remote of the file is listed, none with a mark.
      expect(fixture.nativeElement.querySelectorAll('.outline-row').length).toBe(3);
      expect(fixture.nativeElement.querySelector('.row-marks .app-pill')).toBeNull();
    });

    it('keeps its rows when what they are built from changes without changing a row', async () => {
      usages.set({ drive: { mounts: [mount] } });
      await create(file);
      await settle();
      const rows = component.outline();

      // A job's progress replaces the jobs every time; the rows say the same.
      usages.set({ drive: { mounts: [mount] } });
      await settle();
      expect(component.outline()).toBe(rows);

      usages.set({});
      await settle();
      expect(component.outline()).not.toBe(rows);
    });

    it('warns about a remote in use that the text no longer has, and asks before saving', async () => {
      usages.set({ drive: { mounts: [mount] } });
      await create(file);
      await settle();
      expect(component.missingRemotes()).toEqual([]);

      const view = editor();
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: '[nas]\ntype = sftp\n' },
      });
      await settle();
      expect(component.missingRemotes()).toEqual(['drive']);

      notifications.confirmModal.mockResolvedValueOnce(false);
      await component.save();
      expect(notifications.confirmModal.mock.calls[0][0]).toBe('modals.configEditor.missingTitle');
      expect(backend.writeConfigFile).not.toHaveBeenCalled();

      notifications.confirmModal.mockResolvedValueOnce(true);
      backend.writeConfigFile.mockResolvedValue('rev-2');
      await component.save();
      expect(backend.writeConfigFile).toHaveBeenCalledTimes(1);
    });

    it('saves a file without a missing remote without asking', async () => {
      usages.set({ drive: { mounts: [mount] } });
      await create(file);
      editor().dispatch({ changes: { from: 0, insert: '# note\n' } });
      backend.writeConfigFile.mockResolvedValue('rev-2');
      await component.save();
      expect(notifications.confirmModal).not.toHaveBeenCalled();
      expect(backend.writeConfigFile).toHaveBeenCalledTimes(1);
    });

    it('moves the cursor to the section of a remote', async () => {
      usages.set({ nas: { mounts: [mount] } });
      await create(file);
      component.goToRemote('nas');
      const state = editor().state;
      expect(state.doc.lineAt(state.selection.main.head).text).toBe('[nas]');
    });

    it('lists a removed remote in use as missing, and follows the cursor through the sections', async () => {
      usages.set({ drive: { mounts: [mount] } });
      await create(file);
      await settle();
      const view = editor();
      view.dispatch({ selection: { anchor: view.state.doc.line(5).from } });
      expect(component.cursorSection()).toBe('nas');

      view.dispatch({ changes: { from: 0, to: view.state.doc.line(3).from, insert: '' } });
      await settle();
      const missing = component.outline().find(row => row.missing);
      expect(missing?.name).toBe('drive');
      expect(
        fixture.nativeElement.querySelector('.outline-row.missing .row-name').textContent
      ).toBe('drive');
      // A remote that nothing uses goes away with its text, unlisted.
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '' } });
      await settle();
      expect(component.outline().map(row => row.name)).toEqual(['drive']);
    });
  });

  describe('what Tia says', () => {
    /** Every tip once, from the one on screen on. */
    function round(): string[] {
      const tips: string[] = [];
      while (!tips.includes(component.tip())) {
        tips.push(component.tip());
        component.nextTip();
      }
      return tips;
    }
    const tia = (): HTMLElement | null => fixture.nativeElement.querySelector('app-mascot');

    it('leaves out what does not fit the file', async () => {
      await create({ ...plain, encrypted: true });
      expect(round()).toEqual(['secrets', 'copy', 'save']);

      await create({ ...plain, encrypted: true, content: '' });
      expect(round()).toEqual(['secrets', 'save']);
    });

    it('warns about what the file holds', async () => {
      usages.set({ drive: { mounts: [{ fs: 'drive:', mount_point: '/mnt' }] } } as never);
      await create({
        ...plain,
        content: '[drive]\ntype = drive\n\n[safe]\ntype = crypt\npassword = abc\n',
      });
      expect(round()).toEqual([
        'secrets',
        'notEncrypted',
        'crypt',
        'inUse',
        'obscured',
        'copy',
        'save',
      ]);
      expect(component.cryptRemotes()).toBe('safe');
    });

    it('goes back to the first tip when an edit makes the shown one untrue', async () => {
      await create({ ...plain, encrypted: true, content: '[safe]\ntype = crypt\n' });
      component.nextTip();
      expect(component.tip()).toBe('crypt');
      editor().dispatch({ changes: { from: 0, to: editor().state.doc.length, insert: '' } });
      expect(component.tip()).toBe('secrets');
    });

    it('covers its eyes, and stays away while the file is locked or the list is closed', async () => {
      await create(locked);
      expect(tia()).toBeNull();

      await create(plain);
      component.isSidebarOpen.set(true);
      fixture.detectChanges();
      expect(tia()?.querySelector('.blindfold')).not.toBeNull();

      component.isSidebarOpen.set(false);
      fixture.detectChanges();
      expect(tia()).toBeNull();
    });

    it('stays closed the next time too, until it is asked for again', async () => {
      await create(plain);
      component.isSidebarOpen.set(true);
      fixture.detectChanges();
      fixture.nativeElement.querySelector('.tia-balloon button').click();
      fixture.detectChanges();
      expect(tia()).toBeNull();

      await create(plain);
      expect(component.tia()).toBe('gone');
      fixture.nativeElement.querySelector('header .show-tip').click();
      component.isSidebarOpen.set(true);
      fixture.detectChanges();
      expect(tia()).not.toBeNull();
    });

    it('keeps the words when the mascot is hidden', async () => {
      mascotShown.set(false);
      await create(plain);
      expect(tia()).toBeNull();
      expect(fixture.nativeElement.querySelector('.tia-balloon').textContent).toContain('secrets');
    });
  });
});
