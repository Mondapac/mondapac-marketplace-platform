'use client';

import {
  dateFormat,
  formatDateTime,
  formatMoney,
  formatTime,
  isolate,
  numberFormat,
} from '@mondapac/ui/format';
import { humanCode } from '@mondapac/ui';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { permissionGroup, permissionLabel, resourceOf } from '../roles/role-name.ts';
import { useValueWords } from '../shared/code-words.ts';
import { languageName, listText, partsText } from '../shared/intl.ts';
import { auditUnitOf, type AuditFieldsBeside, type AuditUnit } from './audit-units.ts';

/** One side (before or after) of one field of an audit row. */
export interface AuditSide {
  readonly field: string;
  /** The kind the API declares for the field: `money`, `optional(instant)`, `listOf(id, max 20)`. */
  readonly kind: string;
  /** Undefined: this side of the row does not hold the field. Null: it was recorded as empty. */
  readonly value?: unknown;
  /**
   * The other fields of the row, of both sides together: the unit of a few numbers follows from one
   * of them, which may stand on the other side only (`setting` of a store credit limit).
   */
  readonly beside?: AuditFieldsBeside;
  /**
   * The currency of the Market, for a number of minor units. Undefined only when it could not be read:
   * the number then stands alone, in minor units.
   */
  readonly currency: string | undefined;
}

/** Ids that would help someone to take over a session or a two-step code: never written out. */
const SESSION_FIELDS: ReadonlySet<string> = new Set([
  'keptSessionId',
  'sessionId',
  'stepUpSessionId',
]);

const LIST = /^listOf\((.*), max \d+\)$/;
const OPTIONAL = /^optional\((.*)\)$/;
const MONDAY = Date.UTC(2024, 0, 1);
const DAY = 86_400_000;

const isMoney = (value: unknown): value is { amount: string | number; currency: string } =>
  typeof value === 'object' && value !== null && 'amount' in value && 'currency' in value;

/** `optional(listOf(x, max 3))` as `x` and whether it is a list. */
function unwrap(kind: string): { readonly of: string; readonly list: boolean } {
  const inner = OPTIONAL.exec(kind)?.[1] ?? kind;
  const list = LIST.exec(inner)?.[1];
  return { of: list ?? inner, list: list !== undefined };
}

const DURATIONS = {
  seconds: 'second',
  minutes: 'minute',
  hours: 'hour',
  days: 'day',
  weeks: 'week',
  months: 'month',
  years: 'year',
} as const satisfies Partial<Record<AuditUnit, string>>;

const isDuration = (unit: AuditUnit): unit is keyof typeof DURATIONS => unit in DURATIONS;

const duration = (value: number, unit: keyof typeof DURATIONS, locale: string): string =>
  numberFormat(locale, { style: 'unit', unit: DURATIONS[unit], unitDisplay: 'long' }).format(value);

/** 604800 seconds as "7 days": the largest unit that leaves nothing over. */
function secondsText(value: number, locale: string): string {
  if (value !== 0 && value % 86_400 === 0) return duration(value / 86_400, 'days', locale);
  if (value !== 0 && value % 3600 === 0) return duration(value / 3600, 'hours', locale);
  if (value !== 0 && value % 60 === 0) return duration(value / 60, 'minutes', locale);
  return duration(value, 'seconds', locale);
}

const weekdayText = (iso: number, locale: string): string =>
  dateFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(MONDAY + (iso - 1) * DAY);

const clock = (minute: number, locale: string): string =>
  formatTime(MONDAY + minute * 60_000, locale, 'UTC');

function calendarDay(value: number, locale: string): string | undefined {
  const at = Date.UTC(Math.floor(value / 10_000), (Math.floor(value / 100) % 100) - 1, value % 100);
  if (Number.isNaN(at)) return undefined;
  return dateFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(at);
}

/** The last eight digits of an opening period: start minute and length. */
const hoursText = (value: number, locale: string): string => {
  const start = Math.floor(value / 10_000) % 10_000;
  return `${clock(start, locale)} – ${clock(start + (value % 10_000), locale)}`;
};

