import { inject, Pipe, PipeTransform } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ANSI_SEQUENCE } from '../utils/ansi.util';

/** The theme's text colours, readable in light and dark. Black, white and grey stay plain text. */
const ANSI_COLORS: readonly (string | undefined)[] = [
  undefined,
  'var(--warn-color-text)',
  'var(--primary-color-text)',
  'var(--yellow-text)',
  'var(--accent-color-text)',
  'var(--purple-text)',
  'var(--accent-color-text)',
];

@Pipe({
  name: 'ansiToHtml',
})
export class AnsiToHtmlPipe implements PipeTransform {
  private readonly sanitizer = inject(DomSanitizer);

  transform(value: string): SafeHtml {
    if (!value) return '';
    const escaped = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    let color: string | undefined;
    let bold = false;
    // A style lasts until a code changes it, so each one closes the span before it.
    const html = escaped.replace(ANSI_SEQUENCE, (_match, codes?: string) => {
      if (codes === undefined) return '';
      for (const code of codes.split(';').map(Number)) {
        // 256 and true colours: the numbers after these are the colour itself.
        if (code === 38 || code === 48) break;
        if (code === 0) {
          color = undefined;
          bold = false;
        } else if (code === 1) bold = true;
        else if (code === 22) bold = false;
        else if (code === 39) color = undefined;
        else if (code >= 30 && code <= 37) color = ANSI_COLORS[code - 30];
        else if (code >= 90 && code <= 97) color = ANSI_COLORS[code - 90];
      }
      const style = [color && `color: ${color}`, bold && 'font-weight: 700'].filter(Boolean);
      return `</span><span${style.length ? ` style="${style.join('; ')}"` : ''}>`;
    });
    return this.sanitizer.bypassSecurityTrustHtml(`<span>${html}</span>`);
  }
}
