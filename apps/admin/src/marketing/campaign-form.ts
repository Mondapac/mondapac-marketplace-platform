import { instantToLocal, localToInstant } from '../content/slides/zone-time.ts';
import { decimalOf } from '../promotions-settings/form.ts';
import { isMore, parseAmount } from '../wallet/money.ts';
import {
  yearOf,
  type CalendarOccasion,
  type CampaignDetail,
  type CampaignGoal,
  type CampaignKind,
  type CampaignOptions,
} from './types.ts';

// The admin form of a campaign (marketing plan PR 4.1): what the fields hold as typed, what fails
// before anything is sent, and the body the create and edit routes take. Times are on the clock of
// the Market's zone. The API checks everything again.

export const MAX_NAME = 120;
export const MAX_ZONES = 50;
/** The longest a campaign may run (the API's cap). */
const MAX_DAYS = 366;
const DAY_MS = 86_400_000;

export interface CampaignForm {
  readonly name: string;
  readonly goal: CampaignGoal;
  readonly kind: CampaignKind;
  /** '' is no occasion. */
  readonly occasion: string;
  readonly year: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly limited: boolean;
  readonly budget: string;
  readonly zones: readonly string[];
}
export type CampaignField = 'name' | 'year' | 'startsAt' | 'endsAt' | 'budget' | 'zones';
export type CampaignFormProblems = Readonly<Partial<Record<CampaignField, string>>>;

export function emptyCampaign(options: CampaignOptions, now: string): CampaignForm {
  return {
    name: '',
    goal: 'NEW_BUYERS',
    kind: 'PLATFORM',
    occasion: '',
    year: instantToLocal(now, options.timeZone).slice(0, 4),
    startsAt: '',
    endsAt: '',
    limited: true,
    budget: '',
    zones: [],
  };
}

/** The day after a plain day. */
export const dayAfter = (day: string): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/**
 * A new campaign for an occasion: its name with the year and, once an admin confirmed them, its
 * days (from the start of the first to the end of the last). Unconfirmed days stay empty: the
 * system never works out a date.
 */
export function fromOccasion(
  options: CampaignOptions,
  occasion: Pick<CalendarOccasion, 'key' | 'name' | 'year' | 'startsOn' | 'endsOn'>,
  now: string,
): CampaignForm {
  return {
    ...emptyCampaign(options, now),
    name: `${occasion.name} ${occasion.year}`,
    goal: 'REPEAT_ORDERS',
    occasion: occasion.key,
    year: String(occasion.year),
    startsAt: occasion.startsOn === null ? '' : `${occasion.startsOn}T00:00`,
    endsAt: occasion.endsOn === null ? '' : `${dayAfter(occasion.endsOn)}T00:00`,
  };
}

export function campaignFormOf(saved: CampaignDetail, options: CampaignOptions): CampaignForm {
  const { timeZone } = options;
  return {
    name: saved.name,
    goal: saved.goal,
    kind: saved.kind,
    occasion: saved.occasion?.key ?? '',
    year: String(saved.occasion?.year ?? instantToLocal(saved.startsAt, timeZone).slice(0, 4)),
    startsAt: instantToLocal(saved.startsAt, timeZone),
    endsAt: instantToLocal(saved.endsAt, timeZone),
    limited: saved.budgetMinor !== null,
    budget: saved.budgetMinor === null ? '' : decimalOf(saved.budgetMinor, saved.currency),
    zones: saved.zones,
  };
}

/** A copy keeps the plan, not the time, the occasion's year or the promotions. */
export function duplicateCampaign(
  saved: CampaignDetail,
  options: CampaignOptions,
  now: string,
  name: string,
): CampaignForm {
  const { year } = emptyCampaign(options, now);
  // The template may have left the Market's settings since.
  const known = options.occasions.some(({ key }) => key === saved.occasion?.key);
  return {
    ...campaignFormOf(saved, options),
    name: name.slice(0, MAX_NAME),
    ...(known ? {} : { occasion: '' }),
    year,
    startsAt: '',
    endsAt: '',
  };
}

