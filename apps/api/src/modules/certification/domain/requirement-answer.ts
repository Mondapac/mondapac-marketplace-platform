import { err, ok } from '@mondapac/shared-kernel';
import type { Result, Temporal } from '@mondapac/shared-kernel';
import { parseDate, parseText, type DraftContent, type DraftField } from './seller-certificate';
import {
  REQUIREMENT_KEY_PATTERN,
  requirementsDiff,
  type TypeRequirement,
} from './type-requirement';

// A seller's answers to the requirements of a certification type (certificate structure build brief
// 1.3): the draft holds them beside the certificate's own fields, and a submission keeps the ones
// it was sent with, under its own type revision. A `file` requirement has no answer here: the files
// linked to it answer it. An unanswered requirement has no entry. Pure.

export const MAX_ANSWER_TEXT_LENGTH = 300;
/** Files on one `file` requirement; the certificate's own cap covers all its files together. */
export const MAX_DOCUMENTS_PER_REQUIREMENT = 3;

/** An answer in clear. A confirmation is only ever given: an unticked one is no answer. */
export type RequirementAnswer =
  | { readonly key: string; readonly kind: 'confirmation' }
  | { readonly key: string; readonly kind: 'short-text'; readonly text: string }
  | { readonly key: string; readonly kind: 'date'; readonly date: Temporal.PlainDate }
  | { readonly key: string; readonly kind: 'choice'; readonly choice: string };

/** An answer as a request or a response carries it: `true`, the text, the date or the choice key. */
export type AnswerValue = boolean | string;

export function answerValueOf(answer: RequirementAnswer): AnswerValue {
  switch (answer.kind) {
    case 'confirmation':
      return true;
    case 'short-text':
      return answer.text;
    case 'date':
      return answer.date.toString();
    case 'choice':
      return answer.choice;
  }
}

/** The answers by requirement key, as a response carries them. */
export const answerValuesOf = (
  answers: readonly RequirementAnswer[],
): Readonly<Record<string, AnswerValue>> =>
  Object.fromEntries(answers.map((answer) => [answer.key, answerValueOf(answer)]));

const pathOf = (key: string): string => `answers.${key}`;

function parseAnswer(
  value: unknown,
  requirement: TypeRequirement,
  fields: DraftField[],
): RequirementAnswer | null {
  const { key } = requirement;
  const path = pathOf(key);
  if (value === null) return null;
  switch (requirement.kind) {
    case 'confirmation':
      if (typeof value === 'boolean') return value ? { key, kind: 'confirmation' } : null;
      fields.push({ path, code: 'type' });
      return null;
    case 'short-text': {
      const text = parseText(value, path, MAX_ANSWER_TEXT_LENGTH, fields);
      return text === null ? null : { key, kind: 'short-text', text };
    }
    case 'date': {
      const date = parseDate(value, path, fields);
      return date === null ? null : { key, kind: 'date', date };
    }
    case 'choice':
      if (requirement.choices.some((choice) => choice.key === value)) {
        return { key, kind: 'choice', choice: value as string };
      }
      fields.push({ path, code: typeof value === 'string' ? 'unknown' : 'type' });
      return null;
    case 'file':
      // Answered by uploading a file to the requirement, never by a value.
      fields.push({ path, code: 'not-applicable' });
      return null;
  }
}

/**
 * The answers a seller sends, against the requirements of the revision the form showed: an object
 * of requirement key to value, `null` or an absent key for no answer. A key that revision does not
 * ask is refused. Completeness is the submit's check. Answered in the order of the requirements.
 */
export function parseAnswers(
  input: unknown,
  requirements: readonly TypeRequirement[],
): Result<readonly RequirementAnswer[], readonly DraftField[]> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return err([{ path: 'answers', code: 'type' }]);
  }
  const sent = new Map<string, unknown>(Object.entries(input));
  const fields: DraftField[] = [];
  const answers: RequirementAnswer[] = [];
  for (const requirement of requirements) {
    if (!sent.has(requirement.key)) continue;
    const answer = parseAnswer(sent.get(requirement.key), requirement, fields);
    if (answer !== null) answers.push(answer);
    sent.delete(requirement.key);
  }
  for (const key of [...sent.keys()].slice(0, 10)) {
    // A key of another shape is the caller's text: it is not echoed.
    const path = REQUIREMENT_KEY_PATTERN.test(key) ? pathOf(key) : 'answers';
    fields.push({ path, code: 'unknown-field' });
  }
  return fields.length > 0 ? err(fields) : ok(answers);
}

/** True when both hold the same answers, in whatever order. */
export function sameAnswers(
  a: readonly RequirementAnswer[],
  b: readonly RequirementAnswer[],
): boolean {
  if (a.length !== b.length) return false;
  const other = new Map(b.map((answer) => [answer.key, answer]));
  return a.every((answer) => {
    const match = other.get(answer.key);
    return match?.kind === answer.kind && answerValueOf(match) === answerValueOf(answer);
  });
}

