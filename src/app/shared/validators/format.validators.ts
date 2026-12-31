import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { ValidationMessageResolver, resolveMessage } from './validator.types';

const INTEGER_REGEX = /^-?\d+$/;
const FLOAT_REGEX = /^-?\d+(\.\d+)?$/;
const DURATION_REGEX = /^(\d+(?:\.\d+)?(ns|us|µs|ms|s|m|h|d|w|M|y))+$/;
const SIZE_SUFFIX_REGEX =
  /^\d+(?:\.\d+)?\s*(b|k|m|g|t|p|e|ki|mi|gi|ti|pi|ei|kb|mb|gb|tb|pb|eb|kib|mib|gib|tib|pib|eib)?$/i;
const TIME_REGEX =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[+-]\d{2}:\d{2}|Z)?)?$/;
const FILE_MODE_REGEX = /^0?[0-7]{3,4}$/;
const BW_TIMETABLE_SLOT_REGEX =
  /^(?:(?:mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)-)?([01]?\d|2[0-3]):[0-5]\d,(?:off|\d+(?:\.\d+)?\s*(?:[bBkKmMgGtTpPeE](?:i?B)?)?)(?::(?:off|\d+(?:\.\d+)?\s*(?:[bBkKmMgGtTpPeE](?:i?B)?)?))?$/i;
const BW_PAIR_REGEX =
  /^(?:off|\d+(?:\.\d+)?\s*(?:[bBkKmMgGtTpPeE](?:i?B)?)?)(?::(?:off|\d+(?:\.\d+)?\s*(?:[bBkKmMgGtTpPeE](?:i?B)?)?))?$/i;
const BANDWIDTH_PATTERN_REGEX =
  /^(\d+(?:\.\d+)?([KMGkmg]|Mi|mi|Gi|gi|Ki|ki)?(\|\d+(?:\.\d+)?([KMGkmg]|Mi|mi|Gi|gi|Ki|ki)?)*)(:\d+(?:\.\d+)?([KMGkmg]|Mi|mi|Gi|gi|Ki|ki)?(\|\d+(?:\.\d+)?([KMGkmg]|Mi|mi|Gi|gi|Ki|ki)?)*|)?$/;

export function isMatchingExample(
  value: string,
  examples?: readonly (string | { Value?: unknown })[]
): boolean {
  if (!examples || !examples.length) return false;
  const lower = value.toLowerCase();
  return examples.some(ex => {
    const v = typeof ex === 'object' && ex !== null ? String(ex.Value ?? '') : String(ex);
    return v.trim().toLowerCase() === lower;
  });
}

/** A validator for one format: empty values, the default and the listed examples always pass. */
const formatValidator =
  (key: string, isValid: (value: string) => boolean) =>
  (
    defaultValue?: string,
    allowedExamples?: readonly (string | { Value?: unknown })[],
    messageResolver?: ValidationMessageResolver
  ): ValidatorFn =>
  (control: AbstractControl): ValidationErrors | null => {
    if (control.value === null || control.value === undefined || control.value === '') return null;
    const value = control.value.toString().trim();
    if (defaultValue && value.toLowerCase() === defaultValue.toLowerCase()) return null;
    if (isMatchingExample(value, allowedExamples) || isValid(value)) return null;
    return { [key]: { value, message: resolveMessage(messageResolver, `validators.${key}`) } };
  };

const isOff = (value: string): boolean => value.toLowerCase() === 'off';

export const integerValidator = formatValidator('integer', value => INTEGER_REGEX.test(value));

export const floatValidator = formatValidator('float', value => FLOAT_REGEX.test(value));

export const durationValidator = formatValidator(
  'duration',
  value =>
    isOff(value) ||
    DURATION_REGEX.test(value) ||
    /^\d+(?:\.\d+)?$/.test(value) ||
    !isNaN(Date.parse(value))
);

export const sizeSuffixValidator = formatValidator(
  'sizeSuffix',
  value => isOff(value) || SIZE_SUFFIX_REGEX.test(value)
);

export const timeValidator = formatValidator(
  'time',
  value => TIME_REGEX.test(value) || !isNaN(Date.parse(value))
);

export const fileModeValidator = formatValidator('fileMode', value => FILE_MODE_REGEX.test(value));

export const bwTimetableValidator = formatValidator(
  'bwTimetable',
  value =>
    isOff(value) ||
    BW_PAIR_REGEX.test(value) ||
    value.split(/\s+/).every(slot => BW_TIMETABLE_SLOT_REGEX.test(slot))
);

export function bandwidthValidator(messageResolver?: ValidationMessageResolver): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    if (!control.value) return null;
    if (!BANDWIDTH_PATTERN_REGEX.test(control.value)) {
      return {
        bandwidth: {
          message: resolveMessage(messageResolver, 'validators.bandwidth'),
        },
      };
    }
    return null;
  };
}