/** What fails now, by field, before anything is sent. */
export function campaignProblems(
  form: CampaignForm,
  options: CampaignOptions,
): CampaignFormProblems {
  const problems: Partial<Record<CampaignField, string>> = {};
  if (form.name.trim() === '') problems.name = 'required';
  else if (Array.from(form.name.trim()).length > MAX_NAME) problems.name = 'too-long';
  if (form.occasion !== '' && yearOf(form.year.trim()) === null) problems.year = 'year';
  if (form.limited) {
    const parsed = parseAmount(form.budget, options.currency);
    if (!parsed.ok) problems.budget = parsed.problem === 'required' ? 'required' : 'amount';
  }
  if (form.kind === 'LOCAL' && form.zones.length === 0) problems.zones = 'zones';
  const instants = { startsAt: '', endsAt: '' };
  for (const field of ['startsAt', 'endsAt'] as const) {
    const instant = localToInstant(form[field], options.timeZone);
    if (form[field] === '') problems[field] = 'required';
    else if (instant === null) problems[field] = 'date';
    else instants[field] = instant;
  }
  if (instants.startsAt !== '' && instants.endsAt !== '') {
    const length = Date.parse(instants.endsAt) - Date.parse(instants.startsAt);
    if (length <= 0) problems.endsAt = 'before-start';
    else if (length > MAX_DAYS * DAY_MS) problems.endsAt = 'too-long-time';
  }
  return problems;
}

/** The body of the create and edit routes, from a form with no problems. */
export function campaignRequest(
  form: CampaignForm,
  options: CampaignOptions,
  saved: CampaignDetail | null,
): Record<string, unknown> {
  const { currency, timeZone } = options;
  const budget = parseAmount(form.budget, currency);
  // A time that was not touched goes back as it is stored: the field shows no seconds.
  const instant = (local: string, stored: string | undefined) =>
    stored !== undefined && instantToLocal(stored, timeZone) === local
      ? stored
      : (localToInstant(local, timeZone) ?? local);
  return {
    name: form.name.trim(),
    goal: form.goal,
    kind: form.kind,
    occasion: form.occasion === '' ? null : { key: form.occasion, year: Number(form.year.trim()) },
    startsAt: instant(form.startsAt, saved?.startsAt),
    endsAt: instant(form.endsAt, saved?.endsAt),
    // Undefined never leaves here with a checked form; the API refuses it rather than guess.
    budgetMinor: form.limited ? (budget.ok ? budget.minor : undefined) : null,
    zones: form.kind === 'LOCAL' ? form.zones : [],
  };
}

/** Whether saving asks a fresh two-step code: a planned campaign gets a larger budget at stake. */
export function asksCode(
  form: CampaignForm,
  options: CampaignOptions,
  saved: CampaignDetail | null,
): boolean {
  if (saved === null || saved.state === 'DRAFT' || saved.budgetMinor === null) return false;
  if (!form.limited) return true;
  const budget = parseAmount(form.budget, options.currency);
  return (
    budget.ok &&
    isMore(budget.minor, saved.budgetMinor) &&
    isMore(budget.minor, options.budgetStepUpMinor)
  );
}

const FIELD_OF: Readonly<Record<string, CampaignField>> = {
  name: 'name',
  occasion: 'year',
  startsAt: 'startsAt',
  endsAt: 'endsAt',
  budgetMinor: 'budget',
  zones: 'zones',
};
/** The codes of the API the form words by themselves; anything else is "Check this value". */
const WORDS: Readonly<Record<string, string>> = {
  'name:required': 'required',
  'name:length': 'too-long',
  'startsAt:locked': 'locked',
  'endsAt:before-start': 'before-start',
  'endsAt:too-long': 'too-long-time',
  'endsAt:in-past': 'in-past',
  'zones:required': 'zones',
  // An area on its own field, `zones.<n>`: it is not in the Market, or not any more.
  'zones:not-found': 'zones-gone',
};
export function campaignProblemsFromApi(
  fields: readonly { readonly path: string; readonly code: string }[],
): { readonly problems: CampaignFormProblems; readonly unplaced: boolean } {
  const problems: Partial<Record<CampaignField, string>> = {};
  let unplaced = false;
  for (const { path, code } of fields) {
    const root = path.split('.')[0] ?? '';
    const field = FIELD_OF[root];
    if (field === undefined) unplaced = true;
    else problems[field] ??= WORDS[`${path}:${code}`] ?? WORDS[`${root}:${code}`] ?? 'value';
  }
  return { problems, unplaced };
}