/**
 * The answers that still answer `requirements`: the requirement is there, asks for the same kind
 * and, for a choice, still offers it. An answer given under an older revision carries over by key.
 */
export function answersThatFit(
  answers: readonly RequirementAnswer[],
  requirements: readonly TypeRequirement[],
): readonly RequirementAnswer[] {
  const asked = new Map(requirements.map((requirement) => [requirement.key, requirement]));
  return answers.filter((answer) => {
    const requirement = asked.get(answer.key);
    return (
      requirement?.kind === answer.kind &&
      (answer.kind !== 'choice' ||
        requirement.choices.some((choice) => choice.key === answer.choice))
    );
  });
}

export interface RequirementChange {
  readonly key: string;
  readonly change: 'added' | 'changed' | 'removed';
}

/**
 * What is new in `next` for a seller who has seen `seen`: per requirement added, changed in any way
 * a seller reads (kind, required, a text, a choice) or removed. A new order alone is no change.
 */
export function requirementChanges(
  seen: readonly TypeRequirement[],
  next: readonly TypeRequirement[],
): readonly RequirementChange[] {
  const before = new Map(seen.map((requirement) => [requirement.key, requirement]));
  const kept = new Set(next.map((requirement) => requirement.key));
  return [
    ...next.flatMap((requirement): RequirementChange[] => {
      const was = before.get(requirement.key);
      if (was === undefined) return [{ key: requirement.key, change: 'added' }];
      const { rules, texts } = requirementsDiff([was], [requirement]);
      return rules.length + texts.length > 0
        ? [{ key: requirement.key, change: 'changed' }]
        : [];
    }),
    ...seen
      .filter((requirement) => !kept.has(requirement.key))
      .map((requirement): RequirementChange => ({ key: requirement.key, change: 'removed' })),
  ];
}

/** The `file` requirement of that key, or null: only such a requirement takes a file. */
export const fileRequirementOf = (
  requirements: readonly TypeRequirement[],
  key: string,
): TypeRequirement | null =>
  requirements.find((requirement) => requirement.key === key && requirement.kind === 'file') ??
  null;

/**
 * What the draft misses for the requirements of the revision in force: a required one with no
 * answer (a file requirement: no file) is `required`, and a file kept for a requirement that is no
 * longer asked is `not-asked`, so a seller takes it off and no file is dropped in silence.
 * `fileKeys` is the requirement of each file on the draft, null for one of the certificate itself.
 */
export function incompleteRequirements(
  requirements: readonly TypeRequirement[],
  answers: readonly RequirementAnswer[],
  fileKeys: readonly (string | null)[],
): readonly DraftField[] {
  const answered = new Set([
    ...answersThatFit(answers, requirements).map((answer) => answer.key),
    ...fileKeys.filter((key) => key !== null && fileRequirementOf(requirements, key) !== null),
  ]);
  const orphans = new Set(
    fileKeys.filter((key) => key !== null && fileRequirementOf(requirements, key) === null),
  );
  return [
    ...requirements
      .filter((requirement) => requirement.required && !answered.has(requirement.key))
      .map((requirement) => ({ path: pathOf(requirement.key), code: 'required' })),
    ...[...orphans].map((key) => ({ path: pathOf(key!), code: 'not-asked' })),
  ];
}

/** Everything a submission's content hash covers. */
export interface HashedContent {
  readonly typeRevisionId: string;
  readonly content: DraftContent;
  readonly answers: readonly RequirementAnswer[];
  /** In the order of the submission. */
  readonly documents: readonly {
    readonly sha256: string;
    readonly requirementKey: string | null;
  }[];
}

/**
 * The form of a submission's content that its `content_hash` is computed over, by
 * `content_schema_version` (data design 3.5). Version 2 adds the answers and the requirement each
 * file answers; version 1 stays as it was, so a submission sent before still verifies. A form is
 * never changed once a submission was stored with it: a new content is a new version.
 */
export function submissionContentForm(version: 1 | 2, hashed: HashedContent) {
  const { content, documents } = hashed;
  const fields = {
    schemaVersion: version,
    typeRevisionId: hashed.typeRevisionId,
    issuerId: content.issuerId,
    certificateNumber: content.certificateNumber,
    issueDate: content.issueDate === null ? null : content.issueDate.toString(),
    expiryDate: content.expiryDate === null ? null : content.expiryDate.toString(),
    selfDeclared: content.selfDeclared,
    selfDeclarationNote: content.selfDeclarationNote,
  };
  if (version === 1) {
    return { ...fields, documents: documents.map((document) => document.sha256) };
  }
  return {
    ...fields,
    answers: [...hashed.answers]
      .sort((a, b) => (a.key < b.key ? -1 : 1))
      .map((answer) => ({ key: answer.key, kind: answer.kind, value: answerValueOf(answer) })),
    documents: documents.map(({ sha256, requirementKey }) => ({ sha256, requirementKey })),
  };
}
