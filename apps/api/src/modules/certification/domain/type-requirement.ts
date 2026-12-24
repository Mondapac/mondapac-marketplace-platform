import { hasForbiddenTypeWord, multilineTextOk, textOk } from './type-text';

// The requirements of a certification type (certificate structure design 9; build brief 1.1a): what
// a seller answers when applying, besides the certificate file, its number and its dates, which
// stay the type's fixed fields. They belong to one type revision and are never edited: a change is
// a new revision, and an application is reviewed under the revision it was sent with.

export const REQUIREMENT_KINDS = ['confirmation', 'short-text', 'date', 'choice', 'file'] as const;
export type RequirementKind = (typeof REQUIREMENT_KINDS)[number];

export const MAX_REQUIREMENTS = 12;
export const MAX_REQUIREMENT_TITLE_LENGTH = 120;
export const MAX_REQUIREMENT_HELP_LENGTH = 300;
export const MIN_REQUIREMENT_CHOICES = 2;
export const MAX_REQUIREMENT_CHOICES = 10;
export const MAX_CHOICE_LABEL_LENGTH = 80;
/** The stable key of a requirement or a choice: an answer names it, so it never follows the text. */
export const REQUIREMENT_KEY_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;

export interface RequirementText {
  readonly title: string;
  /** May have line breaks; null is none. */
  readonly help: string | null;
}

export interface RequirementChoice {
  readonly key: string;
  /** One label per language the requirement is written in. */
  readonly labels: Readonly<Record<string, string>>;
}

export interface TypeRequirement {
  readonly key: string;
  readonly kind: RequirementKind;
  readonly required: boolean;
  readonly locales: Readonly<Record<string, RequirementText>>;
  /** In the order shown; empty for every kind but `choice`. */
  readonly choices: readonly RequirementChoice[];
}

/** `requirement` is the position in the list as it was sent, from 0. */
export type RequirementProblem =
  | { readonly code: 'type.requirements-too-many' }
  | {
      readonly code:
        | 'type.requirement-key-invalid'
        | 'type.requirement-key-duplicate'
        | 'type.requirement-kind-invalid'
        | 'type.requirement-choices-invalid';
      readonly requirement: number;
    }
  | {
      readonly code:
        | 'type.requirement-locale-missing'
        | 'type.requirement-locale-not-supported'
        | 'type.requirement-text-invalid'
        | 'type.requirement-forbidden-word';
      readonly requirement: number;
      readonly locale: string;
    };

/** The requirements of a revision's content; none for a revision saved before they existed. */
export const requirementsOf = (content: {
  readonly requirements?: readonly TypeRequirement[];
}): readonly TypeRequirement[] => content.requirements ?? [];

function choicesOk(requirement: TypeRequirement): boolean {
  const { choices } = requirement;
  if (requirement.kind !== 'choice') return choices.length === 0;
  return (
    choices.length >= MIN_REQUIREMENT_CHOICES &&
    choices.length <= MAX_REQUIREMENT_CHOICES &&
    choices.every((choice) => REQUIREMENT_KEY_PATTERN.test(choice.key)) &&
    new Set(choices.map((choice) => choice.key)).size === choices.length
  );
}

/**
 * Validates the requirements of a revision: at most {@link MAX_REQUIREMENTS}, unique stable keys,
 * a known kind, choices only for `choice`, and a title in every language of `requiredLocales`
 * (as the type's own name) and only in one of `allowedLocales`. Every choice is labelled in exactly
 * the languages the requirement is written in, and no two choices read the same. The texts pass
 * the type's plain-text rule and forbidden words.
 */
