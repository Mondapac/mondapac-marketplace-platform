import { Badge, CARD_TABLE } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatMinor } from '../wallet/money.ts';
import { StateBadge } from './state-badge.tsx';
import type { PayoutPart } from './types.ts';

/**
 * The transfers of a payout above the limit, in the order they are sent, one after the other. The
 * payout on screen is named instead of linked; without `currentId` (the Approve dialog) nothing is
 * a link, so no click leaves an approval half way, and the state is left out: all parts wait alike.
 */
export function PayoutParts({
  parts,
  currentId = null,
}: {
  readonly parts: readonly PayoutPart[];
  readonly currentId?: string | null;
}) {
  const t = useTranslations('payouts.parts');
  const locale = useLocale();
  const header = 'whitespace-nowrap px-4 py-3 font-medium';
  const numeric = `${CARD_TABLE.labelled} tabular-nums lg:text-end lg:rtl:text-start`;
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('title')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className={header}>
              {t('col.part')}
            </th>
            {currentId === null ? null : (
              <th scope="col" className={header}>
                {t('col.state')}
              </th>
            )}
            <th scope="col" className={`${header} text-end rtl:text-start`}>
              {t('col.orders')}
            </th>
            <th scope="col" className={`${header} text-end rtl:text-start`}>
              {t('col.transfer')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {parts.map((part) => {
            const name = t('part', { no: part.partNo, count: parts.length });
            const isCurrent = part.payoutId === currentId;
            return (
              <tr key={part.payoutId} className={CARD_TABLE.row}>
                <td className={CARD_TABLE.cell}>
                  <span className="flex flex-wrap items-center gap-2">
                    {currentId === null || isCurrent ? (
                      <span className="font-medium" aria-current={isCurrent ? 'true' : undefined}>
                        {name}
                      </span>
                    ) : (
                      <a
                        className="font-medium text-link underline"
                        href={`/payouts/${encodeURIComponent(part.payoutId)}`}
                      >
                        {name}
                      </a>
                    )}
                    {isCurrent ? (
                      <span className="text-sm text-fg-muted">{t('current')}</span>
                    ) : null}
                    {part.aboveLimit ? <Badge tone="attention">{t('above-limit')}</Badge> : null}
                  </span>
                </td>
                {currentId === null ? null : (
                  <td className={CARD_TABLE.labelled} data-label={t('col.state')}>
                    <StateBadge state={part.state} />
                  </td>
                )}
                <td className={numeric} data-label={t('col.orders')}>
                  <span>{part.orderCount}</span>
                </td>
                <td className={`${numeric} font-medium`} data-label={t('col.transfer')}>
                  <span>
                    {formatMinor(part.transfer.amountMinor, part.transfer.currency, locale)}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
