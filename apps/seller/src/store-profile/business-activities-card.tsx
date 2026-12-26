'use client';

import { Badge, Banner, Button, Card } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { ActivityRequestDialog } from './activity-request-dialog.tsx';
import {
  ACTIVITY_REQUESTS_PATH,
  changeOf,
  lastDecided,
  namedActivity,
  requestProblemOf,
  type ActivityRequest,
  type ActivityRequests,
  type BusinessActivitiesCardData,
  type NamedActivity,
  type RequestProblem,
} from './business-activities.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';

/**
 * The Store profile's Business activities card (business activities v2 phase 3): the main
 * activity and the others, each with the departments it opens, and "Request a change…". A change
 * is a request an admin approves or turns down; while one is open the card shows it with
 * "Withdraw request", and the latest decision stays on the card until the next request.
 */
export function BusinessActivitiesCard({
  data,
  locale,
  csrfToken,
  openOnLoad = false,
}: {
  readonly data: BusinessActivitiesCardData;
  readonly locale: string;
  readonly csrfToken: string;
  /** Opens the request dialog at once (the page was reached from a "no activity" message). */
  readonly openOnLoad?: boolean;
}) {
  const t = useTranslations();
  const format = usePanelFormat();
  const [requests, setRequests] = useState<ActivityRequests>(data.requests);
  const [dialogOpen, setDialogOpen] = useState(openOnLoad && data.requests.open === null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [problem, setProblem] = useState<RequestProblem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const busy = useRef(false);
  const unknown = t('store-profile.activities.unknown');
  const named = (id: string) => namedActivity(id, data.catalogue, locale, unknown);
  const day = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium' });
  const list = (ids: readonly string[]) =>
    format.list(
      ids.map((id) => named(id).name),
      { type: 'conjunction' },
    );

  const { assigned, open } = requests;
  const decided = lastDecided(requests);

  function sent(request: ActivityRequest) {
    setDialogOpen(false);
    setProblem(null);
    setNotice('store-profile.activities.sent');
    setRequests((current) => ({
      ...current,
      open: request,
      latest: [request, ...current.latest.filter((entry) => entry.id !== request.id)],
    }));
  }

  async function withdraw() {
    if (busy.current || open === null) return;
    busy.current = true;
    setWithdrawing(true);
    setProblem(null);
    setNotice(null);
    const result = await callApi<ActivityRequest>(
      'POST',
      `${ACTIVITY_REQUESTS_PATH}/${encodeURIComponent(open.id)}/withdraw`,
      { version: open.version },
      csrfToken,
    );
    busy.current = false;
    setWithdrawing(false);
    if (result.ok) {
      setNotice('store-profile.activities.withdrawn');
      setRequests((current) => ({
        ...current,
        open: null,
        latest: current.latest.map((entry) => (entry.id === result.body.id ? result.body : entry)),
      }));
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const found = requestProblemOf(result.failure);
    setProblem(found);
    // Decided or changed meanwhile: show the request as it is now.
    if (found.form === 'store-profile.activities.request.error.stale') {
      const fresh = await callApi<ActivityRequests>('GET', ACTIVITY_REQUESTS_PATH);
      if (fresh.ok) setRequests(fresh.body);
    }
  }

  const extras = assigned.extraActivityIds.map(named);

  return (
    <div id="business-activities">
      <Card title={t('store-profile.activities.title')}>
        <p className="text-sm text-fg-muted">{t('store-profile.activities.help')}</p>
        {problem?.form ? (
          <div aria-live="polite">
            <Banner tone="critical">
              {t(problem.form, { seconds: problem.retryAfterSeconds ?? 0 })}
            </Banner>
          </div>
        ) : null}
        {notice === null ? null : (
          <div aria-live="polite">
            <Banner tone="success">{t(notice)}</Banner>
          </div>
        )}
        {assigned.mainActivityId === null ? (
          <p className="text-sm text-fg">{t('store-profile.activities.none')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line rounded-md border border-line">
            <ActivityRow activity={named(assigned.mainActivityId)} main />
            {extras.map((activity) => (
              <ActivityRow key={activity.id} activity={activity} main={false} />
            ))}
          </ul>
        )}
        {open === null ? null : (
          <Banner
            tone="info"
            title={t('store-profile.activities.open.title', { date: day(open.requestedAt) })}
          >
            <ChangeLines request={open} list={list} named={named} />
            {open.note === '' ? null : (
              <p className="mt-1" dir="auto">
                {t('store-profile.activities.open.note', { note: open.note })}
              </p>
            )}
            <p className="mt-1">{t('store-profile.activities.open.next')}</p>
          </Banner>
        )}
        {decided === null ? null : decided.status === 'approved' ? (
          <Banner tone="success">
            {t('store-profile.activities.approved', {
              date: day(decided.decidedAt ?? decided.requestedAt),
            })}
          </Banner>
        ) : (
          <Banner
            tone="attention"
            title={t('store-profile.activities.turned-down', {
              date: day(decided.decidedAt ?? decided.requestedAt),
            })}
          >
            {decided.reason === null ? null : (
              <p dir="auto">{t('store-profile.activities.reason', { reason: decided.reason })}</p>
            )}
          </Banner>
        )}
        <div className="flex flex-wrap gap-3">
          {open === null ? (
            <Button variant="secondary" onClick={() => setDialogOpen(true)}>
              {t('store-profile.activities.request-change')}
            </Button>
          ) : (
            <Button
              variant="secondary"
              onClick={() => void withdraw()}
              loading={withdrawing}
              loadingLabel={t('store-profile.activities.withdrawing')}
            >
              {t('store-profile.activities.withdraw')}
            </Button>
          )}
        </div>
      </Card>
      <ActivityRequestDialog
        open={dialogOpen}
        assigned={assigned}
        catalogue={data.catalogue}
        locale={locale}
        csrfToken={csrfToken}
        onClose={() => setDialogOpen(false)}
        onSent={sent}
      />
    </div>
  );
}

function ActivityRow({
  activity,
  main,
}: {
  readonly activity: NamedActivity;
  readonly main: boolean;
}) {
  const t = useTranslations();
  const format = usePanelFormat();
  return (
    <li className="flex flex-col gap-1 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-fg" dir="auto">
          <bdi>{activity.name}</bdi>
        </span>
        {main ? <Badge tone="info">{t('store-profile.activities.main')}</Badge> : null}
      </div>
      <p className="text-sm text-fg-muted">
        {activity.departments === null
          ? t('store-profile.activities.departments-unknown')
          : activity.departments.length === 0
            ? t('store-profile.activities.departments-none')
            : t('store-profile.activities.departments', {
                names: format.list(activity.departments, { type: 'conjunction' }),
              })}
      </p>
    </li>
  );
}

function ChangeLines({
  request,
  list,
  named,
}: {
  readonly request: ActivityRequest;
  readonly list: (ids: readonly string[]) => string;
  readonly named: (id: string) => NamedActivity;
}) {
  const t = useTranslations();
  const change = changeOf(request.before, request.requested);
  return (
    <ul className="mt-1 list-disc ps-5">
      {change.added.length === 0 ? null : (
        <li>{t('store-profile.activities.change.added', { names: list(change.added) })}</li>
      )}
      {change.removed.length === 0 ? null : (
        <li>{t('store-profile.activities.change.removed', { names: list(change.removed) })}</li>
      )}
      {change.newMain === null ? null : (
        <li>{t('store-profile.activities.change.main', { name: named(change.newMain).name })}</li>
      )}
    </ul>
  );
}
