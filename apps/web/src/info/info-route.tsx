import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { getLocale, getTranslations } from 'next-intl/server';
import { pageMetadata, seoDescription } from '../seo/metadata.ts';
import { ComingSoon, comingSoonMetadata, type ComingSoonPage } from '../shell/coming-soon.tsx';
import {
  INFO_PAGES,
  LEGAL_INFO_PAGES,
  loadInfoPage,
  type InfoPageKey,
} from '../storefront/info-page-source.ts';
import { InfoFailed, InfoPage } from './info-page.tsx';

// A footer route (/help, /terms, /sell/terms, ...) shows the information page an admin published
// for it in Content › Pages; until then it is the "coming soon" page, kept out of the index. The
// page's name is the footer's own label, in the buyer's language.

/**
 * The footer pages that fall back to "coming soon". The Review policy is an information page too,
 * but it has its own route with the approved built-in text as the fallback.
 */
export type FooterInfoKey = Exclude<InfoPageKey, 'review-policy'>;

/** The "coming soon" entry (and so the page's name) of each information page. */
export const INFO_PAGE_NAMES: Readonly<Record<FooterInfoKey, ComingSoonPage>> = {
  help: 'help',
  'help-delivery': 'help-delivery',
  'help-returns': 'help-returns',
  'help-contact': 'help-contact',
  'help-certificates': 'help-certificates',
  about: 'about',
  terms: 'terms',
  privacy: 'privacy',
  cookies: 'cookie-policy',
  'seller-guidelines': 'sell-guidelines',
  'seller-terms': 'sell-terms',
};

/** Pages that do not end with "Still need help?": the Help centre and the contact page. */
const NO_HELP_BOX: ReadonlySet<FooterInfoKey> = new Set(['help', 'help-contact']);

export async function infoMetadata(key: FooterInfoKey): Promise<Metadata> {
  const read = await loadInfoPage(key, await getLocale());
  if (read.kind !== 'page') return comingSoonMetadata(INFO_PAGE_NAMES[key]);
  const t = await getTranslations('coming-soon');
  const name = t(`pages.${INFO_PAGE_NAMES[key]}`);
  return pageMetadata({
    name,
    description: read.page.description ?? (await seoDescription('info-page', { name })),
    path: INFO_PAGES[key],
  });
}

export async function InfoRoute({
  page: key,
  top,
  bottom,
}: {
  readonly page: FooterInfoKey;
  /** Built-in parts around the admin's text (Help with order box, contact form), shown once it is published. */
  readonly top?: ReactNode;
  readonly bottom?: ReactNode;
}) {
  const read = await loadInfoPage(key, await getLocale());
  if (read.kind === 'none') return <ComingSoon page={INFO_PAGE_NAMES[key]} />;
  const t = await getTranslations('coming-soon');
  const name = t(`pages.${INFO_PAGE_NAMES[key]}`);
  if (read.kind === 'failed') return <InfoFailed name={name} path={INFO_PAGES[key]} />;
  return (
    <InfoPage
      name={name}
      content={read.page}
      legal={LEGAL_INFO_PAGES.has(key)}
      showHelp={!NO_HELP_BOX.has(key)}
      top={top}
      bottom={bottom}
    />
  );
}
