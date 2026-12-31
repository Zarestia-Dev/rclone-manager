import { vi } from 'vitest';

/** jsdom has no layout, so nothing ever resizes. A test about resizing stubs its own. */
globalThis.ResizeObserver = class implements ResizeObserver {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
};
