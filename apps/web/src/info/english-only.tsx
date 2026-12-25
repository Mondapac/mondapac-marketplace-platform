import { useLocale, useTranslations } from 'next-intl';
import { Icon } from '../icons/icon.tsx';
import { languageCodeOf } from '../storefront/language-query.ts';

// The legal pages are English in every language (ADR-0068 decision 7). A buyer who reads the site in
// another language is told so, in their language, above such a page and wherever a consent links to
// one. In English nothing is added.

/** Above the English text of a legal page. */
export function EnglishOnlyPage() {
  const locale = useLocale();
  const t = useTranslations('info-page');
  if (languageCodeOf(locale) === null) return null;
  return (
    <p className="ac-note">
      <Icon name="info" />
      <span>{t('english-only')}</span>
    </p>
  );
}

/** The sentence after a consent that links to legal pages, inside the same paragraph. */
export function EnglishOnlyLinks() {
  const locale = useLocale();
  const t = useTranslations('info-page');
  return languageCodeOf(locale) === null ? null : <> {t('english-only-links')}</>;
}
