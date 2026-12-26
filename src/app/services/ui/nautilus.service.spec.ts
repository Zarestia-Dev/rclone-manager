import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@angular/core';
import { createMinimalEntry, FileBrowserItem } from '@app/types';
import { NautilusService } from './nautilus.service';

describe('Nautilus standalone windows', () => {
  const context = {
    isTauri: true,
    isStandaloneEnabled: false,
    vault: { isAccessible: vi.fn(() => true) },
    invokeCommand: vi.fn(),
    getNautilusUrl: vi.fn(() => 'http://localhost/nautilus/drive/folder%20%26%20photos'),
    closeBrowserOverlay: vi.fn(),
    openBrowserOverlay: vi.fn(),
    notificationService: { showError: vi.fn() },
    translate: { instant: (key: string): string => key },
    openStandaloneWindow: NautilusService.prototype.openStandaloneWindow,
  };
  const service = context as unknown as NautilusService;

  beforeEach(() => {
    vi.clearAllMocks();
    context.isTauri = true;
    context.vault.isAccessible.mockReturnValue(true);
    context.invokeCommand.mockResolvedValue(true);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => vi.restoreAllMocks());

  it('opens distinct native windows for the same remote regardless of the overlay preference', async () => {
    expect(await service.openStandaloneWindow('drive', 'folder & photos')).toBe(true);
    expect(await service.openStandaloneWindow('drive', 'folder & photos')).toBe(true);
    const [first, second] = context.invokeCommand.mock.calls;
    expect(first[0]).toBe('new_window');
    expect(first[1].opts.url).toBe(
      'http://localhost/nautilus/drive/folder%20%26%20photos?standalone=nautilus'
    );
    expect(first[1].opts.label).toMatch(/^nautilus-/);
    expect(second[1].opts.label).not.toBe(first[1].opts.label);
    expect(context.openBrowserOverlay).not.toHaveBeenCalled();
    expect(context.closeBrowserOverlay).toHaveBeenCalledTimes(2);
  });

  it.each(['false', 'rejection'])(
    'keeps the source open when native creation returns %s',
    async failure => {
      if (failure === 'false') context.invokeCommand.mockResolvedValue(false);
      else context.invokeCommand.mockRejectedValue(new Error('IPC failed'));
      expect(await service.openStandaloneWindow(null, null)).toBe(false);
      expect(context.closeBrowserOverlay).not.toHaveBeenCalled();
      expect(context.openBrowserOverlay).not.toHaveBeenCalled();
      expect(context.notificationService.showError).toHaveBeenCalledWith(
        'nautilus.errors.windowOpenFailed'
      );
    }
  );

  it('preserves the overlay preference for ordinary browse requests', async () => {
    await NautilusService.prototype.newNautilusWindow.call(service, 'drive', 'folder');
    expect(context.openBrowserOverlay).toHaveBeenCalledExactlyOnceWith('drive', 'folder');
    expect(context.invokeCommand).not.toHaveBeenCalled();
  });

  it('does not open anything while the vault is locked', async () => {
    context.vault.isAccessible.mockReturnValue(false);
    expect(await service.openStandaloneWindow(null, null)).toBe(false);
    expect(context.invokeCommand).not.toHaveBeenCalled();
    expect(context.openBrowserOverlay).not.toHaveBeenCalled();
  });

  it('does not report a mobile overlay as a detached window', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android');
    expect(await service.openStandaloneWindow('drive', '')).toBe(false);
    expect(context.openBrowserOverlay).toHaveBeenCalledExactlyOnceWith('drive', '');
    expect(context.invokeCommand).not.toHaveBeenCalled();
  });

  it.each([true, false])('checks browser popup creation: %s', async opened => {
    context.isTauri = false;
    vi.spyOn(window, 'open').mockReturnValue(opened ? window : null);
    expect(await service.openStandaloneWindow('drive', '')).toBe(opened);
    expect(context.closeBrowserOverlay).toHaveBeenCalledTimes(opened ? 1 : 0);
  });
});

describe('Nautilus in a window that is a file browser itself', () => {
  it('shows the folder there instead of opening a second file browser on top', async () => {
    const context = {
      vault: { isAccessible: (): boolean => true },
      uiState: { selectedMainView: (): string => 'nautilus' },
      flowOverlay: { closeOverlay: vi.fn() },
      mainOverlay: { closeOverlay: vi.fn() },
      lookupRemoteByName: (name: string): object => ({ name }),
      pathService: { getFullDisplayPath: (r: { name: string }, p: string): string => r.name + p },
      targetPath: signal<string | null>(null),
      selectedNautilusRemote: signal<string | null>(null),
      createNautilusOverlay: vi.fn(),
    };
    const service = context as unknown as NautilusService;
    await NautilusService.prototype.openBrowserOverlay.call(service, 'drive:', 'photos');
    expect(context.targetPath()).toBe('drive:photos');
    expect(context.flowOverlay.closeOverlay).toHaveBeenCalledOnce();
    expect(context.createNautilusOverlay).not.toHaveBeenCalled();
  });
});

