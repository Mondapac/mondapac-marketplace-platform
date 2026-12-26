import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { inLocale } from './label.ts';
import { SubmissionFiles, type NumberedFile } from './submission-files.tsx';
import type { ReviewRequirement } from './types.ts';

/**
 * What the submission's own type revision asked and what the seller answered, in the order the
 * seller saw. Answers are shown as plain text; a file answer lists its files.
 */
export function SellerAnswers({
  certificateId,
  requirements,
  files,
}: {
  readonly certificateId: string;
  readonly requirements: readonly ReviewRequirement[];
  readonly files: readonly NumberedFile[];
}) {
  const t = useTranslations('certificates.review.answers');
  const locale = useLocale();

  function answerOf(asked: ReviewRequirement): ReactNode {
    const muted = (text: string) => <span className="text-fg-muted">{text}</span>;
    if (!asked.answered) return muted(t('not-answered'));
    if (asked.kind === 'file') {
      const own = files.filter(({ file }) => file.requirementKey === asked.key);
      return <SubmissionFiles certificateId={certificateId} files={own} />;
    }
    if (asked.answer === null) return muted(t('unreadable'));
    if (asked.kind === 'confirmation') return t('confirmed');
    const text = String(asked.answer);
    if (asked.kind === 'choice') {
      const choice = asked.choices.find(({ key }) => key === text);
      return choice === undefined ? text : (inLocale(choice.labels, locale) ?? text);
    }
    return (
      <span className="block whitespace-pre-line">
        <bdi>{text}</bdi>
      </span>
    );
  }

  return (
    <dl className="flex flex-col gap-3">
      {requirements.map((asked) => (
        <div key={asked.key} className="flex flex-col gap-1">
          <dt className="text-sm text-fg-muted wrap-anywhere">
            <bdi>{inLocale(asked.locales, locale)?.title ?? asked.key}</bdi>
            {asked.required ? null : <> ({t('optional')})</>}
          </dt>
          <dd className="min-w-0 wrap-anywhere">{answerOf(asked)}</dd>
        </div>
      ))}
    </dl>
  );
}
