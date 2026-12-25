import type { ReactNode } from 'react';
import { DocumentList } from './document-list.tsx';
import { answerOf, choiceLabel, filesOf, isAnswered } from './requirements.ts';
import type { CertificateDetail, CertificateRequirement } from './types.ts';

/** The words an answer needs from the page. */
export interface AnswerWords {
  readonly locale: string;
  readonly confirmed: string;
  readonly day: (value: string | null) => string | null;
}

/** An answer to a requirement as text, or its files; null when there is none. */
export function requirementAnswer(
  detail: CertificateDetail,
  item: CertificateRequirement,
  words: AnswerWords,
): ReactNode | null {
  if (item.kind === 'file') {
    const files = filesOf(detail.documents, item.key);
    return files.length === 0 ? null : <DocumentList documents={files} named="file" />;
  }
  const answers = detail.requirements?.answers ?? {};
  if (!isAnswered(answers, item)) return null;
  const value = answerOf(answers, item);
  if (typeof value !== 'string') return words.confirmed;
  if (item.kind === 'date') return words.day(value) ?? value;
  if (item.kind === 'choice') {
    const label = choiceLabel(item, value, words.locale);
    return <bdi lang={label.locale}>{label.text}</bdi>;
  }
  return (
    <span dir="auto" className="wrap-anywhere">
      {value}
    </span>
  );
}
