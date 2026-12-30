'use client';

import { KpiCard, LoadError, PeriodSelector, type IconName, type KpiTile } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { listText, numberFormat } from '../shared/intl.ts';
import { formatMinor } from '../wallet/money.ts';
import { TOTAL_PERIODS, type DisputeTotalsAnswer, type TotalPeriod } from './case-types.ts';

/** The period the page opens on. */
const START: TotalPeriod = '90d';

/**
 * Won, lost, win rate and the money lost of the disputes that closed in a period, above the list. A
 * strip of its own: when it cannot be read the list still works, and one line says so.
 */
export function DisputeTotals() {
  const t = useTranslations('disputes.totals');
  const locale = useLocale();
  const [period, setPeriod] = useState<TotalPeriod>(START);
  const [state, setState] = useState<DisputeTotalsAnswer | 'loading' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    const ticket = ++latest.current;
    void callApi<DisputeTotalsAnswer>(
      'GET',
      `commission-payouts/admin/dispute-totals?period=${period}`,
    ).then((result) => {
      if (ticket !== latest.current) return;
      if (!result.ok && result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setState(result.ok ? result.body : 'failed');
    });
  }, [period, attempt]);

  const number = (value: number) => numberFormat(locale, {}).format(value);
  const card = (
    id: 'won' | 'lost' | 'win-rate' | 'amount-lost',
    icon: IconName,
    tile: KpiTile,
    figure: (totals: DisputeTotalsAnswer) => string | null,
  ) => {
    const value = typeof state === 'string' ? null : figure(state);
    const body =
      state === 'loading'
        ? { note: t('loading') }
        : value === null
          ? { note: t('none-closed') }
          : { value };
    return (
      <KpiCard
        key={id}
        icon={icon}
        tile={tile}
        label={t(`${id}.label`)}
        definition={t(`${id}.means`)}
        definitionLabel={t('what', { name: t(`${id}.label`) })}
        scope={t(`scope.${period}`)}
        {...body}
      />
    );
  };
  return (
    <section aria-label={t('title')} className="flex flex-col gap-3">
      <PeriodSelector
        label={t('period')}
        options={TOTAL_PERIODS.map((id) => ({ id, label: t(`option.${id}`) }))}
        value={period}
        onChange={(id) => {
          const next = TOTAL_PERIODS.find((known) => known === id);
          if (next === undefined || next === period) return;
          setState('loading');
          setPeriod(next);
        }}
      />
      {state === 'failed' ? (
        <LoadError
          className=""
          message={t('failed')}
          retryLabel={t('retry')}
          onRetry={() => {
            setState('loading');
            setAttempt((current) => current + 1);
          }}
        />
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          {card('won', 'check', 'aqua', (totals) => number(totals.won))}
          {card('lost', 'ban', 'slate', (totals) => number(totals.lost))}
          {card('win-rate', 'chart', 'blue', (totals) =>
            totals.winRateBps === null
              ? null
              : numberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
                  totals.winRateBps / 10_000,
                ),
          )}
          {card('amount-lost', 'wallet', 'violet', (totals) =>
            listText(
              totals.amountLost.map((money) =>
                formatMinor(money.amountMinor, money.currency, locale),
              ),
              locale,
            ),
          )}
        </div>
      )}
    </section>
  );
}
