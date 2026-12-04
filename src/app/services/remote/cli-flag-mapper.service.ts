import { optionKey } from './utils/remote-config.utils';
import { Injectable, inject } from '@angular/core';
import { RcConfigOption, SharedProfileType } from '@app/types';
import { FlagConfigService } from './flag-config.service';
import { RemoteManagementService } from './remote-management.service';
import { RcloneValueMapperService } from './rclone-value-mapper.service';

import * as cliParser from '../../shared/utils/cli-parser.util';
import { ParsedCLI, SHORT_FLAG_ALIASES } from '../../shared/utils/cli-parser.util';

export type FlagStatus = 'mapped' | 'unknown';

export interface ClassifiedFlag {
  flag: cliParser.ParsedCLIFlag;
  status: FlagStatus;
  flagType?: SharedProfileType;
  fieldName?: string;
  /** The option's rclone type, which decides how a repeated flag combines. */
  fieldType?: string;
  coercedValue?: unknown;
}

export interface ImportResult {
  verb?: string;
  serveSubtype?: string;
  mountSubtype?: string;
  sourcePath?: string;
  destPath?: string;
  classified: ClassifiedFlag[];
}

export type ImportMode = 'new' | 'override' | 'patch';

/** What the CLI import hands to the editor it was opened from. */
export interface ImportApplyEvent {
  result: ImportResult;
  profileName: string;
  mode: ImportMode;
  importSourcePath: boolean;
  importDestPath: boolean;
}

export interface LookupEntry {
  option: RcConfigOption;
  flagType: SharedProfileType;
  supportedFlagTypes: Set<SharedProfileType>;
}

/** Flags that rclone collects into a list when they are given more than once. */
const REPEATABLE_TYPES: ReadonlySet<string> = new Set(['stringArray', '[]string', 'List']);

/** A flag given twice: a list collects both values, any other option keeps the last, as rclone does. */
function combineRepeated(first: ClassifiedFlag, next: ClassifiedFlag): ClassifiedFlag {
  if (
    !REPEATABLE_TYPES.has(first.fieldType ?? '') ||
    !Array.isArray(first.coercedValue) ||
    !Array.isArray(next.coercedValue)
  ) {
    return next;
  }
  return {
    ...first,
    flag: { ...first.flag, raw: `${first.flag.raw} ${next.flag.raw}` },
    coercedValue: [...first.coercedValue, ...next.coercedValue],
  };
}

@Injectable({ providedIn: 'root' })
export class CliFlagMapperService {
  private flagConfigService = inject(FlagConfigService);
  private remoteManagementService = inject(RemoteManagementService);
  private valueMapper = inject(RcloneValueMapperService);

  buildLookupTable(
    flagFields: Record<SharedProfileType, RcConfigOption[]>,
    remoteType?: string
  ): Record<string, LookupEntry> {
    const table: Record<string, LookupEntry> = {};
    const prefix = remoteType ? `${remoteType.toLowerCase().trim()}-` : '';

    for (const [type, fields] of Object.entries(flagFields)) {
      const flagType = type as SharedProfileType;
      const isRuntimeRemote = flagType === 'runtimeRemote';

      for (const field of fields) {
        // Index by Name, FieldName, hyphenated, underscored and stripped forms
        const names = [field.Name, field.FieldName].filter((n): n is string => !!n);

        for (const rawName of names) {
          const key = rawName.toLowerCase().replace(/_/g, '-');
          if (!key) continue;

          const registerKey = (k: string): void => {
            const existing = table[k];
            if (existing) {
              existing.supportedFlagTypes.add(flagType);
            } else {
              table[k] = {
                option: field,
                flagType,
                supportedFlagTypes: new Set([flagType]),
              };
            }
          };

          registerKey(key);
          registerKey(key.replace(/-/g, ''));
          registerKey(rawName.toLowerCase());

          if (isRuntimeRemote && prefix) {
            registerKey(prefix + key);
            registerKey((prefix + key).replace(/-/g, ''));
          }
        }
      }
    }
    return table;
  }

