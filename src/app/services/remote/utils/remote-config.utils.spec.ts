import { TestBed } from '@angular/core/testing';
import { expect, it } from 'vitest';
import { provideTranslateService } from '@ngx-translate/core';
import { PathService } from '../../infrastructure/platform/path.service';
import {
  mapConfigToFormProfile,
  mapFormToConfigProfile,
  ConfigToFormContext,
  FormToConfigContext,
  retargetProfilesRemote,
} from './profile-mapper.utils';
import {
  closestName,
  fold,
  getConfigOptionFlags,
  highlightParts,
  isFlagSearch,
  matchesConfigSearchText,
  resolveOptionExamples,
  findProfileKey,
  optionKey,
  scoreConfigSearch,
  scoreSearch,
} from './remote-config.utils';
import { RcConfigOption } from '@app/types';

const matchesConfigSearch = (
  field: RcConfigOption,
  query: string,
  context?: Parameters<typeof scoreConfigSearch>[2]
): boolean => scoreConfigSearch(field, query, context) > 0;

describe('configuration search', () => {
  const shared = {
    Name: 'shared_with_me',
    FieldName: '',
    Help: 'Only show files that are shared with me in Google Drive.',
    Type: 'bool',
    DefaultStr: 'false',
  };

  it.each([
    'shared with me',
    'shared_with_me',
    'shared-with-me',
    '--shared-with-me',
    '--drive-shared-with-me',
    '  --DRIVE-SHARED-WITH-ME  ',
    'shared  with\tme',
    'drive shared me',
    // The value of a flag as written in the docs, or in the environment, is not searched.
    '--drive-shared-with-me=true',
    '--drive-shared-with-me true',
    'drive-shared-with-me=true',
    'RCLONE_DRIVE_SHARED_WITH_ME',
    'RCLONE_DRIVE_SHARED_WITH_ME=true',
  ])('finds provider options using %s', query => {
    expect(matchesConfigSearch(shared, query, { provider: 'drive' })).toBe(true);
  });

  it.each(['--s3-shared-with-me', '--drive-unrelated', 'RCLONE_S3_SHARED_WITH_ME'])(
    'does not confuse other flags with %s',
    query => expect(matchesConfigSearch(shared, query, { provider: 'drive' })).toBe(false)
  );

  it('respects NoPrefix and does not match CLI references in help', () => {
    const field = { ...shared, NoPrefix: true, Help: 'See --drive-shared-with-me.' };
    expect(getConfigOptionFlags(field, 'drive')).toEqual(['--shared-with-me']);
    expect(matchesConfigSearch(field, '--shared-with-me', { provider: 'drive' })).toBe(true);
    expect(matchesConfigSearch(field, '--drive-shared-with-me', { provider: 'drive' })).toBe(false);
  });

  it.each([
    'createEmptySrcDirs',
    'createemptysrcdirs',
    'create_empty_src_dirs',
    '--create-empty-src-dirs',
    'create empty src dirs',
  ])('finds camelCase options using %s', query => {
    expect(matchesConfigSearch({ ...shared, Name: 'createEmptySrcDirs', Help: '' }, query)).toBe(
      true
    );
  });

  it('uses FieldName, help and extra context without requiring adjacent words', () => {
    expect(matchesConfigSearch(shared, 'general shared', { keywords: ['General'] })).toBe(true);
    expect(matchesConfigSearch({ ...shared, FieldName: 'SharedWithMe' }, 'sharedwithme')).toBe(
      true
    );
    expect(matchesConfigSearch(shared, 'only files')).toBe(true);
    expect(matchesConfigSearch(shared, 'shared unrelated')).toBe(false);
  });

  it('handles empty queries and missing metadata', () => {
    expect(matchesConfigSearch(shared, '')).toBe(true);
    expect(matchesConfigSearch(shared, ' \t\n ')).toBe(true);
    expect(matchesConfigSearch({ ...shared, Name: '', FieldName: '', Help: '' }, 'shared')).toBe(
      false
    );
    expect(matchesConfigSearchText('anything', [null, undefined, ''])).toBe(false);
    expect(matchesConfigSearchText('', [])).toBe(true);
  });

  it('requires every nonempty word and preserves special characters', () => {
    expect(matchesConfigSearchText('unrelated  query', ['source', 'path'])).toBe(false);
    expect(matchesConfigSearchText(' source \t path ', ['source', 'path'])).toBe(true);
    expect(matchesConfigSearchText('source unrelated', ['source', 'path'])).toBe(false);
    expect(matchesConfigSearchText('C++', ['C++ options'])).toBe(true);
    expect(matchesConfigSearchText('C++', ['C options'])).toBe(false);
  });

  it('shares exactly the displayed flag spelling and omits internal selectors', () => {
    expect(getConfigOptionFlags(shared, ' DRIVE ')).toEqual(['--drive-shared-with-me']);
    expect(getConfigOptionFlags({ ...shared, Name: 'createEmptySrcDirs' })).toEqual([
      '--create-empty-src-dirs',
    ]);
    for (const Name of ['', 'type', 'mountType']) {
      expect(getConfigOptionFlags({ ...shared, Name }, 'drive')).toEqual([]);
    }
  });
});

