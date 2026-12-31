import { marked } from 'marked';

/** The links and media of a previewed file, by the attribute that holds their address. */
const LINKS: [selector: string, attribute: string][] = [
  ['img[src], video[src], audio[src], source[src]', 'src'],
  ['video[poster]', 'poster'],
  ['link[rel~="stylesheet"][href], a[href]', 'href'],
];

/** An address with a host or a scheme of its own, or an anchor. `http:/path` has no host. */
const NOT_A_FILE = /^(?:(?:https?:)?\/\/|#|(?!https?:)[a-z][a-z\d+.-]*:)/i;

/** File names are percent-encoded in a link; a name with a bare `%` is meant as it is. */
function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * Points every link that names no host at a file through `resolvePath`. That includes `/path`: a
 * previewed file must not reach the API, which has the same origin as the page.
 */
function resolveLinks(doc: Document, resolvePath: (path: string) => string): void {
  for (const [selector, attribute] of LINKS) {
    for (const element of doc.querySelectorAll(selector)) {
      const url = element.getAttribute(attribute)?.trim();
      if (!url || NOT_A_FILE.test(url)) continue;
      element.setAttribute(attribute, resolvePath(decodePath(url)));
    }
  }
  // srcset needs a dedicated parser. Do not let unresolved candidates request app URLs.
  doc.querySelectorAll('[srcset]').forEach(element => element.removeAttribute('srcset'));
}

/** Markdown as HTML with its links resolved. Not sanitized: bind it as a plain string. */
export function prepareMarkdownPreview(
  source: string,
  resolvePath: (path: string) => string
): string {
  const doc = new DOMParser().parseFromString(marked.parse(source, { async: false }), 'text/html');
  resolveLinks(doc, resolvePath);
  return doc.body.innerHTML;
}

/** Prepare a static document for an opaque-origin, sandboxed srcdoc iframe. */
export function prepareHtmlPreview(source: string, resolvePath: (path: string) => string): string {
  const doc = new DOMParser().parseFromString(source, 'text/html');
  // Keep HTML/CSS presentation while removing active content and document redirects.
  doc
    .querySelectorAll('script, iframe, frame, frameset, object, embed, base, meta[http-equiv]')
    .forEach(element => element.remove());
  for (const element of doc.querySelectorAll('*')) {
    for (const attribute of [...element.attributes]) {
      if (/^on/i.test(attribute.name) || attribute.name === 'srcdoc')
        element.removeAttribute(attribute.name);
    }
  }

  resolveLinks(doc, resolvePath);
  // In a srcdoc document a bare `#section` would point at the page around it.
  doc
    .querySelectorAll('a[href^="#"]')
    .forEach(link => link.setAttribute('href', `about:srcdoc${link.getAttribute('href')}`));
  const policy = doc.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content =
    "default-src 'none'; img-src http: https: data: blob: local-asset: rclone:; style-src 'unsafe-inline' http: https: local-asset: rclone:; font-src http: https: data: local-asset: rclone:; media-src http: https: data: blob: local-asset: rclone:; form-action 'none'; base-uri 'none'";
  const referrer = doc.createElement('meta');
  referrer.name = 'referrer';
  referrer.content = 'no-referrer';
  const defaults = doc.createElement('style');
  defaults.textContent =
    ':root { color-scheme: light; } body { background: Canvas; color: CanvasText; }';
  doc.head.prepend(policy, referrer, defaults);
  if (!doc.querySelector('meta[name="viewport"]')) {
    const viewport = doc.createElement('meta');
    viewport.name = 'viewport';
    viewport.content = 'width=device-width, initial-scale=1';
    doc.head.append(viewport);
  }
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}
