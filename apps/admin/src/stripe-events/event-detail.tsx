'use client';

import {
  BackLink,
  Banner,
  Button,
  Card,
  DataList,
  PageHeader,
  toast,
  type DataListRow,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { RerunDialog } from './rerun-dialog.tsx';
import { ReviewDialog } from './review-dialog.tsx';
import { StateBadge } from './state-badge.tsx';
import type { EventDetail } from './types.ts';
import { useEventText } from './use-event-text.ts';

/**
 * One Stripe event: what it is about, how far it got and, once an admin ran it again, who did and
 * when, or who reviewed a refused card payment and what they wrote. The page server reads it; after an
 * action it is read again from the relay.
 */
export function EventDetailView({
  initial,
  zone,
  accountId,
  csrfToken,
}: {
  readonly initial: EventDetail;
  readonly zone: string;
  readonly accountId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('stripe-events');
  const text = useEventText();
  const locale = useLocale();
  const [detail, setDetail] = useState(initial);
  const [asking, setAsking] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [stale, setStale] = useState<'rerun' | 'review' | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const when = (iso: string) => shortInstantInZone(iso, locale, zone, true);

  async function refresh(): Promise<boolean> {
    const result = await callApi<EventDetail>(
      'GET',
      `payments/admin/stripe-events/${encodeURIComponent(detail.eventId)}`,
    );
    if (result.ok) {
      setDetail(result.body);
      setStale(null);
      return true;
    }
    if (result.failure.status === 401) window.location.assign('/session-ended');
    return false;
  }

  const person = (by: string, name: string | null) =>
    by === accountId ? (
      t('you')
    ) : (
      <bdi title={by}>{name ?? t('another-admin', { id: shortId(by) })}</bdi>
    );
  // The button is gone when nothing is left to do: the heading takes the focus.
  const focusIfLost = () => {
    setTimeout(() => {
      if (document.activeElement === document.body) headingRef.current?.focus();
    });
  };
  /** Stored either way; a page that could not reload says so. */
  const finish = (what: 'rerun' | 'review') =>
    void refresh().then((ok) => {
      if (ok) toast.success(t(`${what}.done`));
      else setStale(what);
      // The button is gone either way; the toast takes no focus, so the page heading does.
      headingRef.current?.focus();
    });
  const id = (value: string) => <span className="[overflow-wrap:anywhere]">{value}</span>;
  const rows: DataListRow[] = [
    { label: t('detail.event-id'), value: id(detail.eventId) },
    { label: t('detail.type'), value: id(detail.type) },
    { label: t('detail.object'), value: id(detail.objectId) },
    { label: t('detail.received'), value: when(detail.receivedAt) },
    { label: t('detail.tries'), value: String(detail.tries) },
    ...(detail.nextTryAt === null
      ? []
      : [{ label: t('detail.next-try'), value: when(detail.nextTryAt) }]),
    ...(detail.finishedAt === null
      ? []
      : [{ label: t('detail.finished'), value: when(detail.finishedAt) }]),
    ...(detail.outcome === null
      ? []
      : [{ label: t('detail.outcome'), value: text.outcome(detail.outcome) }]),
  ];

  return (
    <div className="flex flex-col gap-4">
      <BackLink href="/stripe-events" label={t('title')} />
      <PageHeader
        title={text.kind(detail.kind)}
        headingRef={headingRef}
        badges={<StateBadge state={detail.state} />}
        actions={
          stale !== null ? undefined : detail.actions.includes('rerun') ? (
            <Button onClick={() => setAsking(true)}>{t('detail.run-again')}</Button>
          ) : detail.actions.includes('review') ? (
            <Button onClick={() => setReviewing(true)}>{t('detail.mark-reviewed')}</Button>
          ) : undefined
        }
      />
      {stale === null ? null : <Banner tone="attention">{t(`${stale}.done-stale`)}</Banner>}
      <Card title={t('detail.summary')}>
        <DataList missing="-" rows={rows} />
      </Card>
      {detail.review === null ? null : (
        <Card title={t('detail.review')}>
          <div className="flex flex-col gap-2">
            <p dir="auto" className="whitespace-pre-line [overflow-wrap:anywhere]">
              {detail.review.note}
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {person(detail.review.reviewedBy, detail.review.reviewedByName)}
              <span className="text-sm text-fg-muted">{when(detail.review.reviewedAt)}</span>
            </div>
          </div>
        </Card>
      )}
      {detail.reruns.length === 0 ? null : (
        <Card title={t('detail.reruns')}>
          <ul className="flex flex-col gap-2">
            {detail.reruns.map((rerun) => (
              <li
                key={rerun.requestedAt}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                {person(rerun.requestedBy, rerun.requestedByName)}
                <span className="text-sm text-fg-muted">{when(rerun.requestedAt)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <RerunDialog
        event={asking ? detail : null}
        csrfToken={csrfToken}
        onClose={() => {
          setAsking(false);
          focusIfLost();
        }}
        onQueued={() => {
          setAsking(false);
          finish('rerun');
        }}
        onStale={() => void refresh()}
      />
      <ReviewDialog
        event={reviewing ? detail : null}
        csrfToken={csrfToken}
        onClose={() => {
          setReviewing(false);
          focusIfLost();
        }}
        onReviewed={() => {
          setReviewing(false);
          finish('review');
        }}
        onStale={() => void refresh()}
      />
    </div>
  );
}
