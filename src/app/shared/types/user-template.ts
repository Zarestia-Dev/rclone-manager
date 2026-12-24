import { FlagType, FLAG_TYPES } from './remote-config';

export type TemplateCategory = FlagType | 'remote';

export const TEMPLATE_CATEGORIES: readonly TemplateCategory[] = Object.freeze([
  ...FLAG_TYPES,
  'remote',
]);

const TEMPLATE_CATEGORY_KEYS: ReadonlySet<string> = new Set<string>(
  TEMPLATE_CATEGORIES as readonly string[]
);

export function isTemplateCategory(value: unknown): value is TemplateCategory {
  return typeof value === 'string' && TEMPLATE_CATEGORY_KEYS.has(value);
}

export interface UserPresetTemplate {
  id: string;
  name: string;
  description?: string;
  /** The provider the `remote` values belong to: their form needs it. */
  remoteType?: string;
  values: Partial<Record<TemplateCategory, Record<string, unknown>>>;
}