describe('search scoring', () => {
  const field = (Name: string, Help = ''): RcConfigOption => ({
    Name,
    FieldName: '',
    Help,
    Type: 'string',
    DefaultStr: '',
    NoPrefix: true,
  });
  const cacheMode = field('vfs_cache_mode', 'Cache mode off|minimal|writes|full');
  const readOnly = field('read_only', 'Only allow read-only access');
  const bwLimit = field('bwlimit', 'Bandwidth limit in KiB/s');

  it.each([
    ['--vfs-cache-mode', cacheMode],
    ['vfs-cache-mode', cacheMode],
    ['vfs_cache_mode', cacheMode],
    ['vfsCacheMode', cacheMode],
    ['VFS CACHE MODE', cacheMode],
    ['--vfs-cache-mode=full', cacheMode],
    ['--vfs-cache-mode full', cacheMode],
    ['vfs_cache_mode=full', cacheMode],
    ['RCLONE_VFS_CACHE_MODE', cacheMode],
    ['RCLONE_VFS_CACHE_MODE=full', cacheMode],
    ['readonly', readOnly],
    ['read only', readOnly],
    ['--read-only', readOnly],
    ['--bw-limit', bwLimit],
    ['--bwlimit', bwLimit],
  ])('finds an option by how it is written in the docs: %s', (query, option) => {
    expect(scoreConfigSearch(option, query)).toBeGreaterThan(0);
  });

  it('does not find other options, and keeps flag queries away from help text', () => {
    expect(scoreConfigSearch(readOnly, '--vfs-cache-mode')).toBe(0);
    expect(scoreConfigSearch(cacheMode, '--full')).toBe(0);
    expect(scoreConfigSearch(cacheMode, 'RCLONE_TRANSFERS=8')).toBe(0);
    // A lowercase word is not an environment variable, only a word.
    expect(scoreConfigSearch(field('rclone_note'), 'rclone')).toBeGreaterThan(0);
  });

  it('reads an equals sign as a flag value only right after the name', () => {
    expect(isFlagSearch('transfers=8')).toBe(true);
    expect(isFlagSearch('cache = full')).toBe(false);
  });

  it('ranks the name itself above a longer one, a title above help', () => {
    const exact = scoreConfigSearch(field('vfs_cache'), '--vfs-cache');
    const startsWith = scoreConfigSearch(cacheMode, '--vfs-cache');
    const holds = scoreConfigSearch(cacheMode, '--cache-mode');
    expect(exact).toBeGreaterThan(startsWith);
    expect(startsWith).toBeGreaterThan(holds);

    const inTitle = scoreConfigSearch(cacheMode, 'keep copy', { title: 'Keep a local copy' });
    const inHelp = scoreConfigSearch({ ...cacheMode, Help: 'Keep a local copy' }, 'keep copy');
    expect(holds).toBeGreaterThan(inTitle);
    expect(inTitle).toBeGreaterThan(inHelp);
    expect(inHelp).toBeGreaterThan(0);
  });

  it('matches everything for an empty query or a bare dash, nothing for a missing name', () => {
    expect(scoreConfigSearch(cacheMode, '')).toBeGreaterThan(0);
    expect(scoreConfigSearch(cacheMode, '--')).toBeGreaterThan(0);
    expect(scoreSearch('--anything', { names: [null, undefined, ''] })).toBe(0);
  });

  it('scores a setting that is not an rclone option by its key, title and description', () => {
    const target = {
      names: ['general.restrict', 'restrict'],
      title: 'Restrict Values',
      others: ['Hide secrets in the interface'],
    };
    expect(scoreSearch('general.restrict', target)).toBe(100);
    expect(scoreSearch('restrict', target)).toBe(100);
    expect(scoreSearch('restrict values', { title: 'Restrict Values' })).toBe(50);
    expect(scoreSearch('values', target)).toBe(45);
    expect(scoreSearch('alues', target)).toBe(40);
    expect(scoreSearch('secrets interface', target)).toBe(10);
    expect(scoreSearch('secrets unrelated', target)).toBe(0);
  });

  it('knows the plural of a word in the name, and no longer word that only starts the same', () => {
    expect(scoreSearch('templates', { names: ['Template Manager'] })).toBe(10);
    expect(scoreSearch('temalar', { title: 'Koyu tema' })).toBe(10);
    expect(scoreSearch('templates remote', { names: ['Template Manager'] })).toBe(0);
    expect(scoreSearch('logical', { title: 'View log' })).toBe(0);
    expect(scoreSearch('downloads', { title: 'Shut down' })).toBe(0);
  });
});

