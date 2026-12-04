import {
  PendingProfile,
  REMOTE_CONFIG_KEYS,
  FlagType,
  TemplateCategory,
  UserPresetTemplate,
  isTemplateCategory,
} from '@app/types';
import {
  getConfigCategories,
  toTemplateCategory,
} from 'src/app/services/remote/utils/config-metadata.utils';
import { findUniqueName } from 'src/app/services/remote/utils/unique-name.util';
import { deepEqual, formatValueDisplay } from 'src/app/shared/utils';

export type DiffStatus = 'added' | 'modified' | 'unchanged';
export type ApplyStrategy = 'overwrite' | 'fill-empty';

export interface TemplateDiffItem {
  id: string;
  category: TemplateCategory;
  key: string;
  currentValue: unknown;
  newValue: unknown;
  currentDisplay: string;
  newDisplay: string;
  status: DiffStatus;
}

export interface TemplateDiffResult {
  items: TemplateDiffItem[];
  byCategory: Partial<Record<TemplateCategory, TemplateDiffItem[]>>;
  categories: TemplateCategory[];
  totalAdded: number;
  totalModified: number;
  totalUnchanged: number;
  totalCount: number;
  hasChanges: boolean;
}

/** The sections of a template's values that hold any option. */
export function nonEmptySections(
  values: UserPresetTemplate['values']
): UserPresetTemplate['values'] {
  return Object.fromEntries(
    Object.entries(values).filter(([, options]) => Object.keys(options ?? {}).length)
  );
}

export function isValueEmpty(val: unknown): boolean {
  return val === undefined || val === null || val === '';
}

/**
 * Computes difference between current form values and proposed template values.
 * Optionally constrained by applicableCategories for the active context.
 */
export function computeTemplateDiff(
  currentValues?: Partial<Record<TemplateCategory, Record<string, unknown>>>,
  templateValues?: Partial<Record<TemplateCategory, Record<string, unknown>>>,
  applicableCategories?: readonly TemplateCategory[]
): TemplateDiffResult {
  const items: TemplateDiffItem[] = [];
  const byCategory: Partial<Record<TemplateCategory, TemplateDiffItem[]>> = {};
  const allowedSet = applicableCategories ? new Set(applicableCategories) : null;

  if (templateValues) {
    for (const [cat, kvObj] of Object.entries(templateValues)) {
      if (!isTemplateCategory(cat) || !kvObj || typeof kvObj !== 'object') continue;
      if (allowedSet && !allowedSet.has(cat)) continue;

      const catItems: TemplateDiffItem[] = [];
      const currentCatObj = currentValues?.[cat];

      for (const [key, templateVal] of Object.entries(kvObj)) {
        if (templateVal === undefined) continue;

        const currentVal = currentCatObj?.[key];
        let status: DiffStatus;

        if (isValueEmpty(currentVal) && !isValueEmpty(templateVal)) {
          status = 'added';
        } else if (deepEqual(currentVal, templateVal)) {
          status = 'unchanged';
        } else {
          status = 'modified';
        }

        const item: TemplateDiffItem = {
          id: `${cat}:${key}`,
          category: cat,
          key,
          currentValue: currentVal,
          newValue: templateVal,
          currentDisplay: isValueEmpty(currentVal) ? '—' : formatValueDisplay(currentVal),
          newDisplay: formatValueDisplay(templateVal),
          status,
        };

        items.push(item);
        catItems.push(item);
      }

      if (catItems.length > 0) {
        byCategory[cat] = catItems;
      }
    }
  }

  const categories = Object.keys(byCategory) as TemplateCategory[];
  let totalAdded = 0;
  let totalModified = 0;
  let totalUnchanged = 0;

  for (const item of items) {
    if (item.status === 'added') totalAdded++;
    else if (item.status === 'modified') totalModified++;
    else totalUnchanged++;
  }

  return {
    items,
    byCategory,
    categories,
    totalAdded,
    totalModified,
    totalUnchanged,
    totalCount: items.length,
    hasChanges: totalAdded > 0 || totalModified > 0,
  };
}

export interface FilterTemplateOptions {
  strategy: ApplyStrategy;
  selectedCategories: readonly TemplateCategory[];
  currentValues?: Partial<Record<TemplateCategory, Record<string, unknown>>>;
  applicableCategories?: readonly TemplateCategory[];
}

/**
 * Filters template values based on user-chosen categories, strategy (overwrite vs fill-empty)
 * and optional context-applicable categories.
 */
export function filterTemplateValues(
  templateValues: Partial<Record<TemplateCategory, Record<string, unknown>>>,
  options: FilterTemplateOptions
): Partial<Record<TemplateCategory, Record<string, unknown>>> {
  const result: Partial<Record<TemplateCategory, Record<string, unknown>>> = {};
  const selectedCatSet = new Set(options.selectedCategories);
  const allowedSet = options.applicableCategories ? new Set(options.applicableCategories) : null;

  for (const [cat, kvObj] of Object.entries(templateValues)) {
    if (!isTemplateCategory(cat) || !selectedCatSet.has(cat) || !kvObj) continue;
    if (allowedSet && !allowedSet.has(cat)) continue;

    const currentCatObj = options.currentValues?.[cat];
    const filteredCatObj: Record<string, unknown> = {};

    for (const [key, val] of Object.entries(kvObj)) {
      if (val === undefined) continue;

      if (options.strategy === 'fill-empty') {
        const currentVal = currentCatObj?.[key];
        if (!isValueEmpty(currentVal)) {
          // Do not overwrite existing non-empty value
          continue;
        }
      }

      filteredCatObj[key] = val;
    }

    if (Object.keys(filteredCatObj).length > 0) {
      result[cat] = filteredCatObj;
    }
  }

  return result;
}

/**
 * A template as a new profile of one operation, for a remote's profile editor to open with: the
 * operation's options in `rclone`, and each shared section the operation uses (VFS, filter,
 * backend, and the template's remote options as the runtime remote of `remoteName`) as a profile
 * of its own that the new profile points to. A name that is taken gets a number; `existing` is
 * what the remote's settings hold now.
 */
export function buildTemplateProfile(
  template: Pick<UserPresetTemplate, 'name' | 'values'>,
  operation: FlagType,
  existing: Readonly<Record<string, unknown>>,
  remoteName: string
): PendingProfile | null {
  const configKey = (REMOTE_CONFIG_KEYS as Readonly<Record<string, string | undefined>>)[operation];
  if (!configKey) return null;
  const takenIn = (key: string): string[] => {
    const map = existing[key];
    return map && typeof map === 'object' ? Object.keys(map) : [];
  };

  const name = findUniqueName(template.name, takenIn(configKey));
  const app: Record<string, unknown> = {};
  const settings: Record<string, Record<string, unknown>> = {};
  for (const shared of ['vfs', 'filter', 'backend', 'runtimeRemote'] as const) {
    const category = toTemplateCategory(shared);
    const options = template.values[category];
    if (
      !options ||
      !Object.keys(options).length ||
      !getConfigCategories(operation).includes(category)
    )
      continue;
    const sharedName = findUniqueName(template.name, takenIn(REMOTE_CONFIG_KEYS[shared]));
    app[`${shared}Profile`] = sharedName;
    const copy = structuredClone(options);
    settings[REMOTE_CONFIG_KEYS[shared]] = {
      [sharedName]: shared === 'runtimeRemote' ? { [remoteName]: copy } : copy,
    };
  }
  settings[configKey] = {
    [name]: { app, rclone: structuredClone(template.values[operation] ?? {}) },
  };
  return { type: operation, name, settings };
}