  classify(
    parsed: ParsedCLI,
    lookupTable: Record<string, LookupEntry>,
    preferredType?: string
  ): ImportResult {
    const targetPref = (preferredType || parsed.verb) as SharedProfileType | undefined;
    const classified: ClassifiedFlag[] = [];
    // A flag given twice is one option: its row is found by the option it sets.
    const rowOfOption = new Map<string, number>();

    for (const flag of parsed.flags) {
      const entry = this.classifyFlag(flag, lookupTable, targetPref);
      const optionId = entry.status === 'mapped' ? `${entry.flagType}/${entry.fieldName}` : '';
      const row = rowOfOption.get(optionId);
      if (row !== undefined) {
        classified[row] = combineRepeated(classified[row], entry);
        continue;
      }
      if (optionId) rowOfOption.set(optionId, classified.length);
      classified.push(entry);
    }

    return { ...parsed, classified };
  }

  private classifyFlag(
    flag: cliParser.ParsedCLIFlag,
    lookupTable: Record<string, LookupEntry>,
    targetPref: SharedProfileType | undefined
  ): ClassifiedFlag {
    // Short flag aliases (e.g. -P -> progress, -v -> verbose)
    const keyLower = SHORT_FLAG_ALIASES[flag.key] ?? flag.key.toLowerCase();
    const find = (key: string): LookupEntry | undefined =>
      lookupTable[key] ?? lookupTable[key.replace(/[-_]/g, '')];

    let match = find(keyLower);
    let isNegated = false;
    // A negated boolean flag (--no-traverse -> traverse = false)
    if (!match && keyLower.startsWith('no-')) {
      const candidate = find(keyLower.substring(3));
      if (candidate && (candidate.option.Type === 'bool' || candidate.option.Type === 'Tristate')) {
        match = candidate;
        isNegated = true;
      }
    }
    if (!match) return { flag, status: 'unknown' };

    return {
      flag,
      status: 'mapped',
      flagType:
        targetPref && match.supportedFlagTypes.has(targetPref) ? targetPref : match.flagType,
      fieldName: optionKey(match.option),
      fieldType: match.option.Type,
      coercedValue: isNegated ? false : this.coerce(flag.value, match.option),
    };
  }

  /** rclone reads an enum in any case (`--log-level info`), but the form lists the exact spelling. */
  private coerce(value: string | boolean, option: RcConfigOption): unknown {
    const coerced = this.valueMapper.humanToMachine(value, option.Type);
    if (typeof coerced !== 'string' || option.Exclusive === false) return coerced;
    const lower = coerced.toLowerCase();
    return (
      option.Examples?.find(example => example.Value.toLowerCase() === lower)?.Value ?? coerced
    );
  }

  async getGlobalLookupTable(remoteType?: string): Promise<Record<string, LookupEntry>> {
    const flagFields = await this.flagConfigService.loadAllFlagFields();
    let runtimeRemoteFields: RcConfigOption[] = [];

    if (remoteType) {
      try {
        runtimeRemoteFields = await this.remoteManagementService.getRemoteConfigFields(remoteType);
      } catch (error) {
        console.error('Failed to load remote config fields:', error);
      }
    }

    return this.buildLookupTable({ ...flagFields, runtimeRemote: runtimeRemoteFields }, remoteType);
  }

  async importCliCommand(
    cliString: string,
    remoteType?: string,
    preferredType?: string
  ): Promise<ImportResult> {
    const lookupTable = await this.getGlobalLookupTable(remoteType);
    // A flag that takes no value must not swallow the word after it.
    const boolFlags = new Set(
      Object.entries(lookupTable)
        .filter(([, { option }]) => option.Type === 'bool' || option.Type === 'Tristate')
        .map(([key]) => key)
    );
    return this.classify(cliParser.parseCLI(cliString, boolFlags), lookupTable, preferredType);
  }
}
