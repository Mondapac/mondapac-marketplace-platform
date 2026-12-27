'use client';

import { Button, EmptyState, LoadError, SkeletonRows } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatInstantInZone } from '../shared/format.ts';
import { numberFormat } from '../shared/intl.ts';
import { formatMinor } from '../wallet/money.ts';
import { promotionPath } from './types.ts';
import { usePages } from './use-pages.ts';

type Value =
  string | number | boolean | null | { readonly amount: string; readonly currency: string };

export interface ActivityItem {
  readonly id: string;
  readonly at: string;
  readonly kind:
    | 'created'
    | 'edited'
    | 'paused'
    | 'stopped-for-budget'
    | 'resumed'
    | 'budget-changed'
    | 'approval-requested'
    | 'approved'
    | 'declined';
  readonly byDisplayName: string | null;
  readonly byKind: 'member' | 'platform' | 'system';
  readonly changes: readonly {
    readonly field: string;
    readonly before: Value;
    readonly after: Value;
  }[];
}

/** The terms the API names; another one shows under its own name. */
const FIELDS: ReadonlySet<string> = new Set([
  'type',
  'status',
  'funding',
  'platformSplitBps',
  'ownerSellerId',
  'combinable',
  'goodsTarget',
  'hasCode',
  'startsAt',
  'endsAt',
  'testMode',
  'specialCampaign',
  'rewardKind',
  'rewardBps',
  'rewardAmount',
  'budget',
]);
/** Fields whose values are codes with words of their own under `promotions.<group>`. */
const WORDS: Readonly<Record<string, string>> = {
  type: 'type',
  status: 'status',
  funding: 'funding',
  rewardKind: 'reward-kind',
  goodsTarget: 'form.goods.option',
};

/**
 * Who changed a promotion and when, newest first, from the audit log: an edit and a budget change
 * with each term before and after. What it was created with is the Overview's to say.
 */
export function PromotionActivity({
  id,
  zone,
  version,
}: {
  readonly id: string;
  readonly zone: string;
  /** Changes after a command: the list is read again. */
  readonly version: number;
}) {
  const t = useTranslations('promotions');
  const ta = useTranslations('promotions.activity');
  const locale = useLocale();
  const pages = usePages<ActivityItem>(
    `${promotionPath(id)}/activity?limit=20`,
    'after',
    'next',
    version,
  );

  const words = (field: string, value: Value): string => {
    if (value === null) return field === 'goodsTarget' ? t('rule.goods.ALL') : ta('none');
    if (typeof value === 'boolean') return ta(value ? 'yes' : 'no');
    if (typeof value === 'object') return formatMinor(value.amount, value.currency, locale);
    if (typeof value === 'number') {
      return field.endsWith('Bps')
        ? numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
            value / 10_000,
          )
        : numberFormat(locale, {}).format(value);
    }
    if (field === 'startsAt' || field === 'endsAt') return formatInstantInZone(value, locale, zone);
    const group = WORDS[field];
    // The audit log writes `CART_CODE` as `cart-code`.
    const code = value.toUpperCase().replaceAll('-', '_');
    if (group !== undefined && t.has(`${group}.${code}`)) return t(`${group}.${code}`);
    return value;
  };
  const who = (item: ActivityItem): string =>
    item.byKind === 'system' ? ta('system') : (item.byDisplayName ?? ta(`unnamed-${item.byKind}`));

  if (pages.state === 'loading') return <SkeletonRows label={ta('loading')} rows={4} />;
  if (pages.state === 'failed') {
    return (
      <LoadError message={ta('failed')} retryLabel={t('retry')} onRetry={() => pages.retry()} />
    );
  }
  if (pages.items.length === 0) return <EmptyState icon="clock" title={ta('empty')} />;
  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-col gap-4 text-sm">
        {pages.items.map((item) => (
          <li key={item.id} className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-3">
            <span className="mt-1.5 size-2.5 rounded-full bg-accent" aria-hidden="true" />
            <div className="flex min-w-0 flex-col gap-1">
              <p className="font-medium">{ta(`kind.${item.kind}`)}</p>
              <p className="wrap-anywhere text-fg-muted">
                {ta('by', { who: who(item), when: formatInstantInZone(item.at, locale, zone) })}
              </p>
              {item.kind !== 'edited' && item.kind !== 'budget-changed' ? null : (
                <ul className="flex list-none flex-col gap-1 p-0">
                  {item.changes.map((change) => (
                    <li key={change.field} className="wrap-anywhere">
                      {ta('change', {
                        field: FIELDS.has(change.field)
                          ? ta(`field.${change.field}`)
                          : change.field,
                        before: words(change.field, change.before),
                        after: words(change.field, change.after),
                      })}
                    </li>
                  ))}
                  {item.changes.length === 0 ? <li>{ta('no-terms')}</li> : null}
                </ul>
              )}
            </div>
          </li>
        ))}
      </ol>
      {pages.more ? (
        <div>
          <Button variant="secondary" loading={pages.loadingMore} onClick={() => pages.loadMore()}>
            {ta('older')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