export function validateRequirements(
  requirements: readonly TypeRequirement[],
  requiredLocales: readonly string[],
  allowedLocales: readonly string[],
): readonly RequirementProblem[] {
  if (requirements.length > MAX_REQUIREMENTS) return [{ code: 'type.requirements-too-many' }];
  const problems: RequirementProblem[] = [];
  const seen = new Set<string>();
  requirements.forEach((entry, requirement) => {
    if (!REQUIREMENT_KEY_PATTERN.test(entry.key)) {
      problems.push({ code: 'type.requirement-key-invalid', requirement });
    } else if (seen.has(entry.key)) {
      problems.push({ code: 'type.requirement-key-duplicate', requirement });
    }
    seen.add(entry.key);
    if (!REQUIREMENT_KINDS.includes(entry.kind)) {
      problems.push({ code: 'type.requirement-kind-invalid', requirement });
    } else if (!choicesOk(entry)) {
      problems.push({ code: 'type.requirement-choices-invalid', requirement });
    }
    for (const locale of requiredLocales) {
      if (!Object.hasOwn(entry.locales, locale)) {
        problems.push({ code: 'type.requirement-locale-missing', requirement, locale });
      }
    }
    // A choice label in a language the requirement itself is not written in.
    const written = new Set(Object.keys(entry.locales));
    const labelled = new Set(entry.choices.flatMap((choice) => Object.keys(choice.labels)));
    for (const locale of new Set([...written, ...labelled])) {
      if (!allowedLocales.includes(locale)) {
        problems.push({ code: 'type.requirement-locale-not-supported', requirement, locale });
        continue;
      }
      if (!written.has(locale)) {
        problems.push({ code: 'type.requirement-text-invalid', requirement, locale });
        continue;
      }
      const { title, help } = entry.locales[locale]!;
      const labels = entry.choices.map((choice) =>
        Object.hasOwn(choice.labels, locale) ? choice.labels[locale]! : '',
      );
      if (
        !textOk(title, MAX_REQUIREMENT_TITLE_LENGTH) ||
        (help !== null && !multilineTextOk(help, MAX_REQUIREMENT_HELP_LENGTH)) ||
        !labels.every((label) => textOk(label, MAX_CHOICE_LABEL_LENGTH)) ||
        new Set(labels.map((label) => label.normalize('NFKC').toLowerCase())).size !== labels.length
      ) {
        problems.push({ code: 'type.requirement-text-invalid', requirement, locale });
      } else if ([title, help ?? '', ...labels].some(hasForbiddenTypeWord)) {
        problems.push({ code: 'type.requirement-forbidden-word', requirement, locale });
      }
    }
  });
  return problems;
}

export type RequirementRelaxation =
  'requirement-removed' | 'requirement-no-longer-required' | 'requirement-kind-changed';

const byKey = (requirements: readonly TypeRequirement[]): ReadonlyMap<string, TypeRequirement> =>
  new Map(requirements.map((requirement) => [requirement.key, requirement]));

/**
 * What eases the requirements (review condition R6): one removed, one no longer required, or one
 * that asks for another kind of answer. Each waits for a second admin. A renamed key is a removal.
 * Adding, tightening, reordering, rewording and the list of choices do not wait.
 */
export function classifyRequirements(
  previous: readonly TypeRequirement[],
  next: readonly TypeRequirement[],
): readonly RequirementRelaxation[] {
  const after = byKey(next);
  const found = new Set<RequirementRelaxation>();
  for (const before of previous) {
    const now = after.get(before.key);
    if (now === undefined) found.add('requirement-removed');
    else {
      if (before.required && !now.required) found.add('requirement-no-longer-required');
      if (before.kind !== now.kind) found.add('requirement-kind-changed');
    }
  }
  return [...found];
}

/**
 * How many requirements that collect a seller's own text or file `next` has and `previous` had not
 * (added, or turned into one). The audit entry of a save names both counts (R18): such a requirement
 * can collect personal data, so who added it is on record.
 */
