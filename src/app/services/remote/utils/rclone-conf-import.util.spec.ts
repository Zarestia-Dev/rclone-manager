import { describe, expect, it } from 'vitest';
import {
  confSections,
  parseRcloneConfSection,
  pasteError,
  sectionText,
} from './rclone-conf-import.util';

describe('parseRcloneConfSection', () => {
  it('reads the name, type and options of one section', () => {
    const result = parseRcloneConfSection(
      [
        '[my-s3]',
        'type = s3',
        'provider = Minio',
        'endpoint = s3.example.com',
        'access_key_id = AKID',
        'secret_access_key = SECRET',
      ].join('\n')
    );
    expect(result).toEqual({
      ok: true,
      remote: {
        name: 'my-s3',
        type: 's3',
        options: {
          provider: 'Minio',
          endpoint: 's3.example.com',
          access_key_id: 'AKID',
          secret_access_key: 'SECRET',
        },
      },
    });
  });

  it('keeps values exactly as rclone stores them', () => {
    const token = '{"access_token":"a=b","expiry":"2026-12-18T10:00:00Z"}';
    const result = parseRcloneConfSection(
      `[drive]\ntype = drive\ntoken = ${token}\npass = 8w1Qx-obscured==\n`
    );
    expect(result.ok && result.remote.options).toEqual({ token, pass: '8w1Qx-obscured==' });
  });

  it('skips comments, blank lines, Windows line ends and a byte order mark', () => {
    const result = parseRcloneConfSection(
      '\uFEFF# exported\r\n\r\n; note\r\n[ my remote ]\r\ntype=sftp\r\nhost = h\r\n'
    );
    expect(result).toEqual({
      ok: true,
      remote: { name: 'my remote', type: 'sftp', options: { host: 'h' } },
    });
  });

  it('keeps an empty value', () => {
    const result = parseRcloneConfSection('[r]\ntype = s3\nregion =\n');
    expect(result.ok && result.remote.options).toEqual({ region: '' });
  });

  it('asks for a section when the input is blank', () => {
    expect(parseRcloneConfSection(' \n ')).toEqual({ ok: false, error: { key: 'noSection' } });
  });

  it('rejects an encrypted config', () => {
    expect(
      parseRcloneConfSection('# Encrypted rclone configuration File\n\nRCLONE_ENCRYPT_V0:\nabc')
    ).toEqual({
      ok: false,
      error: { key: 'encrypted' },
    });
  });

  it('rejects options without a section header', () => {
    expect(parseRcloneConfSection('type = s3\n')).toEqual({
      ok: false,
      error: { key: 'noSection' },
    });
  });

  it('rejects more than one section', () => {
    expect(parseRcloneConfSection('[a]\ntype = s3\n[b]\ntype = drive\n')).toEqual({
      ok: false,
      error: { key: 'multipleSections' },
    });
  });

  it('names the line that is not key = value', () => {
    expect(parseRcloneConfSection('[a]\ntype = s3\nnot an option\n')).toEqual({
      ok: false,
      error: { key: 'invalidLine', line: 3 },
    });
    expect(parseRcloneConfSection('[a]\n= value\n')).toEqual({
      ok: false,
      error: { key: 'invalidLine', line: 2 },
    });
  });

  it('rejects a section without a type', () => {
    expect(parseRcloneConfSection('[a]\nhost = h\n')).toEqual({
      ok: false,
      error: { key: 'noType' },
    });
  });
});

describe('confSections', () => {
  it('takes a line as a section only when it starts with [ and ends with ]', () => {
    const text = '[a]b]\ntype = local\n[c] # note\n[ d ]\n[]\n';
    expect(confSections(text).map(section => section.name)).toEqual(['a]b', 'd']);
  });

  it('reads the remotes of a file from its section lines only', () => {
    expect(confSections('# [no]\n[a]\ntype = x\ntype = y\n  [b c ]\nkey = [not]\n[]\n')).toEqual([
      { name: 'a', type: 'x', line: 2 },
      { name: 'b c', type: '', line: 5 },
    ]);
    expect(confSections('')).toEqual([]);
  });
});

describe('sectionText', () => {
  it("cuts a remote's section out of the text", () => {
    const text = '[a]\ntype = x\nkey = 1\n\n[b]\ntype = y\n';
    expect(sectionText(text, 'a')).toBe('[a]\ntype = x\nkey = 1');
    expect(sectionText(text, 'b')).toBe('[b]\ntype = y');
    expect(sectionText(text, 'c')).toBeNull();
    expect(sectionText('[a]\r\ntype = x\r\n\r\n[a]\r\ntype = z', 'a')).toBe('[a]\r\ntype = x');
    expect(sectionText('# [a]\n[a ]\nx = 1', 'a')).toBe('[a ]\nx = 1');
  });
});

describe('pasteError', () => {
  it('takes what looks like remote sections and asks nothing more of it', () => {
    expect(pasteError('[a]\ntype = drive\n')).toBeNull();
    expect(pasteError('# note\n[a]\nx = 1\n\n[b]\n; c\ny = 2')).toBeNull();
    expect(pasteError('[a]')).toBeNull();
    expect(pasteError('')).toEqual({ key: 'noSection' });
    expect(pasteError('type = drive\n[a]')).toEqual({ key: 'noSection' });
    expect(pasteError('[a]\nnot a line')).toEqual({ key: 'invalidLine', line: 2 });
    expect(pasteError('RCLONE_ENCRYPT_V0:\nabc')).toEqual({ key: 'invalidLine', line: 1 });
  });
});
