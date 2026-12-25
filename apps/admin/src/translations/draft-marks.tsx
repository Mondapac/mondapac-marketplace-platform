import { useTranslations } from 'next-intl';
import type { AiDraftMarks } from './types.ts';

/** What the reader of an AI draft has to look at: its doubts, and the note of the second reading as plain text. */
export function DraftMarks({ marks }: { readonly marks: AiDraftMarks }) {
  const t = useTranslations('translations.doubt');
  if (marks.doubts.length === 0) return null;
  return (
    <span className="flex min-w-0 flex-col gap-1 text-sm text-attention-fg">
      {marks.doubts.map((doubt) => (
        <span key={doubt}>{t(doubt)}</span>
      ))}
      {marks.note === null ? null : (
        <span className="text-fg-muted wrap-anywhere">
          {t('note')} <bdi>{marks.note}</bdi>
        </span>
      )}
    </span>
  );
}