export function collectingRequirementsAdded(
  previous: readonly TypeRequirement[],
  next: readonly TypeRequirement[],
): { readonly textRequirementsAdded: number; readonly fileRequirementsAdded: number } {
  const before = byKey(previous);
  const added = (kind: RequirementKind) =>
    next.filter((r) => r.kind === kind && before.get(r.key)?.kind !== kind).length;
  return {
    textRequirementsAdded: added('short-text'),
    fileRequirementsAdded: added('file'),
  };
}

interface DiffLine {
  readonly path: string;
  readonly before: string | boolean | null;
  readonly after: string | boolean | null;
  readonly relaxes: boolean;
}

/** The keys both lists have, in the order of the first: a different order of them is a move. */
const sharedOrder = (list: readonly { key: string }[], other: readonly { key: string }[]) => {
  const keys = new Set(other.map((entry) => entry.key));
  return list
    .filter((entry) => keys.has(entry.key))
    .map((entry) => entry.key)
    .join(', ');
};

/**
 * The lines of the diff a second admin reads for the requirements. Per requirement:
 * `requirements.<key>` (its kind; removed, added or changed), `.required`, `.title.<locale>`,
 * `.help.<locale>`, `.choices.<choice>.<locale>` and `.choice-order`; an added or removed
 * requirement lists all of them, so nothing is approved unseen. Last, `requirement-order`.
 * `rules` holds the first two for every requirement, apart from the wording, so that a list of
 * changed paths that is cut short (a review request keeps the first ones) still names each kind.
 * `relaxes` is the rule of {@link classifyRequirements}, on the line it is about.
 */
export function requirementsDiff(
  before: readonly TypeRequirement[],
  after: readonly TypeRequirement[],
): { readonly rules: readonly DiffLine[]; readonly texts: readonly DiffLine[] } {
  const rules: DiffLine[] = [];
  const texts: DiffLine[] = [];
  const line = (
    to: DiffLine[],
    path: string,
    was: string | boolean | null,
    now: string | boolean | null,
    relaxes = false,
  ) => {
    if (was !== now) to.push({ path, before: was, after: now, relaxes });
  };
  const old = byKey(before);
  const fresh = byKey(after);
  for (const key of new Set([...old.keys(), ...fresh.keys()])) {
    const was = old.get(key) ?? null;
    const now = fresh.get(key) ?? null;
    const path = `requirements.${key}`;
    line(rules, path, was?.kind ?? null, now?.kind ?? null, was !== null);
    line(
      rules,
      `${path}.required`,
      was?.required ?? null,
      now?.required ?? null,
      was?.required === true && now?.required === false,
    );
    const locales = [
      ...new Set([...Object.keys(was?.locales ?? {}), ...Object.keys(now?.locales ?? {})]),
    ].sort();
    for (const locale of locales) {
      line(
        texts,
        `${path}.title.${locale}`,
        was?.locales[locale]?.title ?? null,
        now?.locales[locale]?.title ?? null,
      );
      line(
        texts,
        `${path}.help.${locale}`,
        was?.locales[locale]?.help ?? null,
        now?.locales[locale]?.help ?? null,
      );
    }
    const labelsOf = (requirement: TypeRequirement | null) =>
      new Map((requirement?.choices ?? []).map((choice) => [choice.key, choice.labels]));
    const oldLabels = labelsOf(was);
    const newLabels = labelsOf(now);
    for (const choice of new Set([...oldLabels.keys(), ...newLabels.keys()])) {
      for (const locale of locales) {
        line(
          texts,
          `${path}.choices.${choice}.${locale}`,
          oldLabels.get(choice)?.[locale] ?? null,
          newLabels.get(choice)?.[locale] ?? null,
        );
      }
    }
    if (was !== null && now !== null) {
      line(
        texts,
        `${path}.choice-order`,
        sharedOrder(was.choices, now.choices),
        sharedOrder(now.choices, was.choices),
      );
    }
  }
  line(texts, 'requirement-order', sharedOrder(before, after), sharedOrder(after, before));
  return { rules, texts };
}
