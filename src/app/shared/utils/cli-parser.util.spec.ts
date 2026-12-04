import { describe, expect, it } from 'vitest';
import {
  tokenize,
  hasMacro,
  stripQuotes,
  isRcloneBinary,
  isFlagToken,
  parseCLI,
} from './cli-parser.util';

describe('cli-parser.util', () => {
  describe('tokenize', () => {
    it('splits CLI by spaces', () => {
      expect(tokenize('rclone sync source:path dest:path')).toEqual([
        'rclone',
        'sync',
        'source:path',
        'dest:path',
      ]);
    });

    it('respects double and single quotes', () => {
      expect(tokenize('rclone copy "source path" \'dest path\'')).toEqual([
        'rclone',
        'copy',
        'source path',
        'dest path',
      ]);
    });

    it('handles backslash line continuations', () => {
      expect(tokenize('rclone copy \\\n  src: \\\n  dst:')).toEqual([
        'rclone',
        'copy',
        'src:',
        'dst:',
      ]);
    });

    it('preserves spaces in subshells and backticks', () => {
      expect(tokenize('rclone sync src: /backup/$(date +%Y-%m-%d) `echo test`')).toEqual([
        'rclone',
        'sync',
        'src:',
        '/backup/$(date +%Y-%m-%d)',
        '`echo test`',
      ]);
    });

    it('keeps an escaped space inside a word', () => {
      expect(tokenize('rclone sync ~/My\\ Files remote:')).toEqual([
        'rclone',
        'sync',
        '~/My Files',
        'remote:',
      ]);
    });

    it('keeps the trailing backslash of a Windows path', () => {
      expect(tokenize('rclone sync C:\\data\\ remote:')).toEqual([
        'rclone',
        'sync',
        'C:\\data\\',
        'remote:',
      ]);
    });

    it('continues a command after ^ (cmd) or a backtick (PowerShell) at the end of a line', () => {
      expect(tokenize('rclone copy src: ^\r\n  dst:')).toEqual(['rclone', 'copy', 'src:', 'dst:']);
      expect(tokenize('rclone copy src: `\n  dst:')).toEqual(['rclone', 'copy', 'src:', 'dst:']);
    });

    it('does not take the closing backtick of a macro for a line continuation', () => {
      expect(tokenize('rclone copy src: dst_`date`\n--dry-run')).toEqual([
        'rclone',
        'copy',
        'src:',
        'dst_`date`',
        '--dry-run',
      ]);
    });

    it('ignores comments starting with #', () => {
      expect(tokenize('rclone sync src: dst: # this is a comment\n--dry-run')).toEqual([
        'rclone',
        'sync',
        'src:',
        'dst:',
        '--dry-run',
      ]);
    });
  });

  describe('hasMacro', () => {
    it('detects macro expansions', () => {
      expect(hasMacro('backup_$(date +%s)')).toBe(true);
      expect(hasMacro('backup_`date`')).toBe(true);
      expect(hasMacro('backup_normal')).toBe(false);
    });
  });

  describe('stripQuotes', () => {
    it('strips surrounding quotes', () => {
      expect(stripQuotes('"hello"')).toBe('hello');
      expect(stripQuotes("'hello'")).toBe('hello');
      expect(stripQuotes('hello')).toBe('hello');
      expect(stripQuotes('"')).toBe('"');
    });
  });

  describe('isRcloneBinary & isFlagToken', () => {
    it('detects rclone executable names', () => {
      expect(isRcloneBinary('rclone')).toBe(true);
      expect(isRcloneBinary('rclone.exe')).toBe(true);
      expect(isRcloneBinary('/usr/bin/rclone')).toBe(true);
      expect(isRcloneBinary('C:\\bin\\rclone.exe')).toBe(true);
      expect(isRcloneBinary('rsync')).toBe(false);
    });

    it('detects flag tokens', () => {
      expect(isFlagToken('--dry-run')).toBe(true);
      expect(isFlagToken('-v')).toBe(true);
      expect(isFlagToken('-vvv')).toBe(true);
      expect(isFlagToken('-')).toBe(false);
      expect(isFlagToken('src:')).toBe(false);
    });
  });

  describe('parseCLI', () => {
    const bools = new Set(['dry-run', 'progress', 'verbose']);

    it('parses verbs, paths, and flags', () => {
      const cli = 'rclone sync /src /dst --dry-run --bwlimit=10M';
      const parsed = parseCLI(cli, bools);
      expect(parsed.verb).toBe('sync');
      expect(parsed.sourcePath).toBe('/src');
      expect(parsed.destPath).toBe('/dst');
      expect(parsed.flags.length).toBe(2);
      expect(parsed.flags[0].key).toBe('dry-run');
      expect(parsed.flags[0].value).toBe(true);
      expect(parsed.flags[1].key).toBe('bwlimit');
      expect(parsed.flags[1].value).toBe('10M');
    });

    it('handles wrappers like sudo', () => {
      const cli = 'sudo rclone copy /src /dst -P';
      const parsed = parseCLI(cli, bools);
      expect(parsed.verb).toBe('copy');
      expect(parsed.sourcePath).toBe('/src');
      expect(parsed.destPath).toBe('/dst');
      expect(parsed.flags[0].key).toBe('P');
      expect(parsed.flags[0].value).toBe(true);
    });

    it('parses mount and mountSubtypes', () => {
      const cli = 'rclone cmount remote: /mnt/remote';
      const parsed = parseCLI(cli, bools);
      expect(parsed.verb).toBe('mount');
      expect(parsed.mountSubtype).toBe('cmount');
    });

    it('detects macros in flag values', () => {
      const cli = 'rclone copy src: dst: --log-file=/logs/$(date).log';
      const parsed = parseCLI(cli, bools);
      expect(parsed.flags[0].hasMacro).toBe(true);
    });

    it('keeps the raw text, key and value of a flag', () => {
      const parsed = parseCLI(
        'rclone sync source:path dest:path --max-delete 50 --track-renames',
        new Set(['track-renames'])
      );
      expect(parsed.flags).toEqual([
        { raw: '--max-delete 50', key: 'max-delete', value: '50', hasMacro: false },
        { raw: '--track-renames', key: 'track-renames', value: true, hasMacro: false },
      ]);
    });

    it('matches a boolean flag whichever of - and _ the option list uses', () => {
      const parsed = parseCLI(
        'rclone sync source:path dest:path --track-renames',
        new Set(['track_renames'])
      );
      expect(parsed.flags[0].value).toBe(true);
    });

    it('takes a value after = and strips its quotes', () => {
      const parsed = parseCLI(
        'rclone sync a: b: --backup-dir=dest:/archive --exclude-from="/path/to/list.txt"',
        new Set()
      );
      expect(parsed.flags.map(f => [f.key, f.value])).toEqual([
        ['backup-dir', 'dest:/archive'],
        ['exclude-from', '/path/to/list.txt'],
      ]);
    });

    it('parses mount2, cmount and nfsmount as mount with their subtype', () => {
      for (const verb of ['mount', 'mount2', 'cmount', 'nfsmount']) {
        const parsed = parseCLI(
          `rclone ${verb} remote:path /mnt/point --vfs-cache-mode full`,
          new Set()
        );
        expect(parsed.verb).toBe('mount');
        expect(parsed.mountSubtype).toBe(verb);
        expect(parsed.sourcePath).toBe('remote:path');
        expect(parsed.destPath).toBe('/mnt/point');
        expect(parsed.flags[0]).toMatchObject({ key: 'vfs-cache-mode', value: 'full' });
      }
    });

    it('parses the serve type and keeps the address with its colon', () => {
      const parsed = parseCLI('rclone serve http remote:path --addr :8080', new Set());
      expect(parsed.verb).toBe('serve');
      expect(parsed.serveSubtype).toBe('http');
      expect(parsed.sourcePath).toBe('remote:path');
      expect(parsed.destPath).toBeUndefined();
      expect(parsed.flags[0]).toMatchObject({ key: 'addr', value: ':8080' });
    });

    it('skips every word before the rclone binary', () => {
      for (const prefix of ['sudo -u backup', 'FOO=bar', 'nice -n 5 /usr/bin/env', 'wsl']) {
        const parsed = parseCLI(`${prefix} rclone copy /src /dst`, bools);
        expect(parsed).toMatchObject({ verb: 'copy', sourcePath: '/src', destPath: '/dst' });
      }
    });

    it('does not take a later path that ends in /rclone for the binary', () => {
      const parsed = parseCLI('sync /data /backups/rclone', bools);
      expect(parsed).toMatchObject({
        verb: 'sync',
        sourcePath: '/data',
        destPath: '/backups/rclone',
      });
    });

    it('keeps a connection string with quoted colons as one path', () => {
      const parsed = parseCLI(
        `rclone sync ':drive,scope=drive.readonly,root_folder_id=1Ab:Projeler' ':s3,endpoint="https://minio.example.com",region=us-east-1:bucket/dir' --dry-run`,
        bools
      );
      expect(parsed.sourcePath).toBe(':drive,scope=drive.readonly,root_folder_id=1Ab:Projeler');
      expect(parsed.destPath).toBe(
        ':s3,endpoint="https://minio.example.com",region=us-east-1:bucket/dir'
      );
      expect(parsed.flags).toHaveLength(1);
    });
  });

  describe('a long command with every kind of flag', () => {
    const command = String.raw`rclone sync \
  ':drive,scope=drive.readonly,impersonate=me@corp.com:Projeler' \
  ':s3,provider=Minio,endpoint="https://minio.example.com":bucket/projeler' \
  --transfers 16 --fast-list --order-by size,ascending \
  --exclude '*.tmp' --exclude '.DS_Store' \
  --backup-dir ':s3,endpoint="https://minio.example.com":bucket/arsiv' \
  --suffix ".$(date +%F)" --bwlimit "08:00,512k 18:00,off 23:00,10M" \
  --log-file "/var/log/rclone/sync-$(date +%F).log" -P \
  --dry-run`;

    it('reads both paths, every flag and the macros', () => {
      const parsed = parseCLI(command, new Set(['fast-list', 'dry-run']));
      expect(parsed.verb).toBe('sync');
      expect(parsed.sourcePath).toBe(
        ':drive,scope=drive.readonly,impersonate=me@corp.com:Projeler'
      );
      expect(parsed.flags.map(f => f.key)).toEqual([
        'transfers',
        'fast-list',
        'order-by',
        'exclude',
        'exclude',
        'backup-dir',
        'suffix',
        'bwlimit',
        'log-file',
        'P',
        'dry-run',
      ]);
      expect(parsed.flags.find(f => f.key === 'bwlimit')?.value).toBe(
        '08:00,512k 18:00,off 23:00,10M'
      );
      expect(parsed.flags.filter(f => f.hasMacro).map(f => f.key)).toEqual(['suffix', 'log-file']);
    });
  });
});
