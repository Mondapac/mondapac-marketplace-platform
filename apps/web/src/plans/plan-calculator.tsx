'use client';

import { useId, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../format/money.ts';
import type { PlanSection } from '../storefront/types.ts';
import { minorUnits, planCosts } from './plan-costs.ts';
import { percentOf } from './plan-facts.ts';

type Calculator = Extract<PlanSection, { kind: 'plan-calculator' }>;

/**
 * "Which plan costs me least?": monthly sales in, the fee and commission of each plan out, with the
 * published numbers. Drawn only while the commission of every plan is in force (plan-source.ts).
 */
export function PlanCalculator({ section }: { readonly section: Calculator }) {
  const t = useTranslations('plans');
  const locale = useLocale();
  const id = useId();
  const { currency, max } = section;
  const [sales, setSales] = useState(section.start);
  const [typed, setTyped] = useState(String(section.start));
  const costs = planCosts(section.plans, sales * minorUnits(currency));
  const lowest = costs
    .filter((plan) => plan.lowest)
    .map((plan) => plan.name)
    .join(', ');
  const money = (amount: number) => formatMoney({ amount, currency }, locale);
  const type = (text: string) => {
    setTyped(text);
    if (/^[0-9]+$/u.test(text)) setSales(Math.min(Number(text), max));
  };
  return (
    <section className="plans plan-calc" aria-labelledby={`${id}-title`}>
      <div className="sech">
        <h2 id={`${id}-title`} dir="auto">
          {section.title ?? t('calculator')}
        </h2>
      </div>
      <label htmlFor={`${id}-sales`}>{t('sales', { currency })}</label>
      <div className="plan-sales">
        <input
          id={`${id}-sales`}
          type="number"
          inputMode="numeric"
          dir="ltr"
          min={0}
          max={max}
          value={typed}
          onChange={(event) => type(event.target.value)}
          onBlur={() => setTyped(String(sales))}
        />
        <input
          type="range"
          aria-label={t('sales', { currency })}
          min={0}
          max={max}
          step={Math.max(1, Math.round(max / 100))}
          value={sales}
          onChange={(event) => type(event.target.value)}
        />
      </div>
      {/* Only a change of the cheapest plan is announced, not every amount at every slider step. */}
      <p className="sr-only" role="status">
        {t('lowest-named', { plans: lowest })}
      </p>
      <ul className="plan-costs">
        {costs.map((plan) => (
          <li key={plan.id} className={plan.lowest ? 'is-lowest' : undefined}>
            <b dir="auto">{plan.name}</b>
            {plan.lowest ? <span className="plan-flag">{t('lowest')}</span> : null}
            <strong>{t('cost', { amount: money(plan.cost) })}</strong>
            <small>
              {t('cost-parts', { fee: money(plan.fee), rate: percentOf(plan.rateBps, locale) })}
            </small>
          </li>
        ))}
      </ul>
      <p className="plan-note">{t('calculator-note')}</p>
    </section>
  );
}
