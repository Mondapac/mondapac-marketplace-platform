import { ChartEmpty, DashboardCard, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId } from 'react';
import { POPUPS_PATH } from '../content/popups/popup-types.ts';
import { kpiDayLabel, kpiRate } from '../dashboard/kpi-format.ts';
import { CardSkeleton, Slot, part, type CardProps } from '../dashboard/kpi-parts.tsx';
import { FIGURE, Hint, MUTED, failedCard, joined } from '../dashboard/kpi-phase2.tsx';
import type { GuestSignUpGroupKpis } from '../dashboard/kpi-types.ts';

const HEAD = `${MUTED} pb-2 text-start font-medium`;
const CELL = 'border-t border-line-row py-2 pe-3 align-top';

/** A count with its share under it, or that it is hidden for too few people. */
function Figure({
  count,
  share,
}: {
  readonly count: number | null;
  readonly share: string | null;
}) {
  const t = useTranslations('dashboard.kpis.guest-sign-ups');
  const locale = useLocale();
  if (count === null) {
    return <span className="block text-sm font-medium text-fg-secondary">{t('hidden')}</span>;
  }
  return (
    <span className="flex flex-col gap-0.5">
      <span className={FIGURE}>{formatCount(count, false, locale)}</span>
      {share === null ? null : <span className={MUTED}>{share}</span>}
    </span>
  );
}

function GroupRow({
  id,
  group,
}: {
  readonly id: 'with-form' | 'without-form';
  readonly group: GuestSignUpGroupKpis;
}) {
  const t = useTranslations('dashboard.kpis.guest-sign-ups');
  const locale = useLocale();
  const share = (bp: number | null, decimals: number) =>
    bp === null ? null : t('of-guests', { rate: kpiRate(bp, locale, decimals) });
  return (
    <tr>
      <th scope="row" className={`${CELL} text-start text-sm font-medium text-fg`}>
        {t(id)}
      </th>
      <td className={CELL}>
        <Figure count={group.guests} share={null} />
      </td>
      <td className={CELL}>
        <Figure count={group.accounts} share={share(group.accountRateBp, 1)} />
      </td>
      <td className={`${CELL} pe-0`}>
        {/* First orders are few: 0.33% and 0.25% must not both read 0.3%. */}
        <Figure count={group.ordered} share={share(group.orderRateBp, 2)} />
      </td>
    </tr>
  );
}

/**
 * The guest sign-up form's comparison test (guest sign-up PR 3.1b): the guests shown the form beside
 * those not shown it, over the last 12 full weeks that are counted. The two rows have the same look
 * on purpose: the card never says which is better, only whether there are enough guests to compare.
 */
export function GuestSignUpsCard({ source, allowed }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const captionId = useId();
  const frame = { id: 'dash-guest-sign-ups', title: t('guest-sign-ups.title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={160} />}>
      {(result) => {
        const test = part(result, allowed.guestSignUps, (v) => v.guestSignUps);
        if (test.kind === 'hidden') return null;
        if (test.kind === 'failed') return failedCard(frame);
        const { from, to, withForm, withoutForm, enoughGuests, minimumGuests = 0 } = test.kpis;
        const none = withForm === undefined || withoutForm === undefined;
        return (
          <DashboardCard
            {...frame}
            scope={joined(
              t('guest-sign-ups.scope'),
              `${kpiDayLabel(from, locale)} - ${kpiDayLabel(to, locale)}`,
            )}
            action={{ href: POPUPS_PATH, label: t('guest-sign-ups.action') }}
            titleAdornment={<Hint name={frame.title} definition={t('def.guest-sign-ups')} />}
          >
            {none ? (
              <ChartEmpty
                height={120}
                message={t('guest-sign-ups.none')}
                hint={t('guest-sign-ups.none-hint')}
              />
            ) : (
              <div className="flex flex-col gap-3">
                <div
                  className="overflow-x-auto"
                  role="region"
                  aria-labelledby={captionId}
                  tabIndex={0}
                >
                  <table className="w-full border-collapse">
                    <caption id={captionId} className="sr-only">
                      {t('guest-sign-ups.table')}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col" className={HEAD}>
                          {t('guest-sign-ups.group')}
                        </th>
                        {(['guests', 'accounts', 'ordered'] as const).map((column) => (
                          <th key={column} scope="col" className={`${HEAD} pe-3`}>
                            {t(`guest-sign-ups.${column}`)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      <GroupRow id="with-form" group={withForm} />
                      <GroupRow id="without-form" group={withoutForm} />
                    </tbody>
                  </table>
                </div>
                <p className="m-0 text-sm text-fg-secondary">
                  {enoughGuests === true
                    ? t('guest-sign-ups.enough')
                    : t('guest-sign-ups.not-clear', {
                        minimum: formatCount(minimumGuests, false, locale),
                      })}
                </p>
              </div>
            )}
          </DashboardCard>
        );
      }}
    </Slot>
  );
}
