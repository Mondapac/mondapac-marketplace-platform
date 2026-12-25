import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  MAX_ELIGIBLE_ACTIVITIES,
  MAX_REMINDER_DAYS,
  MAX_REVIEW_CHECKS,
  type TypeLimits,
  type TypeReviewCheck,
} from '../../domain/type-limits';
import type { ContentProblem } from './type-requirement-content';

// The input shape of the limits of a type revision (build brief 1.1b). Only the shape is checked
// here; the values are the domain's (`validateLimits`). A field left out keeps the published
// revision's; null (a number) and [] (a list) clear it. A type saved without an expiry date also
// drops the published validity, days left and reminders it left out: they need one.

export const LIMIT_KEYS = [
  'eligibleActivityIds',
  'maxValidityMonths',
  'minDaysLeft',
  'reminderDays',
  'reviewChecks',
] as const;
const CHECK_KEYS: readonly string[] = ['key', 'text'];

type Parsed<T> = { readonly value: T } | { readonly code: string };

function listIn<T>(raw: unknown, max: number, item: (value: unknown) => T | null): Parsed<T[]> {
  if (!Array.isArray(raw)) return { code: 'type' };
  if (raw.length > max) return { code: 'too-many' };
  const out: T[] = [];
  for (const value of raw as unknown[]) {
    const taken = item(value);
    if (taken === null) return { code: 'type' };
    out.push(taken);
  }
  return { value: out };
}

const numberIn = (raw: unknown): number | null => (typeof raw === 'number' ? raw : null);

function activityIn(raw: unknown): Id<'BusinessActivity'> | null {
  if (typeof raw !== 'string') return null;
  const parsed = parseId<'BusinessActivity'>(raw);
  return parsed.ok ? parsed.value : null;
}

function checkIn(raw: unknown): TypeReviewCheck | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const { key, text } = raw as Record<string, unknown>;
  if (!Object.keys(raw).every((name) => CHECK_KEYS.includes(name))) return null;
  return typeof key === 'string' && typeof text === 'string' ? { key, text: text.trim() } : null;
}

const nullableNumberIn = (raw: unknown): Parsed<number | null> =>
  raw === null || typeof raw === 'number' ? { value: raw } : { code: 'type' };

/** The limits of a revision body, or its problems. The reminders come back largest first. */
export function limitsIn(
  raw: Readonly<Record<string, unknown>>,
  published: TypeLimits,
  requiresExpiry: boolean,
): { ok: true; value: TypeLimits } | { ok: false; problems: readonly ContentProblem[] } {
  const problems: ContentProblem[] = [];
  const take = <T>(
    key: (typeof LIMIT_KEYS)[number],
    kept: T,
    parse: (value: unknown) => Parsed<T>,
  ) => {
    if (raw[key] === undefined) return kept;
    const parsed = parse(raw[key]);
    if ('value' in parsed) return parsed.value;
    problems.push({ path: `content.${key}`, code: parsed.code });
    return kept;
  };
  const value: TypeLimits = {
    eligibleActivityIds: take('eligibleActivityIds', published.eligibleActivityIds, (v) =>
      listIn(v, MAX_ELIGIBLE_ACTIVITIES, activityIn),
    ),
    maxValidityMonths: take(
      'maxValidityMonths',
      requiresExpiry ? published.maxValidityMonths : null,
      nullableNumberIn,
    ),
    minDaysLeft: take(
      'minDaysLeft',
      requiresExpiry ? published.minDaysLeft : null,
      nullableNumberIn,
    ),
    reminderDays: [
      ...take<readonly number[]>(
        'reminderDays',
        requiresExpiry ? published.reminderDays : [],
        (v) => listIn(v, MAX_REMINDER_DAYS, numberIn),
      ),
    ].sort((a, b) => b - a),
    reviewChecks: take<readonly TypeReviewCheck[]>('reviewChecks', published.reviewChecks, (v) =>
      listIn(v, MAX_REVIEW_CHECKS, checkIn),
    ),
  };
  return problems.length > 0 ? { ok: false, problems } : { ok: true, value };
}
