import { ServeListItem } from '@app/types';
import { isLoopbackHost, urlHost } from './wizard.util';

/** What a client opens each serve type with: WebDAV, S3 and restic are all spoken over HTTP. */
const SCHEMES: Readonly<Record<string, string>> = {
  http: 'http',
  webdav: 'http',
  s3: 'http',
  restic: 'http',
  ftp: 'ftp',
  sftp: 'sftp',
};

/**
 * The URL a serve is opened with from here. Null for a protocol without one, and for a serve that
 * only listens to the machine rclone runs on while that is another one.
 *
 * @param rcloneHost the host the machine rclone runs on is reached with
 */
export function serveUrl({ addr, params }: ServeListItem, rcloneHost: string): string | null {
  const scheme = SCHEMES[params.type.toLowerCase()];
  const [, host, port] = /^(.*):(\d+)$/.exec(addr) ?? [];
  if (!scheme || !port) return null;
  if (isLoopbackHost(host) && !isLoopbackHost(rcloneHost)) return null;

  const everyAddress = host === '' || host === '0.0.0.0' || host === '[::]';
  const { baseurl, cert } = params as { baseurl?: string; cert?: string };
  const base = baseurl?.replace(/^\/+|\/+$/g, '');
  return (
    `${scheme === 'http' && cert ? 'https' : scheme}://` +
    `${everyAddress ? urlHost(rcloneHost) : host}:${port}` +
    (base ? `/${base}/` : '')
  );
}
