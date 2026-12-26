// The form of one occasion: what it holds, what it checks before it is sent, and the words for what
// the API refused.
import type { ApiFailure } from '../api/client.ts';
import type { OccasionRow } from './types.ts';

export const MAX_NAME = 60;
export const MAX_WHEN = 120;
export const MAX_TEXT = 200;
export const MAX_CATEGORIES = 12;
export const MAX_LEAD_WEEKS = 26;

export interface OccasionForm {
  readonly name: string;
  readonly when: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly leadWeeks: string;
  /** The names with commas between them. */
  readonly categories: string;
  readonly suggestedText: string;
}
export type OccasionField = keyof OccasionForm;
export const OCCASION_FIELDS = [
  'name',
  'when',
  'startsOn',
  'endsOn',
  'leadWeeks',
  'categories',
  'suggestedText',
] as const satisfies readonly OccasionField[];
/** The message key of each wrong field, under `campaigns.occasions.error`. */
export type OccasionProblems = Readonly<Partial<Record<OccasionField, string>>>;

const EMPTY: OccasionForm = {
  name: '',
  when: '',
  startsOn: '',
  endsOn: '',
  leadWeeks: '4',
  categories: '',
  suggestedText: '',
};

export const occasionFormOf = (saved: OccasionRow | null): OccasionForm =>
  saved === null
    ? EMPTY
    : {
        name: saved.name,
        when: saved.when,
        startsOn: saved.startsOn ?? '',
        endsOn: saved.endsOn ?? '',
        leadWeeks: String(saved.leadWeeks),
        categories: saved.categories.join(', '),
        suggestedText: saved.suggestedText,
      };

const categoriesOf = (text: string): readonly string[] =>
  text
    .split(',')
    .map((one) => one.trim())
    .filter((one) => one !== '');

/** Confirmed days can be changed but not taken back, so they cannot be left empty again. */
export function occasionProblems(form: OccasionForm, saved: OccasionRow | null): OccasionProblems {
  const problems: Partial<Record<OccasionField, string>> = {};
  if (form.name.trim() === '') problems.name = 'required';
  if (form.when.trim() === '') problems.when = 'required';
  const dated =
    form.startsOn !== '' || form.endsOn !== '' || (saved !== null && saved.startsOn !== null);
  if (dated && form.startsOn === '') problems.startsOn = 'day-required';
  if (dated && form.endsOn === '') problems.endsOn = 'day-required';
  const weeks = form.leadWeeks.trim();
  if (!/^[0-9]{1,2}$/.test(weeks) || Number(weeks) > MAX_LEAD_WEEKS) problems.leadWeeks = 'weeks';
  const categories = categoriesOf(form.categories);
  if (categories.length > MAX_CATEGORIES) problems.categories = 'categories-many';
  else if (categories.some((one) => Array.from(one).length > MAX_NAME)) {
    problems.categories = 'category-long';
  }
  return problems;
}

/** What the API reads. The days go only when they are new, so nothing is confirmed unasked. */
export function occasionBody(form: OccasionForm, saved: OccasionRow | null, year: number) {
  const { startsOn, endsOn } = form;
  const dated =
    startsOn !== '' && (saved === null || startsOn !== saved.startsOn || endsOn !== saved.endsOn);
  return {
    name: form.name.trim(),
    when: form.when.trim(),
    categories: categoriesOf(form.categories),
    leadWeeks: Number(form.leadWeeks.trim()),
    suggestedText: form.suggestedText.trim(),
    shown: saved?.shown ?? true,
    ...(dated ? { dates: { year, startsOn, endsOn } } : {}),
    ...(saved === null ? {} : { expectedVersion: saved.version }),
  };
}

const KNOWN: ReadonlySet<string> = new Set([
  'required',
  'length',
  'taken',
  'too-many',
  'other-year',
  'before-start',
  'too-long',
]);

/** The refused fields the form has; anything else is a failure of the whole save. */
export function refusedFields({ details }: ApiFailure): OccasionProblems {
  const problems: Partial<Record<OccasionField, string>> = {};
  for (const { path, code } of details?.fields ?? []) {
    const [head = '', second] = path.split('.');
    const field = OCCASION_FIELDS.find((one) => one === (head === 'dates' ? second : head));
    if (field !== undefined) problems[field] ??= KNOWN.has(code) ? code : 'value';
  }
  return problems;
}
