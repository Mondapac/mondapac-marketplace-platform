'use client';

import { Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { numberFormat } from '../shared/intl.ts';
import type { LawRulePreview } from './law-rules-types.ts';
import { closedWhenOf, SELLER_READINESS_PATH, type Counted } from './settings-types.ts';

/** Whether the change waits for that count, so that nobody confirms it before. */
export const waitsForCount = (
  { rule, after, subject }: LawRulePreview,
  counted: string | null,
): boolean => rule === 'buying-gate' && after.gate === 'on' && counted !== subject;

/**
 * How many approved sellers a change of the rule `buying-gate` closes. `sellers` counts them, as the gate
 * itself would today, so the admin sees it before the change is confirmed or approved. `onCounted` gets
 * the change's subject then, also when the count cannot be read: that does not hold the change.
 */
export function BuyingGateImpact({
  preview: { after, subject },
  onCounted,
}: {
  readonly preview: LawRulePreview;
  readonly onCounted: (subject: string) => void;
}) {
  const t = useTranslations('law-rules.gate-impact');
  const buying = useTranslations('tax-settings.readiness.buying');
  const locale = useLocale();
  const closes = after.gate === 'on';
  const difference = after.difference === 'close' ? 'close' : 'warn';
  const [count, setCount] = useState<Counted | 'loading'>('loading');

  useEffect(() => {
    if (!closes) return;
    let gone = false;
    void callApi<unknown>('GET', SELLER_READINESS_PATH).then((answer) => {
      if (gone) return;
      onCounted(subject);
      if (answer.ok) setCount(closedWhenOf(answer.body, difference));
      else if (answer.failure.status === 401) window.location.assign('/session-ended');
      else setCount(answer.failure.status === 403 ? 'no-access' : null);
    });
    return () => {
      gone = true;
    };
  }, [closes, difference, subject, onCounted]);

  const figure = (value: number) => numberFormat(locale).format(value);
  const text = !closes
    ? t('none')
    : count === 'loading'
      ? t('loading')
      : count === null
        ? t('unknown')
        : count === 'no-access'
          ? t('no-access', { permission: buying('permission') })
          : t('count', {
              open: count.open,
              total: count.total,
              number: figure(count.open),
              all: figure(count.total),
            });
  const warns =
    closes && count !== 'loading' && (count === null || count === 'no-access' || count.open > 0);
  return (
    <div role="status" className="mt-2" data-testid="buying-gate-impact">
      {warns ? <Banner tone="attention">{text}</Banner> : <p className="m-0 font-medium">{text}</p>}
    </div>
  );
}
