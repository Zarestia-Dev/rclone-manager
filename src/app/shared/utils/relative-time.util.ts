import type { TranslationResult } from '@app/types';

const SECONDS = { minute: 60, hour: 3600, day: 86400 } as const;

/** A time that has passed or is still to come, as seen from now: "in 3 hours", "yesterday". */
export function relativeTimeText(
  timestamp: string | null,
  format: Intl.RelativeTimeFormat
): string | null {
  if (!timestamp) return null;
  const seconds = Math.round((Date.parse(timestamp) - Date.now()) / 1000);
  if (!Number.isFinite(seconds)) return null;
  const size = Math.abs(seconds);
  if (size < SECONDS.minute) return format.format(seconds, 'second');
  if (size < SECONDS.hour) return format.format(Math.round(seconds / SECONDS.minute), 'minute');
  if (size < SECONDS.day) return format.format(Math.round(seconds / SECONDS.hour), 'hour');
  return format.format(Math.round(seconds / SECONDS.day), 'day');
}

export function relativeTimeLabel(timestamp: string, now = Date.now()): TranslationResult | null {
  const diff = now - Date.parse(timestamp);
  if (!Number.isFinite(diff)) return null;
  const minutes = Math.floor(diff / 60000);
  if (minutes <= 0) return { key: 'shared.transferActivity.time.justNow' };
  if (minutes < 60)
    return { key: 'shared.transferActivity.time.minutesAgo', params: { count: minutes } };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { key: 'shared.transferActivity.time.hoursAgo', params: { count: hours } };
  return {
    key: 'shared.transferActivity.time.daysAgo',
    params: { count: Math.floor(hours / 24) },
  };
}
