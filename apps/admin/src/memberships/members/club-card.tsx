'use client';

import {
  ActionRow,
  Badge,
  Banner,
  Button,
  Card,
  DataList,
  LinkButton,
  SkeletonRows,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { dayInZone } from '../../shared/format.ts';
import { formatMinor } from '../../wallet/money.ts';
import { GrantDialog } from './grant-dialog.tsx';
import { PauseDialog } from './pause-dialog.tsx';
import { grantChoices, memberApiPath, type Member, type MemberRow } from './types.ts';
import { useMemberText } from './use-member-text.ts';

/** The changes of level shown; the customer's activity has the rest. */
const CHANGES_SHOWN = 5;

/**
 * The buyer club on the customer's Overview: the level, how the customer got it and until when, what
 * counts for it, the last changes, and, for an admin who may, a level until a date and the pause.
 * A Market without a buyer program has no card.
 */
export function ClubCard({
  accountId,
  name,
  zone,
  csrfToken,
}: {
  readonly accountId: string;
  readonly name: string;
  readonly zone: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('memberships.members');
  const tc = useTranslations('memberships.members.card');
  const tl = useTranslations('load');
  const locale = useLocale();
  const text = useMemberText();
  const [member, setMember] = useState<Member | 'loading' | 'failed' | 'denied'>('loading');
  const [open, setOpen] = useState<'grant' | MemberRow | null>(null);

  const load = useCallback(async () => {
    const result = await callApi<Member>('GET', `${memberApiPath(accountId)}?audience=buyer`);
    if (result.ok) setMember(result.body);
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    // A failed refresh keeps no old level on show: it may be wrong by now.
    else setMember(result.failure.status === 403 ? 'denied' : 'failed');
  }, [accountId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (member === 'denied') return null;
  if (member === 'loading')
    return (
      <Card title={tc('title')}>
        <SkeletonRows label={tc('loading')} />
      </Card>
    );
  if (member === 'failed')
    return (
      <Card title={tc('title')}>
        <Banner tone="critical">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{tc('failed')}</span>
            <Button variant="secondary" onClick={() => void load()}>
              {tl('retry')}
            </Button>
          </div>
        </Banner>
      </Card>
    );

  const programs = member.programs.filter(({ audience }) => audience === 'buyer');
  if (programs.length === 0) return null;
  const pausable = member.rows.filter(({ actions }) =>
    actions.some((action) => action === 'pause' || action === 'resume'),
  );
  const mayGive = member.mayGrant && grantChoices(programs).length > 0;

  return (
    <Card>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{tc('title')}</h2>
          <LinkButton variant="secondary" href="/memberships/members">
            {tc('all')}
          </LinkButton>
        </div>
        {programs.map((program) => {
          const row = member.rows.find((each) => each.program.id === program.id);
          const activity = row?.activity ?? null;
          const paused = row !== undefined && row.pause !== null;
          const changes = member.changes.slice(0, CHANGES_SHOWN);
          const gift = member.sources.find(
            (source) => source.programId === program.id && source.kind === 'admin',
          );
          return (
            <section key={program.id} className="flex flex-col gap-3">
              {programs.length > 1 || program.status !== 'on' || paused ? (
                <div className="flex flex-wrap items-center gap-2">
                  {programs.length > 1 ? (
                    <h3 className="text-base font-semibold wrap-anywhere">
                      <bdi>{program.name}</bdi>
                    </h3>
                  ) : null}
                  {program.status === 'on' ? null : (
                    <Badge tone="neutral">{tc(`status.${program.status}`)}</Badge>
                  )}
                  {paused ? <Badge tone="attention">{t('paused')}</Badge> : null}
                </div>
              ) : null}
              {row === undefined ? (
                <p className="text-fg-muted">{tc('not-in')}</p>
              ) : (
                <DataList
                  missing="-"
                  rows={[
                    {
                      label: t('col.level'),
                      value:
                        row.plan === null ? t('no-level') : text.planWay(row.plan.name, row.source),
                    },
                    ...(row.until === null
                      ? []
                      : [
                          {
                            label: t('col.until'),
                            value: text.lastDay(row.until, program.timeZone),
                          },
                        ]),
                    ...(gift?.reason == null
                      ? []
                      : [{ label: tc('given-for'), value: gift.reason }]),
                    {
                      label: tc('activity'),
                      value:
                        activity === null
                          ? tc('not-counted')
                          : tc('activity-value', {
                              spend: formatMinor(activity.spendMinor, activity.currency, locale),
                              days: activity.days,
                              orders: activity.orders,
                            }),
                    },
                    ...(row.pause === null
                      ? []
                      : [
                          {
                            label: tc('paused-since'),
                            value: tc('paused-value', {
                              day: dayInZone(row.pause.at, locale, zone),
                              reason: row.pause.reason,
                            }),
                          },
                        ]),
                  ]}
                />
              )}
              {changes.length === 0 || program !== programs[0] ? null : (
                <div className="flex flex-col gap-1">
                  <h3 className="text-sm font-medium text-fg-secondary">{tc('changes')}</h3>
                  <ul className="flex flex-col gap-1 text-sm">
                    {changes.map((change) => (
                      <li key={`${change.at}:${change.to?.id ?? ''}`} className="wrap-anywhere">
                        {tc(change.byAdmin ? 'change-admin' : 'change', {
                          day: dayInZone(change.at, locale, zone),
                          from: change.from?.name ?? t('grant.preview.no-plan'),
                          to: change.to?.name ?? t('grant.preview.no-plan'),
                        })}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          );
        })}
        {mayGive || pausable.length > 0 ? (
          <ActionRow>
            {mayGive ? (
              <Button variant="secondary" onClick={() => setOpen('grant')}>
                {t('row.grant')}
              </Button>
            ) : null}
            {pausable.map((row) => (
              <Button key={row.rowId} variant="secondary" onClick={() => setOpen(row)}>
                {t(row.pause === null ? 'row.pause' : 'row.resume')}
                {programs.length > 1 ? ` (${row.program.name})` : null}
              </Button>
            ))}
          </ActionRow>
        ) : null}
      </div>
      {open === 'grant' ? (
        <GrantDialog
          target={{ kind: 'one', memberId: accountId, name }}
          programs={programs}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onDone={() => void load()}
        />
      ) : null}
      {open !== null && open !== 'grant' ? (
        <PauseDialog
          row={open}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onDone={() => void load()}
        />
      ) : null}
    </Card>
  );
}
