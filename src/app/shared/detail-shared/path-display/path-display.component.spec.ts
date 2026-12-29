import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { IconService } from 'src/app/services/ui/icon.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenAction, PathDisplayConfig } from '@app/types';
import { PathDisplayComponent } from './path-display.component';
import { FileSystemService } from 'src/app/services/operations/file-system.service';
import { PathService } from 'src/app/services/infrastructure/platform/path.service';
import { BackendService } from 'src/app/services/infrastructure/system/backend.service';

describe('PathDisplayComponent', () => {
  let fixture: ComponentFixture<PathDisplayComponent>;
  let paths: PathService;
  const isWindows = signal(false);
  const manager: OpenAction = { icon: 'folder', titleKey: 'manager' };
  const browser: OpenAction = { icon: 'folder-open', titleKey: 'browser' };

  beforeEach(() => {
    isWindows.set(false);
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
    );
    TestBed.configureTestingModule({
      imports: [PathDisplayComponent],
      providers: [
        provideTranslateService(),
        { provide: IconService, useValue: {} },
        { provide: BackendService, useValue: { isWindows } },
        {
          provide: FileSystemService,
          useValue: {
            openAction: (path: string): OpenAction => (paths.isLocalPath(path) ? manager : browser),
          },
        },
      ],
    });
    paths = TestBed.inject(PathService);
    paths.setRemoteNames(['drive']);
    fixture = TestBed.createComponent(PathDisplayComponent);
  });

  afterEach(() => vi.unstubAllGlobals());

  const show = (config: Partial<PathDisplayConfig>): HTMLElement[] => {
    fixture.componentRef.setInput('config', {
      source: '',
      canOpenSource: true,
      canOpenDestination: true,
      ...config,
    });
    fixture.detectChanges();
    return Array.from(fixture.nativeElement.querySelectorAll('.endpoint'));
  };
  const text = (el: HTMLElement): string | undefined =>
    el.querySelector('.path-value')?.textContent?.trim();

  it('opens a path as rclone knows it, with a title that says where', () => {
    const opened: string[] = [];
    fixture.componentInstance.openPath.subscribe(path => opened.push(path));
    const [source, destination] = show({ source: 'drive:旅行/#1.jpg', destination: '/backup' });
    source.click();
    destination.click();
    expect(opened).toEqual(['drive:旅行/#1.jpg', '/backup']);
    expect(source.title).toBe('browser\ndrive:旅行/#1.jpg');
    expect(destination.title).toBe('manager\n/backup');
  });

  it('shows no destination for work that has none', () => {
    expect(show({ source: 'drive:old' })).toHaveLength(1);
  });

  it.each(['', []])('does not offer to open an empty source %j', source => {
    expect(show({ source })[0].tagName).toBe('DIV');
  });

  it('keeps text that is not a path out of reach', () => {
    const [source, destination] = show({
      source: 'Not configured',
      destination: 'HTTP · :8080',
      canOpenSource: false,
      canOpenDestination: false,
    });
    expect([source.tagName, destination.tagName]).toEqual(['DIV', 'DIV']);
    expect(text(destination)).toBe('HTTP · :8080');
  });

  it('links to a web address instead of opening it as a path', () => {
    const [source] = show({ source: 'https://example.com/a.zip', destination: 'drive:' });
    expect(source.tagName).toBe('A');
    expect(source.getAttribute('href')).toBe('https://example.com/a.zip');
  });

  it('lists several sources in a menu', () => {
    const opened: string[] = [];
    fixture.componentInstance.openPath.subscribe(path => opened.push(path));
    const [source] = show({ source: ['drive:a', '/home/b'], destination: '/backup' });
    expect(text(source)).toBe('drive:a');
    expect(source.textContent).toContain('+1');
    source.click();
    fixture.detectChanges();
    const items = document.querySelectorAll<HTMLElement>('.menu-item');
    expect(items).toHaveLength(2);
    items[1].click();
    expect(opened).toEqual(['/home/b']);
  });

  it('shows Windows paths with native separators and opens the original', () => {
    isWindows.set(true);
    const opened: string[] = [];
    fixture.componentInstance.openPath.subscribe(path => opened.push(path));
    const [source, destination] = show({ source: 'C:/Users/hakan', destination: 'drive:a/b' });
    expect(text(source)).toBe('C:\\Users\\hakan');
    expect(text(destination)).toBe('drive:a/b');
    source.click();
    expect(opened).toEqual(['C:/Users/hakan']);
  });
});
