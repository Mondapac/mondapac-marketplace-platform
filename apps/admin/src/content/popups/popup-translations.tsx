'use client';

import { useTranslations } from 'next-intl';
import { OwnTextTranslationsLine, type OwnTexts } from '../../translations/own-texts.tsx';

// The words of a popup in the other languages of the Market (popup upgrade PR 4.3), in the shared
// window of own-texts.tsx. Storefront syncs them: a popup never approved is translated from its
// saved draft, an approved one from its live version (new words wait for their approval).

/** The translation store's key; without it the line only says so. */
export const POPUP_TRANSLATE_PERMISSION = 'languages.translation.edit';

/** The texts a popup can have (apps/api `POPUP_TEXT_PARTS`), in the order the window shows them. */
const TEXT_KINDS = ['eyebrow', 'headline', 'body', 'button', 'dismiss', 'alt'] as const;

const textsOfPopup = (popupId: string): OwnTexts => ({
  prefix: `page.p-${popupId}.`,
  area: 'page',
  kinds: TEXT_KINDS,
  messages: 'content.popups.translations',
});

/** The «Translations» line of the Content section, and its window; `popupId` null: not saved yet. */
export function PopupTranslationsLine({
  popupId,
  canTranslate,
  everApproved,
  otherWords,
  csrfToken,
}: {
  readonly popupId: string | null;
  readonly canTranslate: boolean;
  /** The popup was approved once: its live words are the ones translated. */
  readonly everApproved: boolean;
  /** The form or the draft may hold other words than the ones translated. */
  readonly otherWords: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('content.popups.translations');
  if (popupId === null) {
    return (
      <p className="m-0 text-sm text-fg-muted">
        {canTranslate ? `${t('label')} ${t('new')}` : t('no-access')}
      </p>
    );
  }
  return (
    <OwnTextTranslationsLine
      texts={textsOfPopup(popupId)}
      canTranslate={canTranslate}
      emptyNote={everApproved ? t('after-approval') : t('after-save')}
      unsavedNote={otherWords ? t(everApproved ? 'unsaved-approved' : 'unsaved') : null}
      csrfToken={csrfToken}
    />
  );
}