describe('search without accents', () => {
  it('folds the text letter for letter', () => {
    expect(fold('FOTOĞRAFLARIM', 'tr')).toBe('fotograflarim');
    expect(fold('Všetky Súbory')).toBe('vsetky subory');
    // Marks that make another letter in other scripts stay, but ё is typed as е.
    expect(fold('Йод ещё')).toBe('йод еще');
    expect(fold('ガイド')).toBe('ガイド');
    for (const text of ['İSTANBUL', 'Straße', 'ﬁ', '👍 ok']) {
      expect(fold(text)).toHaveLength(text.length);
    }
  });

  it('finds a word typed without its marks, and marks it as it is written', () => {
    expect(scoreSearch('genisligi', { names: ['Bant Genişliği Sınırı'] })).toBeGreaterThan(0);
    expect(highlightParts('Bant Genişliği Sınırı', 'genisligi')).toEqual([
      { text: 'Bant ', hit: false },
      { text: 'Genişliği', hit: true },
      { text: ' Sınırı', hit: false },
    ]);
  });
});

describe('search highlighting', () => {
  const marked = (text: string, query: string): string =>
    highlightParts(text, query)
      .map(part => (part.hit ? `[${part.text}]` : part.text))
      .join('');

  it('marks the words of a query', () => {
    expect(marked('VFS Cache Mode', 'cache mode')).toBe('VFS [Cache] [Mode]');
    expect(marked('Keep a local copy', 'LOCAL')).toBe('Keep a [local] copy');
  });

  it('takes every apostrophe for the same', () => {
    expect(marked('Don’t ask', "don't")).toBe('[Don’t] ask');
  });

  it('marks a single letter only when it is the whole query', () => {
    expect(marked('Search a local page', 'a page')).toBe('Search a local [page]');
    expect(marked('Port', 'p')).toBe('[P]ort');
    expect(marked('--port', '--p')).toBe('--[p]ort');
    expect(marked('写 cache', '写 cache')).toBe('[写] [cache]');
  });

  it('marks a flag across its separators, ignoring the value', () => {
    expect(marked('--vfs-cache-mode', '--vfs-cache')).toBe('--[vfs-cache]-mode');
    expect(marked('--vfs-cache-mode', 'vfscache')).toBe('--[vfs-cache]-mode');
    expect(marked('--read-only', 'readonly=true')).toBe('--[read-only]');
    expect(marked('--transfers', 'RCLONE_TRANSFERS=8')).toBe('--[transfers]');
  });

  it('leaves the text alone when nothing matches, and reads regular expression characters as text', () => {
    expect(marked('Read only', 'transfers')).toBe('Read only');
    expect(marked('C++ (beta)', '(beta)')).toBe('C++ [(beta)]');
    expect(marked('anything', '')).toBe('anything');
    expect(highlightParts('', 'x')).toEqual([{ text: '', hit: false }]);
  });
});

describe('closestName', () => {
  const flags = ['--vfs-cache-mode', '--vfs-cache-max-age', '--transfers', '--bwlimit'];

  it('finds the name a typo was meant for', () => {
    expect(closestName('--vfs-cache-modes', flags)).toBe('--vfs-cache-mode');
    expect(closestName('--tranfers', flags)).toBe('--transfers');
    expect(closestName('RCLONE_TRANSFRS=8', flags)).toBe('--transfers');
    expect(closestName('bwlimt', flags)).toBe('--bwlimit');
  });

  it('gives nothing for a query that is far from every name', () => {
    expect(closestName('--completely-different', flags)).toBeNull();
    expect(closestName('', flags)).toBeNull();
    expect(closestName('--x', flags)).toBeNull();
  });
});

