import { describe, expect, it } from 'vitest';
import { ServeListItem } from '@app/types';
import { serveUrl } from './serve-url.util';

const serve = (addr: string, type = 'http', params: object = {}): ServeListItem => ({
  id: 'serve-1',
  addr,
  params: { fs: 'drive:', type, ...params },
});

describe('serveUrl', () => {
  it.each([
    // rclone here
    ['127.0.0.1:8080', '127.0.0.1', 'http://127.0.0.1:8080'],
    ['[::]:8080', '127.0.0.1', 'http://127.0.0.1:8080'],
    ['0.0.0.0:8080', '127.0.0.1', 'http://127.0.0.1:8080'],
    ['[::1]:8080', 'localhost', 'http://[::1]:8080'],
    ['192.168.1.5:8080', '127.0.0.1', 'http://192.168.1.5:8080'],
    // rclone on another machine
    ['[::]:8080', 'nas.local', 'http://nas.local:8080'],
    ['[::]:8080', 'fd00::5', 'http://[fd00::5]:8080'],
    ['10.0.0.7:8080', 'nas.local', 'http://10.0.0.7:8080'],
    ['127.0.0.1:8080', 'nas.local', null],
    // A socket file has no port.
    ['/run/serve.sock', '127.0.0.1', null],
  ])('opens %s with rclone on %s as %s', (addr, rcloneHost, url) => {
    expect(serveUrl(serve(addr), rcloneHost)).toBe(url);
  });

  it.each([
    ['webdav', 'http://127.0.0.1:8080'],
    ['s3', 'http://127.0.0.1:8080'],
    ['restic', 'http://127.0.0.1:8080'],
    ['ftp', 'ftp://127.0.0.1:8080'],
    ['sftp', 'sftp://127.0.0.1:8080'],
    ['nfs', null],
    ['dlna', null],
  ])('opens a %s serve as %s', (type, url) => {
    expect(serveUrl(serve('127.0.0.1:8080', type), '127.0.0.1')).toBe(url);
  });

  it('follows a certificate and a base path', () => {
    const options = { cert: '/etc/cert.pem', baseurl: '/files' };
    expect(serveUrl(serve('[::]:443', 'webdav', options), 'nas')).toBe('https://nas:443/files/');
  });
});
