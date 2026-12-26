import { TestBed } from '@angular/core/testing';
import { it } from 'vitest';
import { RcloneValueMapperService } from './rclone-value-mapper.service';
import { RcConfigOption } from '@app/types';
import { optionKey } from './utils/remote-config.utils';

describe('RcloneValueMapperService', () => {
  let service: RcloneValueMapperService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [RcloneValueMapperService],
    });
    service = TestBed.inject(RcloneValueMapperService);
  });

  describe('machineToHuman', () => {
    it('should return fallback if value is null or undefined', () => {
      expect(service.machineToHuman(null, 'string', 'fallback')).toBe('fallback');
      expect(service.machineToHuman(undefined, 'string', 'fallback')).toBe('fallback');
      expect(service.machineToHuman(null, 'string')).toBe('');
    });

    it('should format duration type correctly', () => {
      expect(service.machineToHuman(60000000000, 'Duration')).toBe('1m0s');
    });

    it('formats rclone DurationOff independently of the numeric ValueStr fallback', () => {
      const durationOff = JSON.parse('9223372036854775807') as number;
      expect(service.machineToHuman(durationOff, 'Duration', '9223372036854775807')).toBe('off');
      expect(service.machineToHuman(durationOff, 'Duration')).toBe('off');
      expect(service.machineToHuman(0, 'Duration', 'off')).toBe('0s');
    });

    it('should format size types correctly', () => {
      expect(service.machineToHuman(1024, 'SizeSuffix')).toBe('1Ki');
      expect(service.machineToHuman(1024, 'BwTimetable')).toBe('1024');
    });

    it('should format FileMode type correctly', () => {
      expect(service.machineToHuman(18, 'FileMode')).toBe('022');
    });

    it('should return stringified value for other types', () => {
      expect(service.machineToHuman(true, 'bool')).toBe('true');
      expect(service.machineToHuman(123.45, 'float')).toBe('123.45');
    });
  });

  describe('nanosecondsToDuration', () => {
    it('should format 0 as 0s', () => {
      expect(service.nanosecondsToDuration(0)).toBe('0s');
    });

    it('should return fallback for negative values or >= 9e18', () => {
      expect(service.nanosecondsToDuration(-100, 'fallback')).toBe('fallback');
      expect(service.nanosecondsToDuration(9.1e18, 'fallback')).toBe('fallback');
      expect(service.nanosecondsToDuration(-100)).toBe('off');
    });

    it('should format standard time increments correctly', () => {
      expect(service.nanosecondsToDuration(1000000000)).toBe('1s');
      expect(service.nanosecondsToDuration(60000000000)).toBe('1m0s');
      expect(service.nanosecondsToDuration(3600000000000)).toBe('1h0m0s');
      expect(service.nanosecondsToDuration(3661000000000)).toBe('1h1m1s');
    });

    it('should format sub-second increments only if no larger units exist', () => {
      expect(service.nanosecondsToDuration(1000000)).toBe('1ms');
      expect(service.nanosecondsToDuration(1000)).toBe('1us');
      expect(service.nanosecondsToDuration(1)).toBe('1ns');
      expect(service.nanosecondsToDuration(1001000)).toBe('1ms1us');
    });
  });

  describe('bytesToSize', () => {
    it('should return off for -1', () => {
      expect(service.bytesToSize(-1)).toBe('off');
    });

    it('should return 0 for 0', () => {
      expect(service.bytesToSize(0)).toBe('0');
    });

    it('should return fallback for negative values', () => {
      expect(service.bytesToSize(-5, 'fallback')).toBe('fallback');
    });

    it('should format sizes correctly with binary units', () => {
      expect(service.bytesToSize(1024)).toBe('1Ki');
      expect(service.bytesToSize(1048576)).toBe('1Mi');
      expect(service.bytesToSize(1073741824)).toBe('1Gi');
      expect(service.bytesToSize(1099511627776)).toBe('1Ti');
      expect(service.bytesToSize(1125899906842624)).toBe('1Pi');
    });

    it('should round decimal parts to 3 decimal places', () => {
      expect(service.bytesToSize(1536)).toBe('1.5Ki');
      expect(service.bytesToSize(1200)).toBe('1.172Ki');
    });
  });

  describe('fileModeToString', () => {
    it('should return fallback for null or undefined', () => {
      expect(service.fileModeToString(null, 'fallback')).toBe('fallback');
      expect(service.fileModeToString(undefined)).toBe('');
    });

    it('should convert number modes to padded octal strings', () => {
      expect(service.fileModeToString(18)).toBe('022');
      expect(service.fileModeToString(511)).toBe('777');
    });

    it('should return fallback for negative values', () => {
      expect(service.fileModeToString(-5, 'fallback')).toBe('fallback');
    });

    it('should pad string values if needed', () => {
      expect(service.fileModeToString('22')).toBe('022');
      expect(service.fileModeToString('777')).toBe('777');
      expect(service.fileModeToString(' ')).toBe('');
    });
  });

  describe('parseFileMode', () => {
    it('should parse octal strings to number', () => {
      expect(service.parseFileMode('777')).toBe(511);
      expect(service.parseFileMode('022')).toBe(18);
    });

    it('should return original value if it is already a number or not parseable', () => {
      expect(service.parseFileMode(true as unknown)).toBe(true as unknown as string | number);
    });
  });

  describe('parseTristate', () => {
    it('should return null for null, undefined, empty, or un-parseable strings', () => {
      expect(service.parseTristate(null)).toBeNull();
      expect(service.parseTristate(undefined)).toBeNull();
      expect(service.parseTristate('')).toBeNull();
      expect(service.parseTristate('unset')).toBeNull();
      expect(service.parseTristate('null')).toBeNull();
      expect(service.parseTristate('[object object]')).toBeNull();
      expect(service.parseTristate('invalid')).toBeNull();
    });

    it('should parse boolean values directly', () => {
      expect(service.parseTristate(true)).toBe(true);
      expect(service.parseTristate(false)).toBe(false);
    });

    it('should parse valid rclone Tristate objects', () => {
      expect(service.parseTristate({ Valid: true, Value: true })).toBe(true);
      expect(service.parseTristate({ Valid: true, Value: false })).toBe(false);
      expect(service.parseTristate({ Valid: false, Value: true })).toBeNull();
    });

    it('should parse string representations of boolean', () => {
      expect(service.parseTristate('true')).toBe(true);
      expect(service.parseTristate('TRUE')).toBe(true);
      expect(service.parseTristate('false')).toBe(false);
    });
  });

  describe('isDefaultValue', () => {
    it('should return true for null or undefined', () => {
      const field = { Type: 'string', Default: 'def' } as RcConfigOption;
      expect(service.isDefaultValue(null, field)).toBe(true);
      expect(service.isDefaultValue(undefined, field)).toBe(true);
    });

    it('should handle Tristate values correctly', () => {
      const field = {
        Type: 'Tristate',
        Default: { Valid: true, Value: true },
      } as unknown as RcConfigOption;
      expect(service.isDefaultValue(true, field)).toBe(true);
      expect(service.isDefaultValue(false, field)).toBe(false);
      expect(service.isDefaultValue(null, { ...field, Default: null, DefaultStr: 'unset' })).toBe(
        true
      );
    });

    it('should handle arrays correctly', () => {
      const field = {
        Type: 'CommaSepList',
        Default: [],
        DefaultStr: '',
      } as unknown as RcConfigOption;
      expect(service.isDefaultValue([], field)).toBe(true);
      expect(service.isDefaultValue(['a'], field)).toBe(false);

      const commaField = {
        Type: 'CommaSepList',
        Default: 'html, md',
        DefaultStr: 'html, md',
      } as RcConfigOption;
      expect(service.isDefaultValue(['html', 'md'], commaField)).toBe(true);
      expect(service.isDefaultValue(['html'], commaField)).toBe(false);
      expect(service.isDefaultValue(['md', 'html'], commaField)).toBe(false);

      const spaceField = {
        Type: 'SpaceSepList',
        Default: 'html md',
        DefaultStr: 'html md',
      } as RcConfigOption;
      expect(service.isDefaultValue(['html', 'md'], spaceField)).toBe(true);
    });

    it('should compare standard defaults correctly', () => {
      const field = { Type: 'string', Default: 'def', DefaultStr: 'def' } as RcConfigOption;
      expect(service.isDefaultValue('def', field)).toBe(true);
      expect(service.isDefaultValue('', field)).toBe(true);
      expect(service.isDefaultValue('other', field)).toBe(false);
    });
  });

  describe('cleanData', () => {
    const transfers = { Name: 'transfers', FieldName: 'Transfers', Type: 'int' };
    const field = (option: object): RcConfigOption =>
      ({ Name: 'x', FieldName: 'X', Help: '', DefaultStr: '', ...option }) as RcConfigOption;
    const clean = (value: unknown, option: object): Record<string, unknown> => {
      const definition = field(option);
      return service.cleanData({ [optionKey(definition)]: value }, [definition]);
    };

    it('leaves out the default while the global value is the default too', () => {
      const option = { ...transfers, Default: 4, DefaultStr: '4' };
      expect(clean(4, option)).toEqual({});
      expect(clean(4, { ...option, Value: 4 })).toEqual({});
      expect(Object.values(clean(6, { ...option, Value: 4 }))).toEqual([6]);
    });

    it('keeps the default where the global value is another one', () => {
      const option = { ...transfers, Default: 4, DefaultStr: '4', Value: 8 };
      expect(Object.values(clean(4, option))).toEqual([4]);
      expect(
        Object.values(
          clean(false, { Type: 'bool', Default: false, DefaultStr: 'false', Value: true })
        )
      ).toEqual([false]);
      expect(
        Object.values(clean([], { Type: 'stringArray', Default: null, Value: ['a'] }))
      ).toEqual([[]]);
      expect(Object.values(clean('', { Type: 'string', Default: '', Value: 'agent' }))).toEqual([
        '',
      ]);
    });

    it('takes an emptied field as not set', () => {
      const option = { ...transfers, Default: 4, DefaultStr: '4', Value: 8 };
      expect(clean('', option)).toEqual({});
      expect(clean(null, option)).toEqual({});
    });
  });

  describe('humanToMachine', () => {
    it('should parse integers correctly', () => {
      expect(service.humanToMachine('123', 'int')).toBe(123);
      expect(service.humanToMachine('123', 'uint64')).toBe(123);
      expect(service.humanToMachine('invalid', 'int')).toBe('invalid');
      expect(service.humanToMachine('', 'int')).toBe('');
    });

    it('should parse floats correctly', () => {
      expect(service.humanToMachine('123.45', 'float')).toBe(123.45);
      expect(service.humanToMachine('123.45', 'float32')).toBe(123.45);
      expect(service.humanToMachine('invalid', 'float')).toBe('invalid');
      expect(service.humanToMachine('', 'float')).toBe('');
    });

    it('should parse booleans correctly', () => {
      expect(service.humanToMachine(true, 'bool')).toBe(true);
      expect(service.humanToMachine('true', 'bool')).toBe(true);
      expect(service.humanToMachine('false', 'bool')).toBe(false);
      expect(service.humanToMachine('invalid', 'bool')).toBe('invalid');
    });

    it('should parse Tristate using parseTristate', () => {
      expect(service.humanToMachine('true', 'Tristate')).toBe(true);
      expect(service.humanToMachine('unset', 'Tristate')).toBeNull();
    });

    it('should parse FileMode using parseFileMode', () => {
      expect(service.humanToMachine('777', 'FileMode')).toBe(511);
    });

    it('should join array configurations for Encoding/Bits/DumpFlags', () => {
      expect(service.humanToMachine(['a', 'b'], 'Encoding')).toBe('a,b');
      expect(service.humanToMachine('a,b', 'Encoding')).toBe('a,b');
    });

    it('should handle CommaSepList correctly', () => {
      expect(service.humanToMachine(['a', 'b'], 'CommaSepList')).toEqual(['a', 'b']);
      expect(service.humanToMachine(' a , b ', 'CommaSepList')).toEqual(['a', 'b']);
    });

    it('should handle SpaceSepList correctly', () => {
      expect(service.humanToMachine(['a', 'b'], 'SpaceSepList')).toEqual(['a', 'b']);
      expect(service.humanToMachine(' a   b ', 'SpaceSepList')).toEqual(['a', 'b']);
    });

    it.each(['CommaSepList', 'SpaceSepList'])('preserves %s JSON list items', type => {
      const items = ['/path with spaces/helper', '旅行, Arşiv', 'a"b'];
      expect(service.humanToMachine(items, type)).toEqual(items);
      expect(service.humanToMachine([], type)).toEqual([]);
      expect(service.humanToMachine('', type)).toEqual([]);
      expect(service.humanToMachine(null, type)).toEqual([]);
      expect(service.humanToMachine(undefined, type)).toEqual([]);
    });

    it('should return original value for unhandled types', () => {
      expect(service.humanToMachine('val', 'string')).toBe('val');
    });
  });
});