describe('remote-config.utils', () => {
  let pathService: PathService;
  let ctx: ConfigToFormContext;
  let formCtx: FormToConfigContext;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideTranslateService(), PathService],
    });
    pathService = TestBed.inject(PathService);
    pathService.setRemoteNames(['myremote', 'otherremote']);
    ctx = {
      remoteName: 'myremote',
      existingRemotes: ['myremote', 'otherremote'],
      pathService,
    };
    formCtx = {
      remoteName: 'myremote',
      cleanData: (opts: Record<string, unknown>): Record<string, unknown> => ({ ...opts }),
      dynamicFields: [],
    };
  });

  describe('mapConfigToFormProfile', () => {
    describe('mount profile', () => {
      it('should default mountType to "mount" when omitted and mountPoint is a local path', () => {
        const config = {
          app: { autoStart: true },
          rclone: {
            fs: 'myremote:docs',
            mountPoint: '/mnt/media',
          },
        };

        const result = mapConfigToFormProfile('mount', config, ctx);

        expect((result['options'] as Record<string, unknown>)['mountType']).toBe('mount');
        expect(result['dest']).toEqual({
          type: 'local',
          path: '/mnt/media',
          remote: '',
        });
        expect(result['source']).toEqual({
          type: 'currentRemote',
          path: 'docs',
          remote: '',
        });
      });

      it('should resolve mountType to "saf" when mountPoint starts with saf://', () => {
        const config = {
          app: {},
          rclone: {
            fs: 'myremote:',
            mountPoint: 'saf://myremote',
          },
        };

        const result = mapConfigToFormProfile('mount', config, ctx);

        expect((result['options'] as Record<string, unknown>)['mountType']).toBe('saf');
        expect(result['dest']).toEqual({
          type: 'local',
          path: 'saf://myremote',
          remote: '',
        });
      });

      it('gives a profile without a method or mount point the platform default', () => {
        const result = mapConfigToFormProfile('mount', {}, { ...ctx, defaultMountType: 'saf' });

        expect((result['options'] as Record<string, unknown>)['mountType']).toBe('saf');
      });

      it('keeps "mount" for an empty profile when the platform has no default', () => {
        const result = mapConfigToFormProfile('mount', {}, ctx);

        expect((result['options'] as Record<string, unknown>)['mountType']).toBe('mount');
      });

      it('keeps "mount" for a saved local mount point even where SAF is the default', () => {
        const config = { app: {}, rclone: { fs: 'myremote:', mountPoint: '/mnt/media' } };

        const result = mapConfigToFormProfile('mount', config, { ...ctx, defaultMountType: 'saf' });

        expect((result['options'] as Record<string, unknown>)['mountType']).toBe('mount');
      });

      it('keeps "mount" for a saved destination under another key where SAF is the default', () => {
        const config = { app: {}, rclone: { fs: 'myremote:', dest: '/mnt/photos' } };

        const result = mapConfigToFormProfile('mount', config, { ...ctx, defaultMountType: 'saf' });

        expect((result['options'] as Record<string, unknown>)['mountType']).toBe('mount');
      });

      it('reads a saf:// destination under another key as SAF', () => {
        const config = { app: {}, rclone: { fs: 'myremote:', dest: 'saf://myremote' } };

        const result = mapConfigToFormProfile('mount', config, ctx);

        expect((result['options'] as Record<string, unknown>)['mountType']).toBe('saf');
      });

      it('should preserve explicit mountType "saf"', () => {
        const config = {
          app: {},
          rclone: {
            fs: 'myremote:photos',
            mountPoint: 'saf://myremote',
            mountType: 'saf',
          },
        };

        const result = mapConfigToFormProfile('mount', config, ctx);

        expect((result['options'] as Record<string, unknown>)['mountType']).toBe('saf');
      });

      it('should preserve explicit mountType "cmount"', () => {
        const config = {
          app: {},
          rclone: {
            fs: 'myremote:data',
            mountPoint: 'X:',
            mountType: 'cmount',
          },
        };

        const result = mapConfigToFormProfile('mount', config, ctx);

        expect((result['options'] as Record<string, unknown>)['mountType']).toBe('cmount');
      });
    });

    describe('serve profile', () => {
      it('should default serve type to "http" when omitted', () => {
        const config = {
          app: {},
          rclone: {
            fs: 'myremote:public',
          },
        };

        const result = mapConfigToFormProfile('serve', config, ctx);

        expect((result['options'] as Record<string, unknown>)['type']).toBe('http');
        expect(result['source']).toEqual({
          type: 'currentRemote',
          path: 'public',
          remote: '',
        });
      });

      it('should preserve explicit serve type "webdav"', () => {
        const config = {
          app: {},
          rclone: {
            fs: 'myremote:',
            type: 'webdav',
          },
        };

        const result = mapConfigToFormProfile('serve', config, ctx);

        expect((result['options'] as Record<string, unknown>)['type']).toBe('webdav');
      });
    });

    describe('sync / copy / move profile', () => {
      it('should map source array and destination for sync', () => {
        const config = {
          app: { cronEnabled: true, cronExpression: '0 0 * * *' },
          rclone: {
            srcFs: ['myremote:folder1', '/local/folder2'],
            dstFs: 'otherremote:backup',
          },
        };

        const result = mapConfigToFormProfile('sync', config, ctx);

        expect(result['cronEnabled']).toBe(true);
        expect(result['cronExpression']).toBe('0 0 * * *');
        expect(result['source']).toEqual([
          { type: 'currentRemote', path: 'folder1', remote: '' },
          { type: 'local', path: '/local/folder2', remote: '' },
        ]);
        expect(result['dest']).toEqual({
          type: 'otherRemote:otherremote',
          path: 'backup',
          remote: 'otherremote',
        });
      });

      it('should map single source string for copy', () => {
        const config = {
          app: {},
          rclone: {
            srcFs: '/home/user/downloads',
            dstFs: 'myremote:downloads',
          },
        };

        const result = mapConfigToFormProfile('copy', config, ctx);

        expect(result['source']).toEqual([
          { type: 'local', path: '/home/user/downloads', remote: '' },
        ]);
        expect(result['dest']).toEqual({
          type: 'currentRemote',
          path: 'downloads',
          remote: '',
        });
      });
    });

    describe('bisync profile', () => {
      it('should map path1 to source and path2 to dest', () => {
        const config = {
          app: {},
          rclone: {
            path1: 'myremote:work',
            path2: '/local/work',
          },
        };

        const result = mapConfigToFormProfile('bisync', config, ctx);

        expect(result['source']).toEqual({
          type: 'currentRemote',
          path: 'work',
          remote: '',
        });
        expect(result['dest']).toEqual({
          type: 'local',
          path: '/local/work',
          remote: '',
        });
      });
    });

    describe('delete profile', () => {
      it('opens a 0.3.8 profile with rmdirs as "files and empty folders"', () => {
        const config = { app: {}, rclone: { srcFs: ['myremote:old'], rmdirs: true } };

        const options = mapConfigToFormProfile('delete', config, ctx)['options'] as Record<
          string,
          unknown
        >;

        expect(options['deleteMode']).toBe('filesAndEmptyFolders');
        expect(options).not.toHaveProperty('rmdirs');
      });

      it('keeps a saved deleteMode over rmdirs', () => {
        const config = {
          app: {},
          rclone: { srcFs: ['myremote:old'], rmdirs: true, deleteMode: 'files' },
        };

        const options = mapConfigToFormProfile('delete', config, ctx)['options'] as Record<
          string,
          unknown
        >;

        expect(options['deleteMode']).toBe('files');
      });
    });
  });

  describe('mapFormToConfigProfile', () => {
    it('omits application defaults and restores them when reopening a serve profile', () => {
      const form = mapConfigToFormProfile('serve', { rclone: { fs: 'myremote:' } }, ctx);
      expect(form).toMatchObject({
        autoStart: false,
        cronEnabled: false,
        watchEnabled: false,
        watchDelay: 5,
        watchChangedOnly: false,
        vfsProfile: 'Default',
        filterProfile: 'Default',
        backendProfile: 'Default',
        runtimeRemoteProfile: 'Default',
      });
      const saved = mapFormToConfigProfile('serve', form, formCtx);
      expect(saved).toEqual({ app: {}, rclone: { fs: 'myremote:' } });
      expect(mapConfigToFormProfile('serve', saved, ctx)).toEqual(form);
    });

    it('retains automation overrides, zero delay and named profile links', () => {
      const app = {
        autoStart: true,
        cronEnabled: true,
        cronExpression: '0 0 * * *',
        watchEnabled: true,
        watchDelay: 0,
        watchChangedOnly: true,
        vfsProfile: 'Cached',
        filterProfile: 'Photos',
        backendProfile: 'Fast',
        runtimeRemoteProfile: 'Custom',
      };
      const form = mapConfigToFormProfile('serve', { app, rclone: { fs: 'myremote:' } }, ctx);
      expect(mapFormToConfigProfile('serve', form, formCtx)['app']).toEqual(app);
      expect(
        mapFormToConfigProfile('serve', { ...form, runtimeRemoteProfile: ' Custom ' }, formCtx)[
          'app'
        ]
      ).toEqual(app);
    });

    it.each([true, false])('discards legacy profile tray metadata (%s)', showOnTray => {
      for (const config of [
        { app: { showOnTray }, rclone: { fs: 'myremote:' } },
        { showOnTray, fs: 'myremote:' },
      ]) {
        const form = mapConfigToFormProfile('serve', config, ctx);
        expect(form['showOnTray']).toBeUndefined();
        expect(form['options']).toEqual({ type: 'http' });
        expect(mapFormToConfigProfile('serve', { ...form, showOnTray }, formCtx)).toEqual({
          app: {},
          rclone: { fs: 'myremote:' },
        });
      }
    });

    it('saves the auto-start delay only when it differs from zero', () => {
      const withDelay = mapConfigToFormProfile(
        'mount',
        { app: { autoStart: true, autoStartDelay: 20 }, rclone: { fs: 'myremote:' } },
        ctx
      );
      expect(withDelay).toMatchObject({ autoStart: true, autoStartDelay: 20 });
      expect(mapFormToConfigProfile('mount', withDelay, formCtx)['app']).toEqual({
        autoStart: true,
        autoStartDelay: 20,
      });

      expect(
        mapFormToConfigProfile('mount', { autoStart: true, autoStartDelay: 0 }, formCtx)['app']
      ).toEqual({ autoStart: true });
    });

    it('omits missing, null and empty application values without mutating the form', () => {
      const form = {
        autoStart: null,
        watchDelay: undefined,
        cronExpression: '',
        vfsProfile: '',
        runtimeRemoteProfile: ' ',
      };
      expect(mapFormToConfigProfile('serve', form, formCtx)['app']).toEqual({});
      expect(form).toEqual({
        autoStart: null,
        watchDelay: undefined,
        cronExpression: '',
        vfsProfile: '',
        runtimeRemoteProfile: ' ',
      });
      expect(mapFormToConfigProfile('serve', {}, formCtx)['app']).toEqual({});
    });

    it('should omit mountType when saving standard "mount" type', () => {
      const formValue = {
        autoStart: false,
        source: { type: 'currentRemote', path: 'movies', remote: '' },
        dest: { type: 'local', path: '/mnt/movies', remote: '' },
        options: {
          mountType: 'mount',
          read_only: true,
        },
      };

      const result = mapFormToConfigProfile('mount', formValue, formCtx);
      const rclone = result['rclone'] as Record<string, unknown>;

      expect(rclone['fs']).toBe('myremote:movies');
      expect(rclone['mountPoint']).toBe('/mnt/movies');
      expect(rclone['mountType']).toBeUndefined();
      expect(rclone['read_only']).toBe(true);
    });

    it('should retain mountType when saving "saf" type', () => {
      const formValue = {
        autoStart: true,
        source: { type: 'currentRemote', path: '', remote: '' },
        dest: { type: 'local', path: 'saf://myremote', remote: '' },
        options: {
          mountType: 'saf',
        },
      };

      const result = mapFormToConfigProfile('mount', formValue, formCtx);
      const rclone = result['rclone'] as Record<string, unknown>;

      expect(rclone['fs']).toBe('myremote:');
      expect(rclone['mountPoint']).toBe('saf://myremote');
      expect(rclone['mountType']).toBe('saf');
    });

    it('should serialize multi-source paths for sync', () => {
      const formValue = {
        source: [
          { type: 'local', path: '/home/user/docs', remote: '' },
          { type: 'otherRemote:cloud', path: 'files', remote: 'cloud' },
        ],
        dest: { type: 'currentRemote', path: 'backup', remote: '' },
        options: {
          delete_excluded: true,
        },
      };

      const result = mapFormToConfigProfile('sync', formValue, formCtx);
      const rclone = result['rclone'] as Record<string, unknown>;

      expect(rclone['srcFs']).toEqual(['/home/user/docs', 'cloud:files']);
      expect(rclone['dstFs']).toBe('myremote:backup');
      expect(rclone['delete_excluded']).toBe(true);
    });
  });

  describe('shared operation mapping', () => {
    it('converts legacy paths without leaking them into rclone options', () => {
      const form = mapConfigToFormProfile(
        'sync',
        {
          autoStart: true,
          source: ['myremote:photos'],
          dest: '/backup',
          transfers: 2,
        },
        ctx
      );
      expect(form['options']).toEqual({ transfers: 2 });
      expect(mapFormToConfigProfile('sync', form, formCtx)).toEqual({
        app: { autoStart: true },
        rclone: { srcFs: 'myremote:photos', dstFs: '/backup', transfers: 2 },
      });
    });

    it('preserves local mount sources instead of converting them into remote paths', () => {
      const form = mapConfigToFormProfile(
        'mount',
        {
          rclone: { srcFs: '/tmp/photos', mountPoint: '/mnt/photos' },
        },
        ctx
      );
      expect(form['source']).toEqual({ type: 'local', path: '/tmp/photos', remote: '' });
      expect(mapFormToConfigProfile('mount', form, formCtx)['rclone']).toEqual({
        fs: '/tmp/photos',
        mountPoint: '/mnt/photos',
      });
    });

    it('reads legacy operation blocks without mixing shared options into operation flags', () => {
      const form = mapConfigToFormProfile(
        'sync',
        {
          app: { autoStart: true },
          rclone: {
            sync: { srcFs: ['myremote:a', 'otherremote:b'], dstFs: '/tmp', dry_run: true },
            dry_run: false,
            vfs: { cache_mode: 'full' },
            remotes: { myremote: { region: 'eu' } },
          },
        },
        ctx
      );
      expect(form['options']).toEqual({ dry_run: false });
      expect(mapFormToConfigProfile('sync', form, formCtx)['rclone']).toEqual({
        srcFs: ['myremote:a', 'otherremote:b'],
        dstFs: '/tmp',
        dry_run: false,
      });
    });

    it('preserves multiple URLs and filenames, including punctuation, through both directions', () => {
      const original = {
        srcFs: ["https://example.com/a?x=1&y='two'", 'https://example.com/b'],
        dstFs: '/tmp/photos',
        filenames: ["a'b,c.jpg", 'b.jpg'],
        autoFilename: false,
      };
      const form = mapConfigToFormProfile('copyurl', { rclone: original }, ctx);
      expect(mapFormToConfigProfile('copyurl', form, formCtx)['rclone']).toEqual(original);
    });

    it('handles an empty source list without manufacturing a source', () => {
      const form = mapConfigToFormProfile('sync', { rclone: { srcFs: [], dstFs: '/tmp' } }, ctx);
      expect(form['source']).toEqual([]);
      expect(mapFormToConfigProfile('sync', form, formCtx)['rclone']).toEqual({
        srcFs: '',
        dstFs: '/tmp',
      });
    });
  });

  describe('resolveOptionExamples', () => {
    it('should return explicit examples when defined on option', () => {
      const opt = {
        Name: 'custom',
        FieldName: 'Custom',
        Help: '',
        Type: 'string',
        DefaultStr: '',
        Examples: [{ Value: 'custom_val', Help: 'Custom Help' }],
      };
      const examples = resolveOptionExamples(opt);
      expect(examples.length).toBe(1);
      expect(examples[0].Value).toBe('custom_val');
    });

    it('should provide default examples for Duration type', () => {
      const opt = {
        Name: 'timeout',
        FieldName: 'Timeout',
        Help: '',
        Type: 'Duration',
        DefaultStr: '1m',
      };
      const examples = resolveOptionExamples(opt);
      expect(examples.length).toBeGreaterThan(0);
      expect(examples.some(e => e.Value === '10s')).toBe(true);
      expect(examples.some(e => e.Value === '1h')).toBe(true);
    });

    it('should provide default examples for SizeSuffix type', () => {
      const opt = {
        Name: 'buffer_size',
        FieldName: 'BufferSize',
        Help: '',
        Type: 'SizeSuffix',
        DefaultStr: '16M',
      };
      const examples = resolveOptionExamples(opt);
      expect(examples.length).toBeGreaterThan(0);
      expect(examples.some(e => e.Value === '512k')).toBe(true);
      expect(examples.some(e => e.Value === '1G')).toBe(true);
    });

    it('should provide default examples for bandwidth options or BwTimetable type', () => {
      const opt = {
        Name: 'bwlimit',
        FieldName: 'Bwlimit',
        Help: '',
        Type: 'string',
        DefaultStr: '',
      };
      const examples = resolveOptionExamples(opt);
      expect(examples.length).toBeGreaterThan(0);
      expect(examples.some(e => e.Value === 'off')).toBe(true);
      expect(examples.some(e => e.Value === '10M:50M')).toBe(true);
    });

    it('should return empty array for null/undefined or options without type defaults', () => {
      expect(resolveOptionExamples(null)).toEqual([]);
      expect(resolveOptionExamples(undefined)).toEqual([]);
      expect(
        resolveOptionExamples({
          Name: 'random_key',
          FieldName: 'RandomKey',
          Help: '',
          Type: 'unknown',
          DefaultStr: '',
        })
      ).toEqual([]);
    });
  });

  describe('retargetProfilesRemote', () => {
    const retargetProfile = (
      profile: Record<string, unknown>,
      oldRemote: string,
      newRemote: string
    ): Record<string, unknown> =>
      retargetProfilesRemote({ syncConfigs: { Default: profile } }, oldRemote, newRemote)
        .syncConfigs.Default;
    it('should retarget mount profiles with rclone sub-object', () => {
      const profile = {
        app: { autoStart: true },
        rclone: {
          fs: 'gdrive:myfolder',
          mountPoint: '/mnt/data',
        },
      };

      const result = retargetProfile(profile, 'gdrive', 'gdrive-clone');

      expect((result['rclone'] as Record<string, unknown>)['fs']).toBe('gdrive-clone:myfolder');
      expect((result['rclone'] as Record<string, unknown>)['mountPoint']).toBe('/mnt/data');
    });

    it('should retarget multi-path array sources in sync/copy profiles', () => {
      const profile = {
        app: { autoStart: false },
        rclone: {
          srcFs: ['gdrive:photos', 'otherremote:backup', 'local:/data'],
          dstFs: 'gdrive:destination',
        },
      };

      const result = retargetProfile(profile, 'gdrive', 'gdrive-clone');
      const rclone = result['rclone'] as Record<string, unknown>;

      expect(rclone['srcFs']).toEqual(['gdrive-clone:photos', 'otherremote:backup', 'local:/data']);
      expect(rclone['dstFs']).toBe('gdrive-clone:destination');
    });

    it('should retarget bisync profiles path1 and path2', () => {
      const profile = {
        rclone: {
          path1: 'gdrive:folder1',
          path2: 'gdrive:folder2',
        },
      };

      const result = retargetProfile(profile, 'gdrive', 'gdrive-clone');
      const rclone = result['rclone'] as Record<string, unknown>;

      expect(rclone['path1']).toBe('gdrive-clone:folder1');
      expect(rclone['path2']).toBe('gdrive-clone:folder2');
    });

    it('should retarget scoped runtimeRemote profiles', () => {
      const profile = {
        gdrive: { chunk_size: '64M', upload_cutoff: '256M' },
      };

      const result = retargetProfilesRemote(
        { runtimeRemoteConfigs: { Default: profile } },
        'gdrive',
        'gdrive-clone'
      ).runtimeRemoteConfigs.Default;

      expect(result).toEqual({
        'gdrive-clone': { chunk_size: '64M', upload_cutoff: '256M' },
      });
    });

    it('should retarget flat path keys', () => {
      const profile = {
        fs: 'gdrive:root',
      };

      const result = retargetProfile(profile, 'gdrive', 'gdrive-clone');

      expect(result['fs']).toBe('gdrive-clone:root');
    });

    it('should return unmodified profile if oldRemote is not found or matches newRemote', () => {
      const profile = { rclone: { fs: 'other:path' } };
      expect(retargetProfile(profile, 'gdrive', 'gdrive-clone')).toEqual(profile);
      expect(retargetProfile(profile, 'gdrive', 'gdrive')).toEqual(profile);
    });

    it('should retarget all sections in RemoteSettings via retargetProfilesRemote', () => {
      type ProfileSection = Record<
        string,
        { app?: Record<string, unknown>; rclone?: Record<string, unknown> }
      >;
      const settings = {
        mountConfigs: {
          Default: {
            app: { autoStart: true },
            rclone: { fs: 'gdrive:media', mountPoint: '/media' },
          },
        } as ProfileSection,
        syncConfigs: {
          Backup: {
            app: { autoStart: false },
            rclone: { srcFs: ['gdrive:docs'], dstFs: '/local/backup' },
          },
        } as ProfileSection,
        runtimeRemoteConfigs: {
          gdrive: { gdrive: { chunk_size: '32M' } },
        },
      };

      const result = retargetProfilesRemote(settings, 'gdrive', 'gdrive-clone');

      expect(result.mountConfigs['Default']?.rclone?.['fs']).toBe('gdrive-clone:media');
      expect(result.syncConfigs['Backup']?.rclone?.['srcFs']).toEqual(['gdrive-clone:docs']);
      expect(result.runtimeRemoteConfigs['gdrive']).toEqual({
        'gdrive-clone': { chunk_size: '32M' },
      });
      expect(Object.keys(result.runtimeRemoteConfigs)).toEqual(['gdrive']);
    });

    it('preserves profile names and links while retargeting runtime scopes and paths', () => {
      const settings = {
        syncConfigs: {
          app: {
            app: { runtimeRemoteProfile: 'app' },
            rclone: {
              srcFs: ['app:photos', 'other:docs'],
              dstFs: '/backup',
              remotes: { app: { region: 'us' }, other: { region: 'eu' } },
            },
          },
        },
        runtimeRemoteConfigs: { app: { app: { region: 'us' }, other: { region: 'eu' } } },
      };
      const original = structuredClone(settings);
      const cloned = retargetProfilesRemote(settings, 'app', 'new-drive');
      expect(cloned.syncConfigs.app.app).toEqual({ runtimeRemoteProfile: 'app' });
      expect(cloned.syncConfigs.app.rclone.srcFs).toEqual(['new-drive:photos', 'other:docs']);
      expect(cloned.syncConfigs.app.rclone.remotes).toEqual({
        'new-drive': { region: 'us' },
        other: { region: 'eu' },
      });
      expect(cloned.runtimeRemoteConfigs.app).toEqual({
        'new-drive': { region: 'us' },
        other: { region: 'eu' },
      });
      expect(settings).toEqual(original);
    });
  });

  describe('findProfileKey', () => {
    it('prefers an exact match', () => {
      expect(findProfileKey({ Default: {}, default: {}, Fast: {} }, 'Default')).toBe('Default');
      expect(findProfileKey({ Fast: {} }, 'Fast')).toBe('Fast');
    });

    it('finds the lowercase default profile stored by releases up to 0.3.3', () => {
      expect(findProfileKey({ default: {}, Fast: {} }, 'Default')).toBe('default');
      expect(findProfileKey({ default: {} }, 'default')).toBe('default');
    });

    it('does not treat other profile names case-insensitively', () => {
      expect(findProfileKey({ Fast: {} }, 'fast')).toBeUndefined();
      expect(findProfileKey({ Fast: {} }, 'Default')).toBeUndefined();
    });

    it('handles missing maps', () => {
      expect(findProfileKey(undefined, 'Default')).toBeUndefined();
      expect(findProfileKey(null, 'Default')).toBeUndefined();
    });
  });

  describe('optionKey', () => {
    it('uses the name, then the field name, then nothing', () => {
      expect(optionKey({ Name: 'allow_other', FieldName: 'AllowOther' })).toBe('allow_other');
      expect(optionKey({ Name: '', FieldName: 'AllowOther' })).toBe('AllowOther');
      expect(optionKey({ Name: '', FieldName: '' })).toBe('');
    });
  });
});
