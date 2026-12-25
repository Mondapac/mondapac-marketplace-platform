import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Icon } from '../icons/icon.tsx';
import type { IconName } from '../icons/icon-paths.tsx';
import type { SellerSignUpSetup } from '../storefront/types.ts';
import { SellFaq } from './sell-faq.tsx';
import { SellerAreaCheck } from './seller-area-check.tsx';
import { SellerSignUpClosed } from './seller-sign-up-closed.tsx';
import { SellerSignUpCard } from './seller-sign-up-card.tsx';

const BENEFITS: readonly { readonly key: string; readonly icon: IconName }[] = [
  { key: 'certificate', icon: 'seal' },
  { key: 'store', icon: 'store' },
];
const QUESTIONS = ['start', 'account', 'review', 'certificate'] as const;
const STEPS = ['account', 'confirm', 'details', 'review'] as const;

/**
 * The public seller sign-up page (handoffs/seller-signup.md). From a 900px page area (1140px with
 * the rail): the heading, benefits and questions on the left, the form card on the right.
 * Narrower: heading, form card, benefits, questions. Under the heading a postcode check says
 * whether the Market takes new sellers there (journey PR 1.3). "How it works" runs full width below. Area
 * and business identifier come from the Market. While the Market takes no new sellers, a message
 * stands in the form's place, and what only helps someone signing up now (the plans line, the
 * postcode check, the steps) is left out. No commission or fee is stated here (not decided).
 */
export async function SellPage({
  setup,
  sellerTermsLive = false,
  plansLive = false,
}: {
  readonly setup: SellerSignUpSetup;
  /** The Seller terms page is published (footer pages phase 3). */
  readonly sellerTermsLive?: boolean;
  /** The seller plans page is open (`/sell/plans`, membership build PR 1.5). */
  readonly plansLive?: boolean;
}) {
  const t = await getTranslations('sell');
  const scheme = setup.businessIdentifier;
  const known = scheme !== null && t.has(`identifier.${scheme}`);
  const identifier = known ? t(`identifier.${scheme}`) : t('identifier.other');
  return (
    <div className="sg">
      <section className="sg-hero" aria-labelledby="sg-title">
        <div className="sg-copy">
          <h1 id="sg-title">{t('heading')}</h1>
          <p>
            {!setup.open
              ? t('closed.lead')
              : setup.serviceArea === null
                ? t('lead-unnamed')
                : t('lead', { area: setup.serviceArea })}
          </p>
          {setup.open && plansLive ? (
            <p>
              <Link href="/sell/plans">{t('plans')}</Link>
            </p>
          ) : null}
          {setup.open ? <SellerAreaCheck postcodeInput={setup.postcodeInput} /> : null}
        </div>
        {setup.open ? (
          <SellerSignUpCard
            passwordMin={setup.passwordMinLength}
            passwordMax={setup.passwordMaxLength}
            signInUrl={setup.sellerSignInUrl}
            sellerTermsLive={sellerTermsLive}
          />
        ) : (
          <div className="sg-card">
            <SellerSignUpClosed signInUrl={setup.sellerSignInUrl} />
          </div>
        )}
        <ul className="sg-pts">
          {BENEFITS.map(({ key, icon }) => (
            <li key={key}>
              <span className="ic" aria-hidden="true">
                <Icon name={icon} />
              </span>
              <div>
                <b>{t(`benefits.${key}-title`)}</b>
                <span className="d">{t(`benefits.${key}-body`)}</span>
              </div>
            </li>
          ))}
        </ul>
        <section className="sg-faqs" aria-labelledby="sg-questions">
          <h2 id="sg-questions">{t('questions')}</h2>
          <SellFaq
            items={QUESTIONS.map((key) => ({
              question: t(`faq.${key}-q`),
              answer: t(`faq.${key}-a`, { identifier }),
            }))}
          />
        </section>
      </section>
      {setup.open ? (
        <section className="sg-sec" aria-labelledby="sg-how">
          <h2 id="sg-how">{t('how')}</h2>
          <ol className="sg-steps">
            {STEPS.map((key) => (
              <li key={key}>
                <b>{t(`steps.${key}-title`)}</b>
                <span>{t(`steps.${key}-body`, { identifier })}</span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}
