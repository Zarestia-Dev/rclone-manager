import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Subject } from 'rxjs';
import { AppTab, APP_TABS, FlowSubMode, MainView } from '@app/types';
import { deepEqual, generatePrefixedId } from 'src/app/shared/utils';
import { navigationPath, parseNavigationUrl } from 'src/app/shared/utils/navigation-url.utils';

export interface MainNavigation {
  view: MainView;
  tab: AppTab;
  remote: string | null;
  quickRun: string | null;
  flowMode: FlowSubMode;
  workflow: string | null;
}

export interface NautilusNavigation {
  tab: number;
  pane: 0 | 1;
  remote: string | null;
  path: string;
}

interface NavigationEntry {
  session: string;
  index: number;
  /** Index of the first entry of the unbroken run of entries in this entry's view. */
  origin: number;
  main: MainNavigation;
  nautilus: NautilusNavigation | null;
}

/** The only writer of browser history. UI restoration must not create a new entry. */
@Injectable({ providedIn: 'root' })
export class NavigationHistoryService {
  private readonly window = inject(DOCUMENT).defaultView ?? globalThis.window;
  private readonly destroyRef = inject(DestroyRef);
  private session = generatePrefixedId('navigation');
  private readonly entry = signal<NavigationEntry | null>(null);
  private readonly storageKey = 'rclone.navigation.end';
  private readonly lastIndex = signal(0);
  /** What covers the view, topmost last: dialogs, a search, the drawer of a phone. */
  private readonly layers: { close: () => void }[] = [];
  private readonly restored = new Subject<NavigationEntry>();
  readonly restored$ = this.restored.asObservable();
  readonly current = this.entry.asReadonly();
  readonly canGoBack = computed(() => (this.entry()?.index ?? 0) > 0);
  readonly canGoForward = computed(() => (this.entry()?.index ?? 0) < this.lastIndex());
  /** Whether Back stays in the current view, e.g. in the file browser instead of closing it. */
  readonly canGoBackInView = computed(() => {
    const entry = this.entry();
    return !!entry && entry.index > entry.origin;
  });
  private committed: NavigationEntry | null = null;
  private scheduled = false;
  private restoring = false;
  /** Back or Forward closed a layer, and the browser is on its way back to the entry it left for that. */
  private returning = false;
  private returnTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    this.window.addEventListener('popstate', this.onPopState);
    this.destroyRef.onDestroy(() => {
      this.window.removeEventListener('popstate', this.onPopState);
      clearTimeout(this.returnTimer);
      this.restored.complete();
    });
  }

  initialize(main: MainNavigation, standalone: MainView | null = null): void {
    if (this.entry()) return;
    const url = new URL(this.window.location.href);
    const parsed = parseNavigationUrl(url, main);
    const initial = parsed?.main ?? { ...main, view: standalone ?? main.view };
    const saved: unknown = this.window.history.state?.rcloneNavigation;
    const entry: NavigationEntry = isNavigationEntry(saved)
      ? {
          session: saved.session,
          index: saved.index,
          origin: saved.origin,
          main: saved.main,
          nautilus: saved.nautilus,
        }
      : {
          session: this.session,
          index: 0,
          origin: 0,
          main: initial,
          nautilus: parsed?.nautilus ?? null,
        };
    this.session = entry.session;
    let endIndex = entry.index;
    try {
      const savedEnd = JSON.parse(
        this.window.sessionStorage.getItem(this.storageKey) ?? 'null'
      ) as { session?: unknown; index?: unknown } | null;
      if (
        savedEnd?.session === entry.session &&
        typeof savedEnd.index === 'number' &&
        Number.isSafeInteger(savedEnd.index) &&
        savedEnd.index >= 0
      ) {
        endIndex = Math.max(endIndex, savedEnd.index);
      }
    } catch {
      // Session storage can be disabled; browser history still works without its Forward button state.
    }
    this.lastIndex.set(endIndex);
    this.entry.set(entry);
    // Keep the initial Nautilus deep link until its remote data is loaded.
    const initialUrl = new URL(this.window.location.href);
    if (standalone)
      initialUrl.searchParams.set('standalone', standalone === 'main_menu' ? 'main' : standalone);
    this.write(entry, true, this.url(entry, initialUrl));
    this.restore(entry);
  }

  updateMain(main: MainNavigation): void {
    const current = this.entry();
    if (!current || this.restoring) return;
    this.update({ ...current, main });
  }

  updateNautilus(nautilus: NautilusNavigation): void {
    const current = this.entry();
    if (!current || this.restoring) return;
    // The first folder belongs to the entry that opened the file browser.
    if (current.nautilus) this.update({ ...current, nautilus });
    else this.replaceNautilus(nautilus);
  }

  replaceNautilus(nautilus: NautilusNavigation): void {
    this.flush();
    const current = this.entry();
    if (!current) return;
    const next = { ...current, nautilus };
    this.entry.set(next);
    if (!this.returning) this.write(next, true);
  }

  back(): void {
    this.flush();
    if (this.canGoBack()) this.window.history.back();
  }

  forward(): void {
    this.flush();
    if (this.canGoForward()) this.window.history.forward();
  }

  /**
   * Registers something that covers the view, so Back and Forward close it first. It is not
   * a history entry: closing it any other way changes nothing in the browser. When `close` leaves it
   * open, for example to ask about unsaved changes, it stays registered until it is released.
   */
  openLayer(close: () => void): () => void {
    this.flush();
    const entry = this.entry();
    // On the first entry the browser's Back would leave the app instead of asking for the layer.
    if (entry?.index === 0) this.push({ ...entry, index: 1, origin: 1 });
    const layer = { close };
    this.layers.push(layer);
    return () => {
      const index = this.layers.indexOf(layer);
      if (index >= 0) this.layers.splice(index, 1);
    };
  }

  /** Keeps a layer for as long as `open` is true. Needs an injection context. */
  layerWhile(open: () => boolean, close: () => void): void {
    const isOpen = computed(open);
    effect(onCleanup => {
      if (isOpen()) onCleanup(untracked(() => this.openLayer(close)));
    });
  }

  /** Closes what is on top of the view; false when nothing is. */
  closeTopLayer(): boolean {
    const top = this.layers.at(-1);
    top?.close();
    return !!top;
  }

  private update(next: NavigationEntry): void {
    if (deepEqual(next, this.entry())) return;
    this.entry.set(next);
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      if (!this.destroyRef.destroyed) this.flush();
    });
  }

  private flush(): void {
    this.scheduled = false;
    const entry = this.entry();
    if (!entry || this.restoring || this.returning) return;
    if (deepEqual(entry, this.committed)) return;
    if (this.committed && isSamePlace(entry, this.committed)) {
      this.write(entry, true);
      return;
    }
    const index = (this.committed?.index ?? 0) + 1;
    const origin = entry.main.view === this.committed?.main.view ? entry.origin : index;
    this.push({ ...entry, index, origin });
  }

  private push(entry: NavigationEntry): void {
    this.entry.set(entry);
    this.lastIndex.set(entry.index);
    this.rememberEnd(entry);
    this.write(entry, false);
  }

  private readonly onPopState = (event: PopStateEvent): void => {
    const entry: unknown = event.state?.rcloneNavigation;
    if (!isNavigationEntry(entry) || entry.session !== this.session) return;
    const current = this.entry();
    clearTimeout(this.returnTimer);
    if (current && entry.index === current.index) {
      this.returning = false;
      this.flush();
      return;
    }
    // Forward too: it would open the next place over or under what is still open.
    if (current && this.closeTopLayer()) {
      this.returnTo(current.index);
      return;
    }
    this.returning = false;
    this.scheduled = false;
    this.lastIndex.update(index => Math.max(index, entry.index));
    this.restore(entry);
    // The entry under the first layer shows the same place, so Back goes past it.
    if (entry.index === 0 && current && isSamePlace(entry, current)) this.window.history.back();
  };

  /** Several quick presses arrive one after another, so it waits for the last of them. */
  private returnTo(index: number): void {
    this.returning = true;
    this.returnTimer = setTimeout(() => {
      this.window.history.go(index - this.window.history.state.rcloneNavigation.index);
    });
  }

  private restore(entry: NavigationEntry): void {
    this.restoring = true;
    try {
      this.entry.set(entry);
      this.write(entry, true, this.window.location.href);
      this.restored.next(entry);
    } finally {
      this.restoring = false;
    }
  }

  private rememberEnd(entry: NavigationEntry): void {
    try {
      this.window.sessionStorage.setItem(
        this.storageKey,
        JSON.stringify({ session: entry.session, index: entry.index })
      );
    } catch {
      // The history entries themselves remain the source of truth.
    }
  }

  private write(entry: NavigationEntry, replace: boolean, url = this.url(entry)): void {
    const state = { ...this.window.history.state, rcloneNavigation: entry };
    if (replace) this.window.history.replaceState(state, '', url);
    else this.window.history.pushState(state, '', url);
    this.committed = entry;
  }

  private url(entry: NavigationEntry, source = new URL(this.window.location.href)): string {
    const target = new URL(navigationPath(entry.main, entry.nautilus), source.origin);
    for (const [key, value] of source.searchParams) {
      if (!['view', 'tab', 'mode', 'remote', 'quickRun'].includes(key)) {
        target.searchParams.append(key, value);
      }
    }
    return target.pathname + target.search;
  }
}

