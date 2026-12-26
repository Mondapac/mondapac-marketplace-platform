import type { ConditionLimits, TypeContent, TypeRequirement, TypeReviewCheck } from './types.ts';
import { languageName, listText, partsText } from '../../shared/intl.ts';
import { localizedEntry } from '../../shared/localized.ts';

// The conditions of a certificate type (certificate structure PR 1.2): who can apply, what a seller
// provides, how long a certificate runs and what the reviewer checks besides the Market's own
// checks. The draft both type forms edit, what it sends, its problems and its changes. Pure.

export interface RequirementDraft {
  readonly key: string;
  readonly kind: string;
  readonly required: boolean;
  readonly locales: Readonly<Record<string, { readonly title: string; readonly help: string }>>;
  readonly choices: readonly {
    readonly key: string;
    readonly labels: Readonly<Record<string, string>>;
  }[];
}

export interface ConditionsDraft {
  readonly activityIds: readonly string[];
  readonly guides: Readonly<Record<string, string>>;
  readonly requirements: readonly RequirementDraft[];
  /** Numbers as typed. */
  readonly maxValidity: string;
  readonly minDays: string;
  readonly reminders: string;
  readonly reviewChecks: readonly TypeReviewCheck[];
}

export function conditionsOf(content: TypeContent, locales: readonly string[]): ConditionsDraft {
  return {
    activityIds: content.eligibleActivityIds ?? [],
    guides: Object.fromEntries(
      locales.map((locale) => [locale, content.locales?.[locale]?.sellerGuide ?? '']),
    ),
    requirements: (content.requirements ?? []).map((requirement) => ({
      key: requirement.key,
      kind: requirement.kind,
      required: requirement.required,
      locales: Object.fromEntries(
        Object.entries(requirement.locales).map(([locale, text]) => [
          locale,
          { title: text.title, help: text.help ?? '' },
        ]),
      ),
      choices: requirement.choices ?? [],
    })),
    maxValidity: content.maxValidityMonths?.toString() ?? '',
    minDays: content.minDaysLeft?.toString() ?? '',
    reminders: (content.reminderDays ?? []).join(', '),
    reviewChecks: content.reviewChecks ?? [],
  };
}

/** A whole number from 1 to `max`; null for an empty text, undefined for anything else. */
export function numberIn(text: string, max: number): number | null | undefined {
  const typed = text.trim();
  if (typed === '') return null;
  if (!/^\d{1,4}$/.test(typed)) return undefined;
  const value = Number(typed);
  return value >= 1 && value <= max ? value : undefined;
}

/** Different whole days, largest first; undefined when the text is not a list of them. */
export function daysIn(
  text: string,
  limits: Pick<ConditionLimits, 'reminderDays' | 'reminderDaysMax'>,
): readonly number[] | undefined {
  const parts = text.split(/[\s,;]+/).filter((part) => part !== '');
  const days = parts.map((part) => numberIn(part, limits.reminderDaysMax));
  if (days.some((day) => typeof day !== 'number')) return undefined;
  const values = days as number[];
  if (values.length > limits.reminderDays || new Set(values).size !== values.length)
    return undefined;
  return [...values].sort((a, b) => b - a);
}

/** What the type's save sends for the conditions. The dates need an expiry date to be about. */
export function conditionsContent(
  draft: ConditionsDraft,
  requiresExpiry: boolean,
  limits: ConditionLimits,
): Pick<
  TypeContent,
  | 'requirements'
  | 'eligibleActivityIds'
  | 'maxValidityMonths'
  | 'minDaysLeft'
  | 'reminderDays'
  | 'reviewChecks'
