import { RcConfigOption, RcConfigExample } from '@app/types';

import { TYPE_DEFAULT_EXAMPLES } from './remote-config-examples.constant';
import { findLegacyDefaultProfileKey } from './legacy-config.utils';

/** The key an option's form control and saved value go by. */
export function optionKey(field: Pick<RcConfigOption, 'Name' | 'FieldName'>): string {
  return field.Name || field.FieldName || '';
}

export function resolveOptionExamples(opt: RcConfigOption | null | undefined): RcConfigExample[] {
  if (!opt) return [];
  if (opt.Examples && opt.Examples.length > 0) {
    return [...opt.Examples];
  }

  const typeKey = opt.Type;
  if (typeKey && TYPE_DEFAULT_EXAMPLES[typeKey]) {
    return [...TYPE_DEFAULT_EXAMPLES[typeKey]];
  }

  const rawName = optionKey(opt).toLowerCase();
  const normalizedKey = rawName.replace(/^--?/, '').replace(/[- ]/g, '_');

  // Bandwidth limit options default to BwTimetable examples
  if (normalizedKey.includes('bwlimit') || normalizedKey.includes('bandwidth')) {
    const bwExamples = TYPE_DEFAULT_EXAMPLES['BwTimetable'];
    return bwExamples ? [...bwExamples] : [];
  }
  return [];
}

/**
 * Finds a profile's key in a profile map. An exact match wins; the default profile also
 * matches the lowercase spelling that releases up to 0.3.3 stored.
 */
export function findProfileKey(
  profiles: Record<string, unknown> | null | undefined,
  name: string
): string | undefined {
  if (!profiles) return undefined;
  if (Object.hasOwn(profiles, name)) return name;
  return findLegacyDefaultProfileKey(profiles, name);
}

export function getConfigOptionFlags(field: RcConfigOption, provider?: string | null): string[] {
  if (!field.Name || field.Name === 'mountType' || field.Name === 'type') return [];

  const name = field.Name.replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/_/g, '-')
    .toLowerCase();
  const prefix = provider?.trim().toLowerCase();
  return [`--${prefix && !field.NoPrefix ? `${prefix}-` : ''}${name}`];
}

/** A name without case or separators, so read-only, read_only, readOnly and readonly are one. */
function compact(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function searchWords(value: string): string[] {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_\s]+/g, ' ')
    .toLowerCase()
    .split(' ')
    .filter(Boolean);
}

/** Every word is in at least one of the texts, as it is written or as words. */
function containsWords(
  words: readonly string[],
  texts: readonly (string | null | undefined)[]
): boolean {
  const haystack = texts.flatMap(text =>
    text ? [text.toLowerCase(), searchWords(text).join(' ')] : []
  );
  return words.every(word => haystack.some(text => text.includes(word)));
}

/**
 * What a search query asks for. A flag as the rclone docs write it (`--vfs-cache-mode=full`,
 * `--transfers 8`, `RCLONE_TRANSFERS=8`) names one option, so only the name is kept, in compact
 * form; the value after it is not searched. Anything else is words.
 */
function parseSearch(query: string): { flag: string | null; words: string[] } {
  const trimmed = query.trim();
  const token = trimmed.split(/[\s=]/, 1)[0];
  const isEnv = /^RCLONE_[A-Z0-9_]+$/.test(token);
  if (token.startsWith('-') || isEnv || trimmed[token.length] === '=') {
    const name = token.replace(/^-+/, '');
    return { flag: compact(isEnv ? name.slice('RCLONE_'.length) : name), words: [] };
  }
  return { flag: null, words: searchWords(trimmed) };
}

/** A flag as the docs write it: it is answered by names alone, so no text need be translated. */
export function isFlagSearch(query: string): boolean {
  return parseSearch(query).flag !== null;
}

/** 100 for the name itself, 80 for one that starts with the query, 60 for one that holds it. */
function nameScore(wanted: string, names: readonly string[]): number {
  if (!wanted) return 1;
  let best = 0;
  for (const name of names) {
    if (name === wanted) return 100;
    if (name.startsWith(wanted)) best = 80;
    else if (name.includes(wanted)) best = Math.max(best, 60);
  }
  return best;
}

