import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import type { FieldIssue } from './campaign';
import type { Occasion } from './occasion';

// The occasions of a Market: the templates of Market config, and what admins made of them. An admin's
// row stands in place of the template with its key, or is an occasion of its own. Pure.

/** The most occasions a Market keeps, hidden ones included. */
export const MAX_OCCASIONS = 50;
export const MAX_OCCASION_NAME_LENGTH = 60;
export const MAX_OCCASION_WHEN_LENGTH = 120;
export const MAX_OCCASION_CATEGORIES = 12;
export const MAX_OCCASION_LEAD_WEEKS = 26;
export const MAX_OCCASION_TEXT_LENGTH = 200;
const MAX_KEY_LENGTH = 40;

export interface MarketOccasion extends Occasion {
  /** Off: not offered to new campaigns and not in the calendar; campaigns that have it keep it. */
  readonly shown: boolean;
  /** Taken off the list; kept so that its key and name stay known. */
  readonly removed: boolean;
  /** Optimistic lock; 0 is a template no admin has changed. */
  readonly version: number;
}

/** What an admin writes. */
export interface OccasionTerms {
  readonly name: string;
  readonly when: string;
  readonly categories: readonly string[];
  readonly leadWeeks: number;
  readonly suggestedText: string;
  readonly shown: boolean;
}

export const isOffered = (one: MarketOccasion): boolean => one.shown && !one.removed;

/** The templates in their order, each as its stored row says, then the ones admins added. */
export function marketOccasions(
  starting: readonly Occasion[],
  stored: readonly MarketOccasion[],
): readonly MarketOccasion[] {
  const rows = new Map(stored.map((one) => [one.key, one]));
  const templates = starting.map(
    (one) => rows.get(one.key) ?? { ...one, shown: true, removed: false, version: 0 },
  );
  const keys = new Set(starting.map((one) => one.key));
  return [...templates, ...stored.filter((one) => !keys.has(one.key))];
}

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Whether another occasion on the list has the name. */
export const nameTaken = (
  name: string,
  occasions: readonly MarketOccasion[],
  ownKey: string | null,
): boolean =>
  occasions.some((one) => !one.removed && one.key !== ownKey && sameName(one.name, name));

/** A key for a new occasion from its name, never one that was used before. */
export function newOccasionKey(name: string, used: ReadonlySet<string>): string {
  const words = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '');
  const base = words.slice(0, MAX_KEY_LENGTH - 5).replace(/-+$/, '') || 'occasion';
  let key = base;
  for (let count = 2; used.has(key); count += 1) key = `${base}-${String(count)}`;
  return key;
}

/** The terms of an occasion from an untrusted body, or every field that is wrong. */
export function parseOccasionTerms(raw: {
  readonly [K in keyof OccasionTerms]?: unknown;
}): Result<OccasionTerms, readonly FieldIssue[]> {
  const issues: FieldIssue[] = [];
  const text = (value: unknown, path: string, max: number, required: boolean): string => {
    if (typeof value !== 'string') {
      issues.push({ path, code: value === undefined || value === null ? 'required' : 'type' });
      return '';
    }
    const trimmed = value.trim();
    if (trimmed === '' && required) issues.push({ path, code: 'required' });
    else if (/\p{C}/u.test(trimmed)) issues.push({ path, code: 'format' });
    else if (Array.from(trimmed).length > max) issues.push({ path, code: 'length' });
    return trimmed;
  };
  const name = text(raw.name, 'name', MAX_OCCASION_NAME_LENGTH, true);
  const when = text(raw.when, 'when', MAX_OCCASION_WHEN_LENGTH, true);
  const suggestedText = text(raw.suggestedText, 'suggestedText', MAX_OCCASION_TEXT_LENGTH, false);
  let categories: string[] = [];
  if (!Array.isArray(raw.categories)) issues.push({ path: 'categories', code: 'type' });
  else if (raw.categories.length > MAX_OCCASION_CATEGORIES) {
    issues.push({ path: 'categories', code: 'too-many' });
  } else {
    categories = raw.categories.map((one: unknown, index) =>
      text(one, `categories.${String(index)}`, MAX_OCCASION_NAME_LENGTH, true),
    );
  }
  const { leadWeeks, shown } = raw;
  const weeks =
    typeof leadWeeks === 'number' &&
    Number.isInteger(leadWeeks) &&
    leadWeeks >= 0 &&
    leadWeeks <= MAX_OCCASION_LEAD_WEEKS
      ? leadWeeks
      : null;
  if (weeks === null) issues.push({ path: 'leadWeeks', code: 'value' });
  if (typeof shown !== 'boolean') issues.push({ path: 'shown', code: 'type' });
  if (issues.length > 0 || weeks === null || typeof shown !== 'boolean') return err(issues);
  return ok({
    name,
    when,
    categories: [...new Set(categories)],
    leadWeeks: weeks,
    suggestedText,
    shown,
  });
}