> {
  return {
    requirements: draft.requirements.map((requirement) => ({
      key: requirement.key,
      kind: requirement.kind,
      required: requirement.required,
      locales: Object.fromEntries(
        Object.entries(requirement.locales).map(([locale, text]) => [
          locale,
          { title: text.title.trim(), help: text.help.trim() === '' ? null : text.help.trim() },
        ]),
      ),
      choices: requirement.choices.map((choice) => ({
        key: choice.key,
        labels: Object.fromEntries(
          Object.entries(choice.labels).map(([locale, label]) => [locale, label.trim()]),
        ),
      })),
    })),
    eligibleActivityIds: draft.activityIds,
    maxValidityMonths: requiresExpiry
      ? (numberIn(draft.maxValidity, limits.validityMonthsMax) ?? null)
      : null,
    minDaysLeft: requiresExpiry ? (numberIn(draft.minDays, limits.minDaysLeftMax) ?? null) : null,
    reminderDays: requiresExpiry ? (daysIn(draft.reminders, limits) ?? []) : [],
    reviewChecks: draft.reviewChecks.map(({ key, text }) => ({ key, text: text.trim() })),
  };
}

export const guideOf = (draft: ConditionsDraft, locale: string): string | null => {
  const text = (draft.guides[locale] ?? '').trim();
  return text === '' ? null : text;
};

/** The shortest month: the API's own rule for the two limits together. */
const SHORTEST_MONTH_DAYS = 28;

/** The problems of the conditions by field, as keys under `certificates.types.conditions.problem`. */
export function conditionProblems(
  draft: ConditionsDraft,
  requiresExpiry: boolean,
  limits: ConditionLimits,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (requiresExpiry) {
    const months = numberIn(draft.maxValidity, limits.validityMonthsMax);
    const days = numberIn(draft.minDays, limits.minDaysLeftMax);
    if (months === undefined) out['max-validity'] = 'max-validity';
    if (days === undefined) out['min-days'] = 'min-days';
    else if (days !== null && typeof months === 'number' && days > months * SHORTEST_MONTH_DAYS)
      out['min-days'] = 'min-days-exceeds';
    if (daysIn(draft.reminders, limits) === undefined) out.reminders = 'reminders';
  }
  for (const check of draft.reviewChecks) {
    if (check.text.trim() === '') out[`check-${check.key}`] = 'check';
  }
  return out;
}

const KEY_MAX = 32;

/**
 * A stable key for a new requirement or choice: readable where the text has Latin letters, since
 * the audit trail and the API name it, and never one of `taken`.
 */