/** Whether both entries show the same thing; a selection in a hidden view makes no difference. */
function isSamePlace(a: NavigationEntry, b: NavigationEntry): boolean {
  return (
    navigationPath(a.main, a.nautilus) === navigationPath(b.main, b.nautilus) &&
    (a.main.view !== 'nautilus' || deepEqual(a.nautilus, b.nautilus))
  );
}

function isMainView(value: string | null): value is MainView {
  return value === 'main_menu' || value === 'flow' || value === 'nautilus';
}

function isNavigationEntry(value: unknown): value is NavigationEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<NavigationEntry>;
  const main = entry.main;
  const nullableString = (value: unknown): boolean => value === null || typeof value === 'string';
  const index = (value: unknown): boolean =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  const location = entry.nautilus;
  return (
    typeof entry.session === 'string' &&
    index(entry.index) &&
    index(entry.origin) &&
    !!main &&
    isMainView(main.view) &&
    APP_TABS.includes(main.tab) &&
    nullableString(main.remote) &&
    nullableString(main.quickRun) &&
    nullableString(main.workflow) &&
    (main.flowMode === 'builder' || main.flowMode === 'quick_run') &&
    (location === null ||
      (!!location &&
        index(location.tab) &&
        (location.pane === 0 || location.pane === 1) &&
        nullableString(location.remote) &&
        typeof location.path === 'string'))
  );
}
