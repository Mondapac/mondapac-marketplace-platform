import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Icon } from '../icons/icon.tsx';
import type { PlanSection, PlanView } from '../storefront/types.ts';
import { benefitLines, conditionBlocks, offerWords } from './plan-facts.ts';

type Cards = Extract<PlanSection, { kind: 'plan-cards' }>;

/** Where each audience starts, and where someone who has a plan sees it. */
const LINKS = {
  buyer: { start: '/account/sign-in', mine: null },
  seller: { start: '/sell', mine: '/sell/sign-in' },
} as const;

/**
 * The plans of a program side by side (membership plan section 13): name, how it is paid for and
 * what it gives. One button for the whole list, not one per card: a plan is not bought here, so no
 * card may look as if its button buys it. Drawn on the server, readable with no JavaScript.
 */
export function PlanCards({ section }: { readonly section: Cards }) {
  const t = useTranslations('plans');
  const { start, mine } = LINKS[section.audience];
  return (
    <section
      className="plans"
      {...(section.title === undefined ? { 'aria-label': t('cards') } : {})}
    >
      {section.title === undefined ? null : (
        <div className="sech">
          <h2 dir="auto">{section.title}</h2>
        </div>
      )}
      <ul className="plan-cards">
        {section.plans.map((plan) => (
          <PlanCard
            key={plan.id}
            plan={plan}
            featured={plan.id === section.featured}
            limit={section.benefitLimit}
          />
        ))}
      </ul>
      <p className="plan-actions">
        <Link className="btn" href={start} dir="auto">
          {section.cta ?? t(`start.${section.audience}`)}
        </Link>
        {mine === null ? null : (
          // The seller panel is another host, and this route only sends there.
          <a className="btn ghost" href={mine}>
            {t('my-plan')}
          </a>
        )}
      </p>
    </section>
  );
}

function PlanCard({
  plan,
  featured,
  limit,
}: {
  readonly plan: PlanView;
  readonly featured: boolean;
  readonly limit: number | undefined;
}) {
  const t = useTranslations('plans');
  const locale = useLocale();
  const lines = benefitLines(plan.benefits, t, locale);
  const shown = limit === undefined ? lines : lines.slice(0, limit);
  return (
    <li className={`plan-card plan-${plan.tone}${featured ? ' plan-featured' : ''}`}>
      <div className="plan-top">
        <h3 dir="auto">{plan.name}</h3>
        {featured ? <span className="plan-flag">{t('featured')}</span> : null}
      </div>
      {plan.description === undefined ? null : <p dir="auto">{plan.description}</p>}
      {plan.offers.map((offer, index) => {
        const words = offerWords(offer, t, locale);
        return (
          <p key={index} className="plan-price">
            {words.price === undefined ? null : <b>{words.price}</b>} <span>{words.per}</span>
            {words.price === undefined ? null : <small>{t('including-gst')}</small>}
            {words.trial === undefined ? null : <small>{words.trial}</small>}
          </p>
        );
      })}
      {plan.isDefault ? (
        <p className="plan-start">{t('starts')}</p>
      ) : plan.offers.length === 0 && plan.entry === undefined ? (
        <p className="plan-start">{t('no-price')}</p>
      ) : null}
      {conditionBlocks(plan, t, locale).map(({ lead, lines: conditions }) => (
        <div key={lead} className="plan-when">
          <p>{lead}</p>
          <ul>
            {conditions.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ))}
      {shown.length === 0 ? null : (
        <ul className="plan-benefits">
          {shown.map((line) => (
            <li key={line}>
              <Icon name="check" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
