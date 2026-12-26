'use client';

import {
  Badge,
  BackLink,
  Banner,
  Button,
  Card,
  EmptyState,
  LinkButton,
  PageHeader,
  SuperTable,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { dayInZone, formatInstantInZone } from '../../shared/format.ts';
import { shortId } from '../../shared/short-id.ts';
import { formatMinor } from '../../wallet/money.ts';
import { CorrectDialog } from './correct-dialog.tsx';
import {
  POINTS_MEMBERS_HREF,
  pointsMemberPath,
  type PointsEntry,
  type PointsMemberView,
} from './types.ts';
import { usePointsText } from './use-points-text.ts';

/**
 * One member of the points program (marketing plan PR 6.6): the usable and the waiting points, what
 * they are worth, and the ledger with the balance after each change. Points are corrected here.
 */
export function PointsMemberPage({
  initial,
  correcting = false,
  mayOpen,
  zone,
  csrfToken,
}: {
  readonly initial: PointsMemberView;
  /** Opened from the list's "Correct points". */
  readonly correcting?: boolean;
  /** The other pages this admin may open from here. */
  readonly mayOpen: { readonly customer: boolean; readonly order: boolean };
  readonly zone: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('points-program.members');
  const tm = useTranslations('points-program.members.member');
  const te = useTranslations('points-program.members.entry');
  const locale = useLocale();
  const text = usePointsText();
  const [view, setView] = useState(initial);
  const [entries, setEntries] = useState(initial.entries);
  const [next, setNext] = useState(initial.next);
  // One key until an answer came or the balance was read again: a correction whose answer was lost cannot count twice.
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<'entries' | 'member' | null>(null);
  const { member, limits, open } = view;
  const canCorrect = open && limits !== null;
  const [dialog, setDialog] = useState(correcting && canCorrect);

  // Loading the page again must not open the dialog again.
  useEffect(() => {
    if (!correcting) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('correct');
    window.history.replaceState(null, '', url);
  }, [correcting]);

  async function read(before: string | null) {
    setLoading(true);
    setFailed(null);
    const result = await callApi<PointsMemberView>(
      'GET',
      pointsMemberPath(member.accountId, before),
    );
    setLoading(false);
    if (result.ok) {
      const { body } = result;
      if (before === null) {
        setView(body);
        setRequestKey(crypto.randomUUID());
      }
      setEntries((now) => (before === null ? body.entries : [...now, ...body.entries]));
      setNext(body.next);
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else setFailed(before === null ? 'member' : 'entries');
  }

  const figures = [
    {
      id: 'available',
      label: t('col.available'),
      value: text.count(member.available),
      note:
        view.worthMinor === null || member.available.startsWith('-')
          ? null
          : tm('worth', { amount: formatMinor(view.worthMinor, view.currency, locale) }),
    },
    {
      id: 'pending',
      label: t('col.pending'),
      value: text.count(member.pending),
      note: tm('pending-note'),
    },
    {
      id: 'joined',
      label: t('col.joined'),
      value: member.joinedAt === null ? tm('never') : dayInZone(member.joinedAt, locale, zone),
      note: null,
    },
  ];
  const change = (delta: string) =>
    delta === '0' ? <span className="text-fg-muted">—</span> : text.signed(delta);
  const columns: SuperColumn<PointsEntry>[] = [
    {
      id: 'what',
      header: te('col.what'),
      primary: true,
      headClassName: 'min-w-52',
      cell: (entry) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium">{text.entry(entry)}</span>
          {entry.orderId === null ? null : mayOpen.order ? (
            <a
              className="text-sm text-link underline"
              href={`/orders/${encodeURIComponent(entry.orderId)}`}
            >
              {te('order', { id: shortId(entry.orderId) })}
            </a>
          ) : (
            <span className="text-sm text-fg-muted">
              {te('order', { id: shortId(entry.orderId) })}
            </span>
          )}
          {entry.correction === null ? null : (
            <>
              <span className="text-sm text-fg-muted">
                {te(entry.correction.systemRequestId === null ? 'by' : 'approved-by', {
                  reason: t(`correct.reason-name.${entry.correction.reason}`),
                  who: entry.correction.byName ?? te('an-admin'),
                })}
              </span>
              {entry.correction.note === null ? null : (
                <span className="text-sm whitespace-pre-line wrap-anywhere">
                  <bdi>{entry.correction.note}</bdi>
                </span>
              )}
              {entry.correction.systemRequestId === null ? null : (
                <a
                  className="text-sm text-link underline"
                  href={`/system-requests/${encodeURIComponent(entry.correction.systemRequestId)}`}
                >
                  {te('request')}
                </a>
              )}
            </>
          )}
        </div>
      ),
    },
    {
      id: 'at',
      header: te('col.at'),
      cell: (entry) => formatInstantInZone(entry.at, locale, zone),
    },
    {
      id: 'available',
      header: te('col.available'),
      numeric: true,
      cell: (entry) => change(entry.availableDelta),
    },
    {
      id: 'pending',
      header: te('col.pending'),
      numeric: true,
      cell: (entry) => change(entry.pendingDelta),
    },
    {
      id: 'after',
      header: te('col.after'),
      numeric: true,
      cell: (entry) => <span className="font-medium">{text.count(entry.availableAfter)}</span>,
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <BackLink href={POINTS_MEMBERS_HREF} label={tm('back')} />
      <PageHeader
        title={<bdi>{text.nameOf(member)}</bdi>}
        badges={
          member.closedAt !== null ? (
            <Badge tone="neutral">{tm('closed')}</Badge>
          ) : member.available.startsWith('-') ? (
            <Badge tone="attention">{t('short')}</Badge>
          ) : undefined
        }
        actions={
          <>
            {mayOpen.customer && member.closedAt === null ? (
              <LinkButton
                variant="secondary"
                href={`/customers/${encodeURIComponent(member.accountId)}`}
              >
                {tm('customer')}
              </LinkButton>
            ) : null}
            {canCorrect ? (
              <Button disabled={loading} onClick={() => setDialog(true)}>
                {t('row.correct')}
              </Button>
            ) : null}
          </>
        }
      />
      {open ? null : <Banner tone="info">{t('off')}</Banner>}
      {view.names === 'shown' ? null : (
        <Banner tone={view.names === 'hidden' ? 'info' : 'attention'}>
          {t(`names-${view.names}`)}
        </Banner>
      )}
      {failed === 'member' ? (
        <Banner tone="critical">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{tm('stale')}</span>
            <Button variant="secondary" loading={loading} onClick={() => void read(null)}>
              {tm('again')}
            </Button>
          </div>
        </Banner>
      ) : null}
      <ul aria-label={tm('figures')} className="grid gap-3 sm:grid-cols-3">
        {figures.map(({ id, label, value, note }) => (
          <li
            key={id}
            className="flex min-w-0 flex-col gap-1 rounded-lg border border-line bg-surface p-4"
          >
            <span className="text-sm font-medium text-fg-secondary">{label}</span>
            <span className="text-2xl font-semibold tabular-nums">{value}</span>
            {note === null ? null : <span className="text-sm text-fg-muted">{note}</span>}
          </li>
        ))}
      </ul>
      <Card title={te('title')}>
        <div className="flex flex-col gap-3">
          <SuperTable
            caption={te('title')}
            rows={entries}
            rowId={(entry) => entry.seq}
            rowName={text.entry}
            columns={columns}
            empty={<EmptyState size="compact" icon="tag" title={te('empty')} />}
          />
          {failed === 'entries' ? <Banner tone="critical">{te('failed')}</Banner> : null}
          {next === null ? null : (
            <div>
              <Button variant="secondary" loading={loading} onClick={() => void read(next)}>
                {te('more')}
              </Button>
            </div>
          )}
        </div>
      </Card>
      {dialog && limits !== null ? (
        <CorrectDialog
          member={member}
          limits={limits}
          requestKey={requestKey}
          csrfToken={csrfToken}
          onClose={() => setDialog(false)}
          onDone={(answered) => {
            // The next correction is a new one, also when the balance can't be read now.
            if (answered) setRequestKey(crypto.randomUUID());
            void read(null);
          }}
        />
      ) : null}
    </div>
  );
}
