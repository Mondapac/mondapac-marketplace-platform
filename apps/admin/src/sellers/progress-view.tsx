import { Badge, Banner, Card, DataList, PageHeader, type BadgeTone } from '@mondapac/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatInstantInZone } from '../shared/format.ts';
import { areaName, known } from './format.ts';
import { STEP_KEYS, STEP_STATES, type SellerProgress } from './progress-types.ts';
import { ReminderCard } from './reminder-card.tsx';
import { BackToSellers } from './review-view.tsx';
import { STATUS_TONE } from './sellers-cells.tsx';
import { STATUSES } from './types.ts';

const STEP_TONE: Record<string, BadgeTone> = {
  done: 'success',
  'to-do': 'attention',
  waiting: 'neutral',
  'needs-attention': 'critical',
};

/** Why nothing is under review yet, by status; a status not listed reads as the general note. */
const NOTES = ['details-incomplete', 'ready-to-submit', 'outside-service-area'] as const;

/**
 * The seller page of a seller that has submitted nothing yet ("Details incomplete", "Ready to
 * submit", "Outside service area"): the facts of its list row, the seller's own steps and what
 * is still missing, so the page is never a dead end. Business details stay with the seller until
 * they submit; nothing here is audited.
 */
export async function ProgressView({
  progress,
  zone = 'UTC',
  csrfToken = null,
}: {
  readonly progress: SellerProgress;
  /** The zone the times read in: the admin's own, else the Market's. */
  readonly zone?: string;
  /** The session's token when this admin may send a reminder. */
  readonly csrfToken?: string | null;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  const status = known(progress.status, [...STATUSES]);
  const note = known(progress.status, [...NOTES]);
  // The submit step is the action itself, not a part to fill: it is not counted.
  const parts = progress.steps.filter((step) => step.titleKey !== 'sellers.steps.submit');
  const done = parts.filter((step) => step.state === 'done').length;
  const owner = progress.owner;
  // Only what the seller can still finish alone; without an owner there is nobody to remind.
  const remindable =
    owner !== null && (status === 'details-incomplete' || status === 'ready-to-submit');
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col items-start gap-2">
        <BackToSellers label={t('sellers.review.back')} />
        <div className="flex flex-wrap items-center gap-3">
          <PageHeader title={<bdi>{progress.storeName ?? t('sellers.list.unnamed')}</bdi>} />
          <Badge tone={STATUS_TONE[status] ?? 'neutral'}>
            {t(`sellers.list.status.${status}`)}
          </Badge>
        </div>
      </div>
      <Banner
        tone={status === 'outside-service-area' ? 'attention' : 'info'}
        title={t('sellers.progress.banner.title')}
      >
        <p>{t(`sellers.progress.banner.${note === 'unknown' ? 'general' : note}`)}</p>
      </Banner>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={t('sellers.progress.steps.title')}>
          <p className="text-sm text-fg-muted">
            {t('sellers.progress.steps.count', { done, total: parts.length })}
          </p>
          <ol className="flex flex-col divide-y divide-line">
            {progress.steps.map((step) => {
              const key = known(step.titleKey.replace(/^sellers\.steps\./, ''), [...STEP_KEYS]);
              const state = known(step.state, [...STEP_STATES]);
              return (
                <li
                  key={step.titleKey}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                >
                  <span className="text-sm font-medium text-fg">
                    {t(`sellers.progress.steps.step.${key}`)}
                  </span>
                  <span className="flex items-center gap-2">
                    {step.fieldsLeft === null ? null : (
                      <span className="text-xs text-fg-muted">
                        {t('sellers.progress.steps.left', { count: step.fieldsLeft })}
                      </span>
                    )}
                    <Badge tone={STEP_TONE[state] ?? 'neutral'}>
                      {t(`sellers.progress.steps.state.${state}`)}
                    </Badge>
                  </span>
                </li>
              );
            })}
          </ol>
        </Card>
        <Card title={t('sellers.progress.seller.title')}>
          <DataList
            rows={[
              {
                label: t('sellers.progress.seller.owner'),
                value:
                  owner === null ? (
                    <span className="font-normal text-fg-muted">
                      {t('sellers.progress.seller.no-owner')}
                    </span>
                  ) : (
                    <span className="flex flex-col items-start">
                      <span>
                        <bdi>{owner.displayName ?? t('sellers.list.owner-unnamed')}</bdi>
                      </span>
                      <span className="font-normal text-fg-muted">
                        <bdi>{owner.email}</bdi>
                      </span>
                    </span>
                  ),
              },
              {
                label: t('sellers.progress.seller.origin'),
                value: t(`sellers.progress.seller.origin-value.${progress.origin}`),
              },
              { label: t('sellers.progress.seller.slug'), value: progress.slug },
              {
                label: t('sellers.review.field.service-area'),
                value: areaName(progress.serviceAreaCode, progress.serviceAreaName),
              },
              { label: t('sellers.review.field.timezone'), value: progress.timezone },
              {
                label: t('sellers.progress.seller.started'),
                value: formatInstantInZone(progress.createdAt, locale, zone),
              },
              {
                label: t('sellers.progress.seller.last-change'),
                value: formatInstantInZone(progress.lastChangedAt, locale, zone),
              },
            ]}
            missing={t('sellers.review.not-given')}
          />
        </Card>
        {remindable && progress.reminders !== undefined ? (
          <ReminderCard
            sellerId={progress.sellerId}
            reminders={progress.reminders}
            lastSent={
              progress.reminders === null
                ? ''
                : formatInstantInZone(progress.reminders.lastSentAt, locale, zone)
            }
            csrfToken={csrfToken}
          />
        ) : null}
      </div>
    </div>
  );
}
