import { ChartEmpty, DashboardCard, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { Fragment } from 'react';
import { kpiRate } from '../dashboard/kpi-format.ts';
import { CardSkeleton, Slot, part, useRange, type CardProps } from '../dashboard/kpi-parts.tsx';
import { Hint, MUTED, failedCard, joined } from '../dashboard/kpi-phase2.tsx';
import type { SellerSignUpStageKpi, SellerSignUpsKpis } from '../dashboard/kpi-types.ts';

const HEIGHT = 420;
/** The API holds a share or a time back below this many sign-ups. */
const MINIMUM = 5;

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A median as one rounded unit: minutes up to an hour and a half, hours up to two days, then days. */
export function useDuration() {
  const t = useTranslations('analytics.sellers.sign-ups.duration');
  return (seconds: number): string => {
    if (seconds < MINUTE) return t('under-minute');
    if (seconds < 1.5 * HOUR) return t('minutes', { count: Math.round(seconds / MINUTE) });
    if (seconds < 2 * DAY) return t('hours', { count: Math.round(seconds / HOUR) });
    return t('days', { count: Math.round(seconds / DAY) });
  };
}

function StageRow({
  stage,
  started,
}: {
  readonly stage: SellerSignUpStageKpi;
  readonly started: number;
}) {
  const t = useTranslations('analytics.sellers.sign-ups');
  const locale = useLocale();
  const duration = useDuration();
  const first = stage.stage === 'started';
  const width = stage.count <= 0 ? 0 : Math.max(1, Math.min(100, (stage.count / started) * 100));
  const facts = first
    ? []
    : [
        stage.ofStartedBp === null
          ? null
          : t('of-started', { rate: kpiRate(stage.ofStartedBp, locale) }),
        stage.ofPreviousBp === null
          ? null
          : t('of-previous', { rate: kpiRate(stage.ofPreviousBp, locale) }),
        stage.medianSeconds === null
          ? null
          : t('median', { duration: duration(stage.medianSeconds) }),
      ].filter((fact) => fact !== null);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 xl:grid-cols-[12rem_minmax(0,1fr)_3.5rem_25rem]">
      <span className="min-w-0 break-words text-sm text-fg">{t(`stage.${stage.stage}`)}</span>
      <span className="text-end text-sm font-semibold tabular-nums text-fg xl:order-3">
        {formatCount(stage.count, false, locale)}
      </span>
      <span
        aria-hidden="true"
        className="col-span-2 block h-3 w-full overflow-hidden rounded-sm bg-chart-track xl:order-2 xl:col-span-1"
      >
        {width === 0 ? null : (
          <span
            className={`block h-full rounded-sm ${first ? 'bg-chart-series' : 'bg-chart-split'}`}
            style={{ width: `${width}%` }}
          />
        )}
      </span>
      {facts.length === 0 ? null : (
        <span className={`${MUTED} col-span-2 tabular-nums xl:order-4 xl:col-span-1`}>
          {facts.map((fact, i) => (
            <Fragment key={fact}>
              {i === 0 ? null : ' · '}
              <span className="whitespace-nowrap">{fact}</span>
            </Fragment>
          ))}
        </span>
      )}
    </li>
  );
}

function SignUpsBody({ k }: { readonly k: SellerSignUpsKpis }) {
  const t = useTranslations('analytics.sellers.sign-ups');
  const duration = useDuration();
  const started = k.stages[0]?.count ?? 0;
  if (started === 0) {
    return <ChartEmpty height={160} message={t('none')} hint={t('none-hint')} />;
  }
  return (
    <div className="flex flex-col gap-4">
      <ol aria-label={t('list')} className="m-0 flex list-none flex-col gap-3 p-0">
        {k.stages.map((stage) => (
          <StageRow key={stage.stage} stage={stage} started={started} />
        ))}
      </ol>
      {started < MINIMUM ? (
        <p className="m-0 text-sm text-fg-secondary">{t('few', { minimum: MINIMUM })}</p>
      ) : k.startToSubmittedSeconds === null ? null : (
        <p className="m-0 text-sm text-fg-secondary">
          {t('start-to-sent', { duration: duration(k.startToSubmittedSeconds) })}
        </p>
      )}
    </div>
  );
}

/** How far the sellers got who signed up in the period, from the first code to the first sale. */
export function SellerSignUpsCard({ source, allowed }: Omit<CardProps, 'period'>) {
  const t = useTranslations('analytics.sellers.sign-ups');
  const range = useRange();
  const frame = { id: 'analytics-seller-sign-ups', title: t('title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={HEIGHT} />}>
      {(result) => {
        const signUps = part(result, allowed.sellerSignUps, (value) => value.sellerSignUps);
        if (signUps.kind === 'hidden') return null;
        if (signUps.kind === 'failed') return failedCard(frame);
        return (
          <DashboardCard
            {...frame}
            scope={joined(t('scope'), range(signUps.value), t('scope-now'))}
            titleAdornment={<Hint name={frame.title} definition={t('definition')} />}
          >
            <SignUpsBody k={signUps.kpis} />
          </DashboardCard>
        );
      }}
    </Slot>
  );
}
