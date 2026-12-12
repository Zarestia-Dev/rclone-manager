import { Pipe, PipeTransform, inject } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { highlightParts } from 'src/app/services/remote/utils/remote-config.utils';

@Pipe({
  name: 'linebreaks',
  pure: true,
})
export class LineBreaksPipe implements PipeTransform {
  private sanitizer = inject(DomSanitizer);

  /** `highlight` is a search query: what it matches in the text is wrapped in `<mark>`. */
  transform(value: string | null | undefined, highlight = ''): SafeHtml {
    if (!value || typeof value !== 'string') {
      return '';
    }

    // First, escape all HTML to prevent XSS
    let html = this.escapeHtml(value.trim());

    // Now apply safe transformations on escaped content

    // Process markdown bold **text** - safe because content is already escaped
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

    // Process markdown italic *text* (but not **text**)
    html = html.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>');

    // Process inline code `code`
    html = html.replace(/`(.+?)`/g, '<code>$1</code>');

    // Process markdown links [text](url) - validate URLs first. They come before bare URLs, or
    // the URL of a markdown link would be turned into a link inside the link.
    html = this.linkifyMarkdownLinks(html);

    // Process URLs - safely capture and create links
    html = this.linkifyUrls(html);

    // Replace line breaks (\n, \r\n, \r) with <br> - handle both literal \n and actual line breaks
    html = html.replace(/\\n|\\r\\n|\\r|\r\n|\r|\n/g, '<br>');

    // Replace tabs with non-breaking spaces
    html = html.replace(/\t/g, '&nbsp;&nbsp;&nbsp;&nbsp;');

    if (highlight) html = this.markMatches(html, highlight);

    // Use bypassSecurityTrustHtml safely - content is already escaped, only safe tags added
    return this.sanitizer.bypassSecurityTrustHtml(html);
  }

  /** Marks the query in the text between tags, never inside a tag or in the middle of an entity. */
  private markMatches(html: string, query: string): string {
    return html
      .split(/(<[^>]*>|&[#a-z0-9]+;)/i)
      .map((piece, index) =>
        index % 2
          ? piece
          : highlightParts(piece, query)
              .map(part => (part.hit ? `<mark>${part.text}</mark>` : part.text))
              .join('')
      )
      .join('');
  }

  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  private linkifyUrls(html: string): string {
    // Match URLs and replace with safe anchor tags, outside the links that are there already
    return html
      .split(/(<a\b[^>]*>.*?<\/a>)/s)
      .map((piece, index) =>
        index % 2
          ? piece
          : piece.replace(/(https?:\/\/[^\s<>")]+|ftp:\/\/[^\s<>")]+)/g, url =>
              this.createSafeLink(url, url)
            )
      )
      .join('');
  }

  private linkifyMarkdownLinks(html: string): string {
    // Match markdown links [text](url)
    return html.replace(/\[(.+?)\]\(([^)]+)\)/g, (match, text, url) => {
      if (this.isValidUrl(url)) {
        return this.createSafeLink(url, text);
      }
      return match; // Return original if URL is invalid
    });
  }

  private createSafeLink(href: string, text: string): string {
    if (!this.isValidUrl(href)) {
      return text;
    }
    // Create link with security attributes
    return `<a href="${this.escapeAttribute(
      href
    )}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  }

  private isValidUrl(url: string): boolean {
    try {
      // Only allow http, https, ftp protocols
      const parsed = new URL(url, window.location.origin);
      return /^(https?|ftp):/.test(parsed.protocol);
    } catch {
      return false;
    }
  }

  private escapeAttribute(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/'/g, '&#39;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
}