describe('Nautilus remote data', () => {
  const getAllRemoteConfigs = vi.fn();
  const getLocalDrives = vi.fn();
  const context = {
    vault: { isAccessible: vi.fn(() => true) },
    remoteManagement: { getAllRemoteConfigs, getLocalDrives },
    loadRemoteDataInFlight: null as Promise<void> | null,
    nextLoadRemoteDataPromise: null as Promise<void> | null,
    nextLoadWithDrives: false,
    _cloudRemotes: { set: vi.fn() },
    _localDrives: { set: vi.fn() },
    loadRemoteData: NautilusService.prototype.loadRemoteData,
  };
  const service = context as unknown as NautilusService;
  const load = (includeDrives?: boolean): Promise<void> => service.loadRemoteData(includeDrives);

  beforeEach(() => {
    vi.clearAllMocks();
    context.loadRemoteDataInFlight = null;
    context.nextLoadRemoteDataPromise = null;
    context.nextLoadWithDrives = false;
    getAllRemoteConfigs.mockResolvedValue({ gdrive: { type: 'drive' } });
    getLocalDrives.mockResolvedValue([{ name: '/', label: 'Root' }]);
  });

  it('loads the drives with the remotes by default', async () => {
    await load();
    expect(getAllRemoteConfigs).toHaveBeenCalledTimes(1);
    expect(getLocalDrives).toHaveBeenCalledTimes(1);
  });

  it('leaves the drives alone when only the remotes changed', async () => {
    await load(false);
    expect(getAllRemoteConfigs).toHaveBeenCalledTimes(1);
    expect(getLocalDrives).not.toHaveBeenCalled();
    expect(context._localDrives.set).not.toHaveBeenCalled();
  });

  it('loads the drives in the queued run when a full load was asked for meanwhile', async () => {
    const first = load(false);
    const second = load(false);
    const third = load(true);
    await Promise.all([first, second, third]);
    expect(getAllRemoteConfigs).toHaveBeenCalledTimes(2);
    expect(getLocalDrives).toHaveBeenCalledTimes(1);
  });
});

describe('Nautilus bookmark names', () => {
  const photos = (remote: string, label?: string): FileBrowserItem => ({
    entry: { ...createMinimalEntry('Photos'), IsDir: true },
    meta: { remote, isLocal: false },
    label,
  });
  const bookmarks = signal<FileBrowserItem[]>([]);
  const saveSetting = vi.fn();
  const getSettingValue = vi.fn();
  const context = Object.assign(Object.create(NautilusService.prototype), {
    vault: { isAccessible: (): boolean => true },
    pathService: { normalizeRemoteName: (name: string): string => name.replace(/:$/, '') },
    appSettingsService: { saveSetting, getSettingValue },
    _bookmarks: bookmarks,
    collectionConfig: { bookmarks: { category: 'nautilus', key: 'bookmarks', signal: bookmarks } },
  });
  const labels = (): (string | undefined)[] => bookmarks().map(b => b.label);

  beforeEach(() => {
    vi.clearAllMocks();
    bookmarks.set([photos('a'), photos('b')]);
  });

  it('names only the bookmark of that remote and saves it', () => {
    context.renameBookmark(photos('b:'), 'Trip');
    expect(labels()).toEqual([undefined, 'Trip']);
    expect(bookmarks()[1].entry.Name).toBe('Photos');
    expect(saveSetting).toHaveBeenCalledExactlyOnceWith('nautilus', 'bookmarks', bookmarks());
  });

  it('goes back to the name of the folder with an empty name', () => {
    bookmarks.set([photos('a', 'Trip')]);
    context.renameBookmark(photos('a'), '');
    expect(labels()).toEqual([undefined]);
  });

  it('saves nothing for a bookmark that is gone', () => {
    context.renameBookmark(photos('c'), 'Trip');
    expect(saveSetting).not.toHaveBeenCalled();
  });

  it('keeps the names when the bookmarks are loaded again', async () => {
    getSettingValue.mockResolvedValue([photos('a', 'Trip'), photos('b')]);
    await context.loadCollection('bookmarks');
    expect(labels()).toEqual(['Trip', undefined]);
  });
});
