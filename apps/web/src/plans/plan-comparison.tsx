'use client';

import { useEffect, useId, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Icon } from '../icons/icon.tsx';
import type { PlanSection } from '../storefront/types.ts';
import { comparisonRows } from './plan-facts.ts';

type Comparison = Extract<PlanSection, { kind: 'plan-comparison' }>;

/**
 * Every benefit of a program's plans in one table. On a phone the reader picks two plans and sees
 * them side by side, each row's name above its two values. Without JavaScript the whole table is
 * there and scrolls sideways inside its own box.
 */
export function PlanComparison({ section }: { readonly section: Comparison }) {
  const t = useTranslations('plans');
  const locale = useLocale();
  const id = useId();
  const { plans } = section;
  const [ready, setReady] = useState(false);
  const [picked, setPicked] = useState<readonly [number, number]>([0, 1]);
  useEffect(() => setReady(true), []);
  const rows = comparisonRows(plans, t, locale, {
    ...(section.rows === undefined ? {} : { keys: section.rows }),
    onlyDifferences: section.onlyDifferences,
  });
  if (rows.length === 0) return null;
  const title = section.title ?? t('compare');
  const pick = (side: 0 | 1, plan: number) =>
    setPicked(([first, second]) => {
      // The plan already on the other side: the two change places.
      if (side === 0) return [plan, plan === second ? first : second];
      return [plan === first ? second : first, plan];
    });
  const off = (index: number) => (picked.includes(index) ? undefined : '');
  // A phone shows the two plans in the order they were picked, not the table's.
  const order = (index: number) => (index === picked[1] ? { order: 2 } : { order: 1 });
  return (
    <section className={ready ? 'plans plan-compare is-ready' : 'plans plan-compare'}>
      <div className="sech">
        <h2 id={`${id}-title`} dir="auto">
          {title}
        </h2>
      </div>
      {ready ? (
        <div className="plan-pick">
          {([0, 1] as const).map((side) => (
            <label key={side}>
              <span>{t(side === 0 ? 'pick-first' : 'pick-second')}</span>
              <select
                value={picked[side]}
                onChange={(event) => pick(side, Number(event.target.value))}
              >
                {plans.map((plan, index) => (
                  <option key={plan.id} value={index}>
                    {plan.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      ) : null}
      <div className="plan-scroll" role="region" aria-labelledby={`${id}-title`} tabIndex={0}>
        {/* The roles stay when a phone lays the rows out as blocks (CSS display drops them). */}
        <table role="table" aria-labelledby={`${id}-title`}>
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">
                <span className="sr-only">{t('benefit')}</span>
              </th>
              {plans.map((plan, index) => (
                <th
                  key={plan.id}
                  role="columnheader"
                  scope="col"
                  dir="auto"
                  data-off={off(index)}
                  style={order(index)}
                >
                  {plan.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rows.map((row) => (
              <tr key={row.id} role="row">
                <th role="rowheader" scope="row">
                  {row.label}
                </th>
                {row.values.map((value, index) => (
                  <td key={plans[index]!.id} role="cell" data-off={off(index)} style={order(index)}>
                    {value === true ? (
                      <span className="plan-yes">
                        <Icon name="check" />
                        <span className="sr-only">{t('included')}</span>
                      </span>
                    ) : value === null ? (
                      <span className="plan-no">
                        <span aria-hidden="true">–</span>
                        <span className="sr-only">{t('not-included')}</span>
                      </span>
                    ) : (
                      value
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
