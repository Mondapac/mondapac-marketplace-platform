import {
  marketText,
  type CertificateAnswer,
  type CertificateDetail,
  type CertificateDocument,
  type CertificateDraft,
  type CertificateRequirement,
  type CertificateTypeOption,
} from './types.ts';

// The pure half of the type's requirements in the certificate form (certificate structure PR 1.5):
// which file answers what, what is still missing, and the answers a save sends.

/** The answers as the form holds them: an empty text, date or choice is '', no tick is false. */
export type AnswerValues = Readonly<Record<string, CertificateAnswer>>;

/** The one form field for the files of requirements that are no longer asked. */
export const OLD_FILES_FIELD = 'oldFiles';

export const itemsOf = (detail: CertificateDetail): readonly CertificateRequirement[] =>
  detail.requirements?.items ?? [];

/** The path the API names an answer by, and the id of its field on the form. */
export const answerPath = (key: string): string => `answers.${key}`;

const emptyAnswer = (item: CertificateRequirement): CertificateAnswer =>
  item.kind === 'confirmation' ? false : '';

/** The value of one answer; an unanswered one, or one of a requirement just added, is empty. */
export const answerOf = (values: AnswerValues, item: CertificateRequirement): CertificateAnswer =>
  values[item.key] ?? emptyAnswer(item);

export const isAnswered = (values: AnswerValues, item: CertificateRequirement): boolean => {
  const value = answerOf(values, item);
  return typeof value === 'string' ? value.trim() !== '' : value;
};

/** The answers of a save: every requirement but the files', null for no answer. */
export function answersBody(
  values: AnswerValues,
  items: readonly CertificateRequirement[],
): Record<string, CertificateAnswer | null> {
  return Object.fromEntries(
    items
      .filter((item) => item.kind !== 'file')
      .map((item) => {
        const value = answerOf(values, item);
        return [
          item.key,
          !isAnswered(values, item) ? null : typeof value === 'string' ? value.trim() : value,
        ];
      }),
  );
}

/** The files that answer the requirement `key`, or with null those of the certificate itself. */
export const filesOf = (
  documents: readonly CertificateDocument[],
  key: string | null,
): readonly CertificateDocument[] =>
  documents.filter((document) => (document.requirementKey ?? null) === key);

/** The files of a requirement that is no longer asked; the API refuses a submit that has one. */
export function filesNotAsked(
  documents: readonly CertificateDocument[],
  items: readonly CertificateRequirement[],
): readonly CertificateDocument[] {
  const asked = new Set(items.filter((item) => item.kind === 'file').map((item) => item.key));
  return documents.filter((document) => {
    const key = document.requirementKey ?? null;
    return key !== null && !asked.has(key);
  });
}

/** The form field of a path the API names: a file no longer asked for has one field for all. */
export function fieldOfPath(path: string, items: readonly CertificateRequirement[]): string {
  if (!path.startsWith('answers.')) return path;
  return items.some((item) => answerPath(item.key) === path) ? path : OLD_FILES_FIELD;
}

/** What the check below reads of a certificate: as saved, or as the form holds it now. */
export interface CheckedCertificate {
  readonly draft: CertificateDraft;
  readonly documents: readonly CertificateDocument[];
  readonly requirements?: CertificateDetail['requirements'] | undefined;
}

/**
 * What the API would refuse as `certificate.incomplete`, worked out from the type's form settings
 * and requirements (the same rules as the domain's `incompleteFields` and
 * `incompleteRequirements`): the form and the review page name the missing items before the seller
 * submits, in the order of the form. The API checks again and its answer wins.
 */
export function missingFields(
  type: CertificateTypeOption,
  { draft, documents, requirements }: CheckedCertificate,
): readonly string[] {
  const missing: string[] = [];
  if (type.verificationMode === 'SELF_DECLARATION') {
    if (draft.selfDeclared !== true) missing.push('selfDeclared');
  } else {
    const issuerOpen = type.issuers.some((issuer) => issuer.issuerId === draft.issuerId);
    if (type.requiresIssuerRegistry && (draft.issuerId === null || !issuerOpen)) {
      missing.push('issuerId');
    }
    if (draft.certificateNumber === null) missing.push('certificateNumber');
    // The longest validity counts from the issue date.
    if ((type.maxValidityMonths ?? null) !== null && draft.issueDate === null) {
      missing.push('issueDate');
    }
  }
  if (type.requiresExpiry && draft.expiryDate === null) missing.push('expiryDate');
  const items = requirements?.items ?? [];
  for (const item of items) {
    const answered =
      item.kind === 'file'
        ? filesOf(documents, item.key).length > 0
        : isAnswered(requirements?.answers ?? {}, item);
    if (item.required && !answered) missing.push(answerPath(item.key));
  }
  if (type.requiresDocument && filesOf(documents, null).length < 1) missing.push('documents');
  if (filesNotAsked(documents, items).length > 0) missing.push(OLD_FILES_FIELD);
  return missing;
}

/** What a missing field asks for, in words: a message key. */
export function missingKeyOf(field: string, items: readonly CertificateRequirement[]): string {
  if (field === OLD_FILES_FIELD) return 'certification.form.error.not-asked';
  if (field === 'documents') return 'certification.form.error.add-file';
  if (field === 'selfDeclared') return 'certification.form.error.confirm';
  switch (items.find((item) => answerPath(item.key) === field)?.kind) {
    case 'file':
      return 'certification.form.error.add-file';
    case 'choice':
      return 'certification.form.error.choose';
    case 'confirmation':
      return 'certification.form.error.confirm';
    default:
      return 'certification.form.error.required';
  }
}

/** The requirement's title in the panel's language, with the locale it is in. */
export function requirementTitle(
  item: CertificateRequirement,
  locale: string,
): { readonly locale: string | undefined; readonly text: string } {
  const found = marketText(item.locales, locale);
  return { locale: found?.locale, text: found?.text.title ?? item.key };
}

/** The words of a choice, with the locale they are in; the key itself when it has none. */
export function choiceLabel(
  item: CertificateRequirement,
  key: string,
  locale: string,
): { readonly locale: string | undefined; readonly text: string } {
  const found = marketText(item.choices.find((choice) => choice.key === key)?.labels, locale);
  return { locale: found?.locale, text: found?.text ?? key };
}
