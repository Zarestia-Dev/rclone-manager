import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { describe, expect, it, vi } from 'vitest';
import { createMinimalEntry, ExplorerRoot, FileBrowserItem } from '@app/types';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { NautilusActionsService } from 'src/app/services/ui/nautilus-actions.service';
import { NautilusFileOperationsService } from 'src/app/services/ui/nautilus-file-operations.service';
import { NautilusSelectionService } from 'src/app/services/ui/nautilus-selection.service';
import { NautilusSettingsService } from 'src/app/services/ui/nautilus-settings.service';
import { NautilusTabService } from 'src/app/services/ui/nautilus-tab.service';
import { NautilusContextMenuComponent } from './nautilus-context-menu.component';

describe('Nautilus context menu paths', () => {
  it.each(['/', '/mnt/data', 'C:\\', 'drive'])(
    'formats the item root %s instead of the panel root',
    remote => {
      const item: FileBrowserItem = {
        entry: {
          ID: '',
          Name: 'file.txt',
          Path: 'folder/file.txt',
          IsDir: false,
          Size: 1,
          ModTime: '',
          MimeType: '',
        },
        meta: { remote, isLocal: remote !== 'drive', remoteType: 'test' },
      };
      const format = vi.fn(
        (_root: Pick<ExplorerRoot, 'name' | 'isLocal'>, _path: string): string => 'full path'
      );
      const context = { pathService: { getFullDisplayPath: format } };
      expect(
        NautilusContextMenuComponent.prototype['getFormattedPath'].call(
          context as unknown as NautilusContextMenuComponent,
          item
        )
      ).toBe('full path');
      expect(format).toHaveBeenCalledExactlyOnceWith(
        { name: remote, isLocal: item.meta.isLocal },
        item.entry.Path
      );
    }
  );
  it('copies the current location when no item is selected', () => {
    const context = { fullPathInput: (): string => '/home/test' };
    expect(
      NautilusContextMenuComponent.prototype['getFormattedPath'].call(
        context as unknown as NautilusContextMenuComponent,
        null
      )
    ).toBe('/home/test');
  });
});

describe('Nautilus context menu of an item', () => {
  const add = 'nautilus.bookmarks.add';
  const remove = 'nautilus.contextMenu.removeBookmark';

  function openMenu({ isDir = true, bookmarked = false, picker = false }): {
    labels: string[];
    click: (label: string) => void;
    toggle: ReturnType<typeof vi.fn>;
  } {
    const toggle = vi.fn();
    const item: FileBrowserItem = {
      entry: { ...createMinimalEntry('photos'), IsDir: isDir },
      meta: { remote: 'drive', isLocal: false, remoteType: 'drive' },
    };
    TestBed.configureTestingModule({
      imports: [NautilusContextMenuComponent, MatIconTestingModule],
      providers: [
        provideTranslateService(),
        {
          provide: NautilusTabService,
          useValue: {
            errorState: signal(null),
            activeStarredMode: signal(false),
            activeSelection: signal(new Set(['photos'])),
            activePaneIndex: signal(0),
          },
        },
        {
          provide: NautilusActionsService,
          useValue: {
            contextMenuItem: signal(item),
            isContextItemBookmarked: signal(bookmarked),
            toggleContextItemBookmark: toggle,
            supportsPublicLink: signal(false),
          },
        },
        { provide: NautilusFileOperationsService, useValue: { hasClipboard: signal(false) } },
        {
          provide: NautilusSelectionService,
          useValue: { getSelectedItemsList: (): FileBrowserItem[] => [item] },
        },
        { provide: NautilusSettingsService, useValue: {} },
        { provide: PathService, useValue: { getFullDisplayPath: (): string => 'drive:photos' } },
        { provide: BackendService, useValue: { activeBackend: signal('Local') } },
      ],
    });
    const fixture = TestBed.createComponent(NautilusContextMenuComponent);
    fixture.componentRef.setInput('fullPathInput', 'drive:');
    fixture.componentRef.setInput('isPickerMode', picker);
    fixture.detectChanges();
    const view = fixture.componentInstance.fileMenuTemplate()?.createEmbeddedView({});
    view?.detectChanges();
    const buttons = ((view?.rootNodes ?? []) as Node[])
      .filter((node): node is HTMLElement => node instanceof HTMLElement)
      .flatMap(node => [...node.querySelectorAll<HTMLButtonElement>('button.menu-item')]);
    const label = (button: HTMLButtonElement): string =>
      button.querySelector('.item-label')?.textContent?.trim() ?? '';
    return {
      labels: buttons.map(label),
      click: text => buttons.find(button => label(button) === text)?.click(),
      toggle,
    };
  }

  it('adds a folder to the bookmarks', () => {
    const menu = openMenu({});
    expect(menu.labels).toContain(add);
    expect(menu.labels).not.toContain(remove);
    menu.click(add);
    expect(menu.toggle).toHaveBeenCalledOnce();
  });

  it('offers to remove a folder that is bookmarked', () => {
    const { labels } = openMenu({ bookmarked: true });
    expect(labels).toContain(remove);
    expect(labels).not.toContain(add);
  });

  it.each([{ isDir: false }, { picker: true }])('has no bookmark entry for %o', options => {
    const { labels } = openMenu(options);
    expect(labels).toContain('nautilus.contextMenu.copyPath');
    expect(labels).not.toContain(add);
    expect(labels).not.toContain(remove);
  });
});
