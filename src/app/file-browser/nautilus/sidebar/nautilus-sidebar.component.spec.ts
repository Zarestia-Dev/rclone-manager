import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Signal, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { axeViolations } from 'src/testing/axe';
import { ExplorerRoot, FileBrowserItem } from '@app/types';
import { IconService } from 'src/app/services/ui/icon.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { RemoteManagementService } from 'src/app/services/remote/remote-management.service';
import { NautilusSettingsService } from 'src/app/services/ui/nautilus-settings.service';
import { NautilusSidebarComponent } from './nautilus-sidebar.component';

const root = (name: string, isLocal = false): ExplorerRoot => ({
  name,
  label: name,
  type: isLocal ? 'hard-drive' : 'cloud',
  isLocal,
});

const bookmark = (remote: string, path: string): FileBrowserItem => ({
  entry: {
    ID: '',
    IsDir: true,
    MimeType: 'inode/directory',
    ModTime: '',
    Name: path.split('/').pop() ?? path,
    Path: path,
    Size: 0,
  },
  meta: { remote, isLocal: false },
});

describe('NautilusSidebarComponent', () => {
  let fixture: ComponentFixture<NautilusSidebarComponent>;
  const home = root('Home', true);
  const drive = root('gdrive');
  const docs = bookmark('gdrive', 'Documents');
  const driveNames = signal<Record<string, string>>({});
  const renameDrive = vi.fn();
  const getFeatures = vi.fn().mockResolvedValue({});

  beforeEach(async () => {
    getFeatures.mockClear();
    driveNames.set({});
    await TestBed.configureTestingModule({
      imports: [NautilusSidebarComponent],
      providers: [
        provideTranslateService(),
        { provide: MatDialog, useValue: { open: vi.fn() } },
        { provide: IconService, useValue: { getIconName: (type: string): string => type } },
        {
          provide: PathService,
          useValue: {
            normalizeRemoteName: (name: string): string => name.replace(/:$/, ''),
            getFullDisplayPath: ({ name }: { name: string }, path: string): string =>
              `${name}:${path}`,
          },
        },
        {
          provide: RemoteManagementService,
          useValue: {
            getFeaturesSignal: (): Signal<object> => signal({}),
            getFeatures: getFeatures,
            hasFeature: (): boolean => false,
          },
        },
        {
          provide: NautilusSettingsService,
          useValue: {
            sidebarDriveOrder: signal<string[]>([]),
            sidebarHiddenDrives: signal(new Set<string>()),
            saveSidebarConfig: vi.fn(),
            sidebarDriveNames: driveNames,
            renameDrive,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(NautilusSidebarComponent);
    fixture.componentRef.setInput('isMobile', false);
    fixture.componentRef.setInput('nautilusRemote', drive);
    fixture.componentRef.setInput('starredMode', false);
    fixture.componentRef.setInput('localDrives', [home]);
    fixture.componentRef.setInput('cloudRemotes', [drive]);
    fixture.componentRef.setInput('bookmarks', [docs]);
    fixture.componentRef.setInput('title', 'Files');
    fixture.componentRef.setInput('isDragging', false);
    fixture.componentRef.setInput('currentPath', '');
    fixture.detectChanges();
  });

  const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const one = (selector: string): HTMLElement => {
    const found = el().querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`No element matches ${selector}`);
    return found;
  };
  const remoteItem = (name: string): HTMLElement => one(`[data-sidebar-remote-name="${name}"]`);
  const current = (): HTMLElement[] => [...el().querySelectorAll<HTMLElement>('[aria-current]')];

  it('marks the open remote, and only it, as the current location', () => {
    expect(current()).toEqual([remoteItem('gdrive')]);
    expect(remoteItem('gdrive').getAttribute('aria-current')).toBe('true');
    expect(remoteItem('Home').hasAttribute('aria-current')).toBe(false);
  });

  it('moves the current location to Starred in starred mode', () => {
    fixture.componentRef.setInput('starredMode', true);
    fixture.detectChanges();

    expect(current()).toEqual([one('[data-sidebar-starred]')]);
  });

  it('marks the bookmark of the open folder instead of its remote', () => {
    fixture.componentRef.setInput('currentPath', 'Documents');
    fixture.detectChanges();

    expect(current()).toEqual([one('[data-sidebar-bookmark-key]')]);
  });

  it('shows the name given to a bookmark, and its path as the tooltip', () => {
    fixture.componentRef.setInput('bookmarks', [docs, { ...docs, label: 'Work' }]);
    fixture.detectChanges();

    const items = [...el().querySelectorAll('[data-sidebar-bookmark-key]')];
    expect(items.map(i => i.querySelector('.truncate')?.textContent)).toEqual([
      'Documents',
      'Work',
    ]);
    expect(items[1].getAttribute('title')).toBe('gdrive:Documents');
  });

  describe('renaming', () => {
    const renamed = vi.fn();
    const settle = async (): Promise<void> => {
      fixture.detectChanges();
      await fixture.whenStable();
    };
    const popover = (): HTMLElement | null => document.querySelector('.rename-popover');
    /** Opens the menu of a row and chooses Rename in it. */
    const rename = async (row: HTMLElement): Promise<HTMLInputElement> => {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await settle();
      [...document.querySelectorAll<HTMLElement>('.menu-item')]
        .find(item => item.textContent.includes('contextMenu.rename'))
        ?.click();
      await settle();
      return popover()?.querySelector('input') as HTMLInputElement;
    };

    beforeEach(() => {
      renamed.mockClear();
      renameDrive.mockClear();
      document.body.append(el());
      // jsdom has no layout, and the focus trap leaves out what takes no space.
      vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
        new DOMRect(0, 0, 100, 20),
      ] as unknown as DOMRectList);
      fixture.componentInstance.bookmarkRenamed.subscribe(renamed);
    });

    afterEach(() => vi.restoreAllMocks());

    it('saves the name of a bookmark with the button', async () => {
      const input = await rename(one('[data-sidebar-bookmark-key]'));
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe('Documents');
      input.value = ' Work ';
      popover()?.querySelector('button')?.click();
      await settle();
      expect(renamed).toHaveBeenCalledExactlyOnceWith({ bookmark: docs, name: 'Work' });
      expect(popover()).toBeNull();
    });

    it.each(['', '  ', 'Home'])('gives a drive its own name back for "%s"', async value => {
      driveNames.set({ Home: 'Mine' });
      const input = await rename(remoteItem('Home'));
      expect(input.value).toBe('Mine');
      expect(remoteItem('Home').textContent).toContain('Mine');
      input.value = value;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(renameDrive).toHaveBeenCalledExactlyOnceWith('Home', '');
    });

    it('changes nothing with a press outside', async () => {
      (await rename(remoteItem('Home'))).value = 'Mine';
      document.querySelector<HTMLElement>('.cdk-overlay-backdrop')?.click();
      await settle();
      expect(popover()).toBeNull();
      expect(document.activeElement).toBe(remoteItem('Home'));
      expect(renameDrive).not.toHaveBeenCalled();
    });

    it('is not offered for a remote, whose name is the one rclone knows', async () => {
      expect(await rename(remoteItem('gdrive'))).toBeUndefined();
    });
  });

  it('marks nothing as current when no location is open', () => {
    fixture.componentRef.setInput('nautilusRemote', null);
    fixture.detectChanges();

    expect(current()).toEqual([]);
  });

  it('exposes the search toggle state as pressed', () => {
    const toggle = one('mat-toolbar .header-start button');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    fixture.componentRef.setInput('isSearchMode', true);
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
  });

  it('gets out of the way of the search box on a phone', () => {
    const close = vi.fn();
    fixture.componentInstance.sidenavAction.subscribe(close);
    one('mat-toolbar .header-start button').click();
    expect(close).not.toHaveBeenCalled();
    fixture.componentRef.setInput('isMobile', true);
    fixture.detectChanges();
    one('mat-toolbar .header-start button').click();
    expect(close).toHaveBeenCalledExactlyOnceWith('close');
  });

  it('asks a remote for its features only when its menu opens', async () => {
    expect(getFeatures).not.toHaveBeenCalled();
    (
      fixture.componentInstance as unknown as { onRemoteMenuOpened(r: ExplorerRoot): void }
    ).onRemoteMenuOpened(drive);
    expect(getFeatures).toHaveBeenCalledExactlyOnceWith(drive.name);
  });

  it('has no axe violations', async () => {
    expect(await axeViolations(el())).toEqual([]);
  });
});