export interface SearchTarget {
  /** Identifiers: flags, keys, option names. A query that names one ranks it first. */
  names?: readonly (string | null | undefined)[];
  title?: string;
  /** Prose that may explain the setting: help, the page it is on. */
  others?: readonly (string | null | undefined)[];
}

/**
 * How well a setting answers a query, 0 for not at all: the name itself (100), a name that starts
 * with the query (80) or holds it (60), the title (40), anything else written about it (10). A
 * flag query is answered by names only, never by words scattered in the help.
 */
export function scoreSearch(
  query: string,
  { names = [], title = '', others = [] }: SearchTarget
): number {
  if (!query.trim()) return 1;
  const { flag, words } = parseSearch(query);
  const nameKeys = names.filter((name): name is string => !!name).map(compact);
  if (flag !== null) return nameScore(flag, nameKeys);

  const byName = nameScore(compact(words.join('')), nameKeys);
  if (byName) return byName;
  if (containsWords(words, [title])) return 40;
  return containsWords(words, [title, ...names, ...others]) ? 10 : 0;
}

/** The text split where the query matches it, to mark the matches. */
export function highlightParts(text: string, query: string): { text: string; hit: boolean }[] {
  const { flag, words } = parseSearch(query);
  const needles = (flag !== null ? [flag] : words)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  if (!needles.length || !text) return [{ text, hit: false }];
  // Separators may sit between any two letters, so "vfscache" marks the "vfs-cache" in a flag.
  const pattern = needles
    .map(needle =>
      Array.from(needle, char => char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[-_\\s]*')
    )
    .join('|');
  const parts: { text: string; hit: boolean }[] = [];
  let end = 0;
  for (const match of text.matchAll(new RegExp(pattern, 'giu'))) {
    if (match.index > end) parts.push({ text: text.slice(end, match.index), hit: false });
    parts.push({ text: match[0], hit: true });
    end = match.index + match[0].length;
  }
  if (end < text.length) parts.push({ text: text.slice(end), hit: false });
  return parts.length ? parts : [{ text, hit: false }];
}

export function hasHighlight(text: string, query: string): boolean {
  return highlightParts(text, query).some(part => part.hit);
}

/** The name that is nearest to what was typed, for "did you mean", or null when none is near. */
export function closestName(query: string, names: readonly string[]): string | null {
  const wanted = compact(parseSearch(query).flag ?? query);
  if (!wanted) return null;
  const limit = Math.max(1, Math.floor(wanted.length / 4));
  let best: { name: string; distance: number } | null = null;
  for (const name of names) {
    const distance = editDistance(wanted, compact(name), limit);
    if (distance <= limit && (!best || distance < best.distance)) best = { name, distance };
  }
  return best?.name ?? null;
}

/** Levenshtein distance, given up (any number above the limit) as soon as it cannot stay within it. */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        previous[j] + 1,
        row[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    if (Math.min(...row) > limit) return limit + 1;
    previous = row;
  }
  return previous[b.length];
}

/** Every word of the query is in one of the values; for text that is not an option. */
export function matchesConfigSearchText(
  query: string,
  values: readonly (string | null | undefined)[]
): boolean {
  return containsWords(searchWords(query), values);
}

export interface ConfigSearchContext {
  provider?: string | null;
  /** The title as the user reads it, in the language of the app. */
  title?: string;
  keywords?: readonly string[];
}

/** How well an option answers a query (see `scoreSearch`); 0 when it does not. */
export function scoreConfigSearch(
  field: RcConfigOption,
  query: string,
  context: ConfigSearchContext = {}
): number {
  return scoreSearch(query, {
    names: [field.Name, field.FieldName, ...getConfigOptionFlags(field, context.provider)],
    title: context.title,
    others: [field.Help, ...(context.keywords ?? [])],
  });
}

export function groupBy<T, K extends PropertyKey>(
  array: T[],
  keyGetter: (item: T) => K
): Record<K, T[]> {
  return array.reduce(
    (acc, item) => {
      const key = keyGetter(item);
      (acc[key] ??= []).push(item);
      return acc;
    },
    {} as Record<K, T[]>
  );
}
