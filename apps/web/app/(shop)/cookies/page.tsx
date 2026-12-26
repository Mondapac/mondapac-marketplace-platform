import { getLocale, getTranslations } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { analyticsIdOf } from '../../../src/analytics/ga4-config.ts';
import { loadLinkCounting } from '../../../src/campaign-link/link-counting.ts';
import { CONSENT_COOKIE, consentOf } from '../../../src/consent/consent.ts';
import { CookieSettings } from '../../../src/consent/cookie-settings.tsx';
import { loadOneTapAvailable } from '../../../src/one-tap/one-tap-source.ts';
import { pageMetadata, seoDescription } from '../../../src/seo/metadata.ts';
import { loadSiteSeo } from '../../../src/seo/seo-settings.ts';
import { INFO_PAGES, loadInfoPage } from '../../../src/storefront/info-page-source.ts';

export async function generateMetadata() {
  const [t, description] = await Promise.all([
    getTranslations('cookies'),
    seoDescription('cookies'),
  ]);
  return pageMetadata({ name: t('title'), description, path: '/cookies' });
}

const NECESSARY = [
  'session',
  'cart',
  'palette',
  'text-size',
  'language',
  'delivery',
  'consent',
] as const;

export default async function CookiesPage() {
  const t = await getTranslations('cookies');
  const [jar, incoming, site, counting, oneTap, policy] = await Promise.all([
    cookies(),
    headers(),
    loadSiteSeo(),
    loadLinkCounting(),
    loadOneTapAvailable(),
    loadInfoPage('cookies', await getLocale()),
  ]);
  return (
    <div className="state cookies">
      <h1>{t('title')}</h1>
      <p>{t('intro')}</p>
      {/* Only once an admin has published it: until then the policy's route says "coming soon". */}
      {policy.kind !== 'page' ? null : (
        <p>
          {t.rich('policy', {
            policy: (chunks: ReactNode) => <Link href={INFO_PAGES.cookies}>{chunks}</Link>,
          })}
        </p>
      )}
      <section className="cookie-group" aria-labelledby="cookies-necessary">
        <div className="cookie-head">
          <h2 id="cookies-necessary">{t('necessary')}</h2>
          <span className="cookie-on">{t('always-on')}</span>
        </div>
        <p>{t('necessary-body')}</p>
        <ul className="cookie-list">
          {NECESSARY.map((key) => (
            <li key={key}>
              <b>{t(`list.${key}`)}</b>
              <span>{t(`list.${key}-body`)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="cookie-group" aria-labelledby="cookies-optional">
        <h2 id="cookies-optional">{t('optional')}</h2>
        <CookieSettings
          initial={consentOf(jar.get(CONSENT_COOKIE)?.value)}
          analyticsAvailable={analyticsIdOf(site, incoming.get('host')) !== null}
          campaignsAvailable={counting}
          googleAvailable={oneTap}
        />
      </section>
    </div>
  );
}