/** A whole number in the unit of its field; undefined when the number cannot be one. */
function numberText(
  value: number,
  unit: AuditUnit | undefined,
  locale: string,
  { inList, currency }: { readonly inList: boolean; readonly currency: string | undefined },
): string | undefined {
  const plain = numberFormat(locale).format(value);
  if (unit === undefined) return plain;
  if (unit === 'seconds') return secondsText(value, locale);
  if (isDuration(unit)) return duration(value, unit, locale);
  switch (unit) {
    case 'basis-points':
      return numberFormat(locale, {
        style: 'percent',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value / 10_000);
    case 'percent':
      return numberFormat(locale, { style: 'percent' }).format(value / 100);
    case 'minor-units':
      return currency === undefined ? plain : formatMoney({ amount: value, currency }, locale);
    case 'us-cents':
      return formatMoney({ amount: value, currency: 'USD' }, locale);
    case 'us-micro-dollars':
      return numberFormat(locale, {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: 2,
        maximumFractionDigits: 6,
      }).format(value / 1_000_000);
    case 'bytes':
      return value < 1000
        ? numberFormat(locale, { style: 'unit', unit: 'byte', unitDisplay: 'long' }).format(value)
        : numberFormat(locale, {
            style: 'unit',
            unit: value < 1_000_000 ? 'kilobyte' : 'megabyte',
            maximumFractionDigits: 1,
          }).format(value / (value < 1_000_000 ? 1000 : 1_000_000));
    case 'time-of-day':
      return clock(value, locale);
    case 'calendar-day':
      return calendarDay(value, locale);
    case 'weekdays':
      return inList ? weekdayText(value, locale) : plain;
    case 'weekday-bits': {
      const days = [1, 2, 3, 4, 5, 6, 7].filter((iso) => (value & (1 << (iso - 1))) !== 0);
      return days.length === 0
        ? undefined
        : listText(
            days.map((iso) => weekdayText(iso, locale)),
            locale,
          );
    }
    case 'weekly-hours':
      return partsText(
        [weekdayText(Math.floor(value / 100_000_000), locale), hoursText(value, locale)],
        locale,
        ', ',
      );
    case 'special-hours': {
      const day = calendarDay(Math.floor(value / 100_000_000), locale);
      return day === undefined
        ? undefined
        : partsText([day, hoursText(value, locale)], locale, ', ');
    }
    case 'colour':
      return isolate(`#${value.toString(16).padStart(6, '0').toUpperCase()}`, locale);
    case 'plain':
    case 'beside':
      return numberFormat(locale, { useGrouping: false }).format(value);
  }
}

/**
 * One side of a changed field in the panel's words: "12.00%", "$45.00", "7 days", "Yes", "Paused". A
 * side without the field is "Not recorded" and an empty one "None", so that a missing value is never
 * read as a value. What the kind does not explain is written as it was recorded.
 */
export function useAuditValueText(): (side: AuditSide) => string {
  const t = useTranslations('code-words.audit-value');
  const texts = useTranslations();
  const wordOf = useValueWords();
  const locale = useLocale();
  const zone = useTimeZone();
  return useCallback(
    ({ field, kind, value, beside, currency }: AuditSide): string => {
      if (value === undefined) return t('not-recorded');
      if (SESSION_FIELDS.has(field)) return t('hidden');
      if (value === null) return t('none');
      const { of, list } = unwrap(kind);
      const one = (item: unknown): string => {
        if (item === null) return t('none');
        if (typeof item === 'boolean') return item ? t('yes') : t('no');
        if (isMoney(item)) return formatMoney(item, locale);
        if (typeof item === 'number') {
          const unit = auditUnitOf(field, beside);
          return numberText(item, unit, locale, { inList: list, currency }) ?? String(item);
        }
        if (typeof item !== 'string') return JSON.stringify(item);
        if (of === 'instant') return formatDateTime(item, locale, zone) || item;
        if (of === 'permissionKey') {
          return partsText(
            [permissionGroup(texts, resourceOf(item)), permissionLabel(texts, item)],
            locale,
            ': ',
          );
        }
        if (of.startsWith('enumOf(')) {
          if (field === 'language' || field === 'languages') return languageName(item, locale);
          return wordOf(item) ?? humanCode(item);
        }
        return isolate(item, locale);
      };
      if (!Array.isArray(value)) return one(value);
      return value.length === 0 ? t('none') : listText(value.map(one), locale);
    },
    [t, texts, wordOf, locale, zone],
  );
}
