import { Injectable, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { RcConfigOption } from '@app/types';
import { translateRcloneOption } from '../i18n/rclone-option-translation';
import {
  isFlagSearch,
  matchesConfigSearchText,
  scoreConfigSearch,
} from './utils/remote-config.utils';

@Injectable({ providedIn: 'root' })
export class ConfigSearchService {
  private readonly translate = inject(TranslateService);

  /** How well an option answers the query: 0 for not at all, more for better; see `scoreSearch`. */
  score(
    field: RcConfigOption,
    query: string,
    provider?: string | null,
    keywords: readonly string[] = []
  ): number {
    if (!query.trim()) return 1;
    if (isFlagSearch(query)) return scoreConfigSearch(field, query, { provider });

    const translate = (key: string): unknown => this.translate.instant(key);
    const name = field.TranslationKey || field.Name;
    return scoreConfigSearch(field, query, {
      provider,
      title: translateRcloneOption(
        name,
        'title',
        field.FieldName || field.Name,
        translate,
        provider
      ),
      keywords: [...keywords, translateRcloneOption(name, 'help', field.Help, translate, provider)],
    });
  }

  matches(
    field: RcConfigOption,
    query: string,
    provider?: string | null,
    keywords: readonly string[] = []
  ): boolean {
    return this.score(field, query, provider, keywords) > 0;
  }

  /** Every word of the query is in the values or in the translations of the keys. */
  matchesText(
    query: string,
    values: readonly string[],
    translationKeys: readonly string[] = []
  ): boolean {
    if (!query.trim()) return true;
    return matchesConfigSearchText(query, [
      ...values,
      ...translationKeys
        .map(key => this.translate.instant(key))
        .filter((value): value is string => typeof value === 'string'),
    ]);
  }
}