export function newKey(text: string, taken: readonly string[], prefix: string): string {
  const slug = text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+|-+$/g, '')
    .slice(0, KEY_MAX - 3)
    .replace(/-+$/, '');
  const base = slug.length >= 2 ? slug : prefix;
  if (slug.length >= 2 && !taken.includes(base)) return base;
  for (let n = slug.length >= 2 ? 2 : 1; ; n += 1) {
    if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`;
  }
}

/** The text of the page's language, else the English one, else any it is written in. */
export function textIn<T>(texts: Readonly<Record<string, T>>, locale: string): T | undefined {
  return localizedEntry(texts, locale)?.text;
}

export const titleOf = (
  requirement: Pick<TypeRequirement, 'key' | 'locales'>,
  locale: string,
): string => textIn(requirement.locales, locale)?.title ?? requirement.key;

/** The fixed rows of a type: what every seller gives before the requirements an admin adds. */
export type FixedRow = 'declaration' | 'issuer' | 'document' | 'number' | 'issue-date' | 'expiry';
export function fixedRows(type: {
  readonly mode: string;
  readonly issuer: boolean;
  readonly document: boolean;
  readonly expiry: boolean;
  readonly maxValidity: boolean;
}): readonly FixedRow[] {
  const self = type.mode === 'SELF_DECLARATION';
  const rows: FixedRow[] = self ? ['declaration'] : [];
  if (!self && type.issuer) rows.push('issuer');
  if (type.document) rows.push('document');
  if (!self) rows.push('number');
  // The longest validity counts from the issue date, so the API then asks for it.
  if (!self && type.expiry && type.maxValidity) rows.push('issue-date');
  if (type.expiry) rows.push('expiry');
  return rows;
}

export interface ConditionChange {
  readonly key: string;
  readonly label: string;
  readonly before: string;
  readonly after: string;
  /** The API will ask for a second admin (its classifyRequirements and classifyLimits). */
  readonly waits: boolean;
}

export interface ChangeWords {
  /** A key under `certificates.types.conditions.change`. */
  readonly label: (key: string, values?: Record<string, string>) => string;
  readonly kind: (kind: string) => string;
  readonly required: (required: boolean) => string;
  readonly activity: (id: string) => string;
  readonly locale: string;
}

const NONE = '-';
const orderOf = <T extends { readonly key: string }>(list: readonly T[], other: readonly T[]) =>
  list.filter((entry) => other.some((each) => each.key === entry.key));
const sameKeys = (a: readonly { key: string }[], b: readonly { key: string }[]) =>
  a.map((entry) => entry.key).join() === b.map((entry) => entry.key).join();

function requirementChanges(
  published: readonly TypeRequirement[],
  next: readonly TypeRequirement[],
  words: ChangeWords,
): ConditionChange[] {
  const out: ConditionChange[] = [];
  const summary = (requirement: TypeRequirement) =>
    partsText([words.kind(requirement.kind), words.required(requirement.required)], words.locale);
  for (const before of published) {
    if (next.some((entry) => entry.key === before.key)) continue;
    out.push({
      key: `requirement-${before.key}`,
      label: words.label('requirement', { name: titleOf(before, words.locale) }),
      before: summary(before),
      after: words.label('removed'),
      waits: true,
    });
  }
  for (const now of next) {
    const name = titleOf(now, words.locale);
    const before = published.find((entry) => entry.key === now.key);
    const line = (
      part: string,
      was: string,
      is: string,
      waits = false,
      values: { readonly locale?: string } = {},
    ) => {
      if (was !== is)
        out.push({
          key: `requirement-${now.key}-${part}${values.locale ?? ''}`,
          label: words.label(part, {
            name,
            ...(values.locale === undefined
              ? {}
              : { locale: languageName(values.locale, words.locale) }),
          }),
          before: was === '' ? NONE : was,
          after: is === '' ? NONE : is,
          waits,
        });
    };
    if (before === undefined) {
      line('requirement', '', summary(now));
      continue;
    }
    line('requirement-kind', words.kind(before.kind), words.kind(now.kind), true);
    line(
      'requirement-required',
      words.required(before.required),
      words.required(now.required),
      before.required && !now.required,
    );
    for (const locale of new Set([...Object.keys(before.locales), ...Object.keys(now.locales)])) {
      const was = before.locales[locale];
      const is = now.locales[locale];
      line('requirement-title', was?.title ?? '', is?.title ?? '', false, { locale });
      line('requirement-help', was?.help ?? '', is?.help ?? '', false, { locale });
      const labels = (requirement: TypeRequirement) =>
        listText(
          (requirement.choices ?? []).map((choice) => choice.labels[locale] ?? ''),
          words.locale,
        );
      line('requirement-choices', labels(before), labels(now), false, { locale });
    }
  }
  const was = orderOf(published, next);
  const is = orderOf(next, published);
  if (!sameKeys(was, is))
    out.push({
      key: 'requirement-order',
      label: words.label('requirement-order'),
      before: listText(
        was.map((entry) => titleOf(entry, words.locale)),
        words.locale,
      ),
      after: listText(
        is.map((entry) => titleOf(entry, words.locale)),
        words.locale,
      ),
      waits: false,
    });
  return out;
}

/**
 * What the admin changed in the conditions, with the ones a second admin has to approve. A number
 * that is not valid yet shows as it was typed.
 */
export function conditionChanges(
  published: TypeContent,
  draft: ConditionsDraft,
  requiresExpiry: boolean,
  limits: ConditionLimits,
  words: ChangeWords,
): ConditionChange[] {
  const out: ConditionChange[] = [];
  const next = conditionsContent(draft, requiresExpiry, limits);
  const was = published.eligibleActivityIds ?? [];
  const is = draft.activityIds;
  if (was.length !== is.length || was.some((id) => !is.includes(id))) {
    const names = (ids: readonly string[]) =>
      ids.length === 0 ? words.label('everyone') : listText(ids.map(words.activity), words.locale);
    out.push({
      key: 'activities',
      label: words.label('activities'),
      before: names(was),
      after: names(is),
      waits: was.length > 0 && (is.length === 0 || is.some((id) => !was.includes(id))),
    });
  }
  for (const locale of Object.keys(draft.guides)) {
    const before = published.locales?.[locale]?.sellerGuide ?? '';
    const after = guideOf(draft, locale) ?? '';
    if (before !== after)
      out.push({
        key: `guide-${locale}`,
        label: words.label('guide', { locale: languageName(locale, words.locale) }),
        before: before === '' ? NONE : before,
        after: after === '' ? NONE : after,
        waits: false,
      });
  }
  out.push(...requirementChanges(published.requirements ?? [], next.requirements ?? [], words));

  const limit = (
    key: string,
    typed: string,
    before: number | null | undefined,
    after: number | null | undefined,
    eased: (was: number, now: number) => boolean,
  ) => {
    const old = before ?? null;
    const now = requiresExpiry ? typed.trim() : '';
    if ((old === null ? '' : String(old)) === now || (now !== '' && Number(now) === old)) return;
    out.push({
      key,
      label: words.label(key),
      before: old === null ? words.label('no-limit') : String(old),
      after: now === '' ? words.label('no-limit') : now,
      waits: old !== null && (now === '' || (typeof after === 'number' && eased(old, after))),
    });
  };
  limit(
    'max-validity',
    draft.maxValidity,
    published.maxValidityMonths,
    next.maxValidityMonths,
    (old, now) => now > old,
  );
  limit(
    'min-days',
    draft.minDays,
    published.minDaysLeft,
    next.minDaysLeft,
    (old, now) => now < old,
  );
  const oldDays = (published.reminderDays ?? []).join(', ');
  const newDays = requiresExpiry
    ? (daysIn(draft.reminders, limits)?.join(', ') ?? draft.reminders.trim())
    : '';
  if (oldDays !== newDays)
    out.push({
      key: 'reminders',
      label: words.label('reminders'),
      before: oldDays === '' ? words.label('market-days') : oldDays,
      after: newDays === '' ? words.label('market-days') : newDays,
      waits: false,
    });

  const oldChecks = published.reviewChecks ?? [];
  const newChecks = next.reviewChecks ?? [];
  for (const check of oldChecks) {
    const now = newChecks.find((entry) => entry.key === check.key);
    if (now?.text === check.text) continue;
    out.push({
      key: `check-${check.key}`,
      label: words.label('check'),
      before: check.text,
      after: now === undefined ? words.label('removed') : now.text === '' ? NONE : now.text,
      waits: now === undefined,
    });
  }
  for (const check of newChecks) {
    if (oldChecks.some((entry) => entry.key === check.key)) continue;
    out.push({
      key: `check-${check.key}`,
      label: words.label('check'),
      before: NONE,
      after: check.text === '' ? NONE : check.text,
      waits: false,
    });
  }
  const oldOrder = orderOf(oldChecks, newChecks);
  const newOrder = orderOf(newChecks, oldChecks);
  if (!sameKeys(oldOrder, newOrder))
    out.push({
      key: 'check-order',
      label: words.label('check-order'),
      before: listText(
        oldOrder.map((entry) => entry.text),
        words.locale,
      ),
      after: listText(
        newOrder.map((entry) => entry.text),
        words.locale,
      ),
      waits: false,
    });
  return out;
}
