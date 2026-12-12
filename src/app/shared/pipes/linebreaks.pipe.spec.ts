import { TestBed } from '@angular/core/testing';
import { DomSanitizer } from '@angular/platform-browser';
import { describe, it, expect, beforeEach } from 'vitest';
import { LineBreaksPipe } from './linebreaks.pipe';

describe('LineBreaksPipe', () => {
  let pipe: LineBreaksPipe;
  let sanitizer: DomSanitizer;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [LineBreaksPipe],
    });
    pipe = TestBed.inject(LineBreaksPipe);
    sanitizer = TestBed.inject(DomSanitizer);
  });

  it('should return empty string for null, undefined, or empty values', () => {
    expect(pipe.transform('')).toBe('');
    expect(pipe.transform(null)).toBe('');
    expect(pipe.transform(undefined)).toBe('');
  });

  it('should escape HTML characters without allocating DOM nodes', () => {
    const raw = '<img src=x onerror="alert(\'xss\')" & test>';
    const result = pipe.transform(raw);
    const sanitizedHtml = sanitizer.sanitize(1, result) ?? '';
    expect(sanitizedHtml).toContain('&lt;img');
    expect(sanitizedHtml).toContain('&amp; test&gt;');
    expect(sanitizedHtml).not.toContain('<img');
  });

  it('should convert newlines to <br> tags', () => {
    const raw = 'line 1\nline 2\r\nline 3';
    const result = pipe.transform(raw);
    const sanitizedHtml = sanitizer.sanitize(1, result) ?? '';
    expect(sanitizedHtml).toContain('line 1<br>line 2<br>line 3');
  });

  it('should convert markdown bold, italic, and inline code', () => {
    const raw = '**bold** *italic* `code`';
    const result = pipe.transform(raw);
    const sanitizedHtml = sanitizer.sanitize(1, result) ?? '';
    expect(sanitizedHtml).toContain('<strong>bold</strong>');
    expect(sanitizedHtml).toContain('<em>italic</em>');
    expect(sanitizedHtml).toContain('<code>code</code>');
  });

  it('should transform plain URLs into safe anchor tags', () => {
    const raw = 'Visit https://rclone.org for info';
    const result = pipe.transform(raw);
    const sanitizedHtml = sanitizer.sanitize(1, result) ?? '';
    expect(sanitizedHtml).toContain('href="https://rclone.org"');
    expect(sanitizedHtml).toContain('target="_blank"');
    expect(sanitizedHtml).toContain('rel="noopener noreferrer"');
  });

  it('makes one link of a markdown link and one of a bare URL beside it', () => {
    const result = sanitizer.sanitize(
      1,
      pipe.transform('[docs](https://rclone.org/docs) and https://rclone.org/faq')
    );
    expect(result).toBe(
      '<a href="https://rclone.org/docs" target="_blank" rel="noopener noreferrer">docs</a> and <a href="https://rclone.org/faq" target="_blank" rel="noopener noreferrer">https://rclone.org/faq</a>'
    );
  });

  describe('highlight', () => {
    const html = (raw: string, highlight: string): string =>
      sanitizer.sanitize(1, pipe.transform(raw, highlight)) ?? '';

    it('marks what a search query matches in the text', () => {
      expect(html('Keep a local copy', 'LOCAL')).toBe('Keep a <mark>local</mark> copy');
    });

    it('marks inside bold, code and links without touching their markup', () => {
      expect(html('**bold** `code`', 'bold code')).toBe(
        '<strong><mark>bold</mark></strong> <code><mark>code</mark></code>'
      );
      expect(html('See [the docs](https://rclone.org/docs)', 'docs')).toBe(
        'See <a href="https://rclone.org/docs" target="_blank" rel="noopener noreferrer">the <mark>docs</mark></a>'
      );
    });

    it('does not break an entity or a tag a word happens to match', () => {
      expect(html('a & b', 'amp')).toBe('a &amp; b');
      expect(html('line 1\nline 2', 'br')).toBe('line 1<br>line 2');
      expect(html('**x**', 'strong')).toBe('<strong>x</strong>');
    });

    it('leaves the text as it is without a query or without a match', () => {
      expect(html('plain text', '')).toBe('plain text');
      expect(html('plain text', 'unrelated')).toBe('plain text');
    });
  });
});
