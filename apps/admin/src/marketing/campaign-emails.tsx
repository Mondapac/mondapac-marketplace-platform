'use client';

import {
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  LoadError,
  SkeletonRows,
  SuperTable,
  toast,
  type BadgeTone,
  type MenuItem,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { CustomerGroup, CustomerGroupsAnswer } from '../customers/groups-types.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { numberFormat, partsText } from '../shared/intl.ts';
import {
  EmailConfirmDialog,
  EmailScheduleDialog,
  EmailViewDialog,
  type EmailStep,
} from './email-dialogs.tsx';
import { EmailFormDialog } from './email-form-dialog.tsx';
import {
  MAX_EMAILS,
  blockerWords,
  campaignEmailsPath,
  emailPath,
  emailProblemOf,
  isPushTexts,
  modeOf,
  type CampaignEmail,
  type CampaignEmails,
  type EmailChannel,
  type EmailStatus,
} from './email-types.ts';
import { campaignLinksPath, type CampaignLink, type CampaignLinks } from './link-types.ts';
import { useMessageWords } from './use-message-words.ts';
import { canEditCampaign, type CampaignDetail } from './types.ts';

const STATUS_TONE: Readonly<Record<EmailStatus, BadgeTone>> = {
  DRAFT: 'neutral',
  AWAITING_APPROVAL: 'attention',
  SCHEDULED: 'info',
  SENDING: 'info',
  SENT: 'success',
  STOPPED: 'neutral',
};
/** A count and a send are the work of a job that runs every minute. */
const POLL_MS = 20_000;
const isMoving = (email: CampaignEmail, modes: Pick<CampaignEmails, 'mode' | 'pushMode'>) =>
  email.status === 'SENDING' ||
  (email.status === 'DRAFT' && email.audience === null && modeOf(modes, email.channel) !== 'off');

interface Read extends CampaignEmails {
  readonly links: readonly CampaignLink[];
  readonly groups: readonly CustomerGroup[] | null;
}
type Open =
  | {
      readonly step: 'write';
      readonly channel: EmailChannel;
      readonly email: CampaignEmail | null;
    }
  | { readonly step: EmailStep; readonly email: CampaignEmail };

/**
 * The emails of a campaign (marketing plan PR 5.3): who gets each, when, and what became of it, in
 * numbers. A draft is counted by a job, tried on the admin's own address and then scheduled. Its
 * phone notifications (PR 5.5) are in the same list; nothing says so while the Market has them off.
 */
export function CampaignEmailsSection({
  campaign,
  manage,
  csrfToken,
  zone,
}: {
  readonly campaign: Pick<CampaignDetail, 'id' | 'state'>;
  readonly manage: boolean;
  readonly csrfToken: string;
  /** The IANA zone the page shows its times in (ADR-0005). */
  readonly zone: string;
}) {
  const t = useTranslations('campaigns.emails');
  const words = { email: useMessageWords('email'), push: useMessageWords('push') };
  const locale = useLocale();
  const [read, setRead] = useState<Read | 'loading' | 'failed'>('loading');
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const number = (value: number) => numberFormat(locale).format(value);

  const load = useCallback(async () => {
    const [emails, links, groups] = await Promise.all([
      callApi<CampaignEmails>('GET', campaignEmailsPath(campaign.id)),
      callApi<CampaignLinks>('GET', campaignLinksPath(campaign.id)),
      callApi<CustomerGroupsAnswer>('GET', 'customers/admin/groups'),
    ]);
    if (!alive.current) return;
    if (!emails.ok && emails.failure.status === 401) {
      return window.location.assign('/session-ended');
    }
    if (emails.ok && links.ok) {
      return setRead({
        ...emails.body,
        links: links.body.links,
        groups: groups.ok ? groups.body.items.filter((group) => !group.archived) : null,
      });
    }
    // What is on the page already stays there when a later reading fails.
    setRead((before) => (typeof before === 'string' ? 'failed' : before));
  }, [campaign.id]);
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load, campaign.state]);
  // While a job works on one of them the numbers are read again, but never under an open dialog.
  const moving =
    typeof read !== 'string' && open === null && read.emails.some((email) => isMoving(email, read));
  useEffect(() => {
    if (!moving) return undefined;
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [moving, load]);

  const done = (message: string) => {
    setOpen(null);
    toast.success(message);
    void load();
  };
  const close = (stale: boolean) => {
    setOpen(null);
    if (stale) void load();
  };
  /** A new count, or a sample to the admin's own address: neither needs a question. */
  async function ask(email: CampaignEmail, step: 'count' | 'sample') {
    if (busy) return;
    setBusy(true);
    const body = { expectedVersion: email.version };
    const result = await callApi('POST', `${emailPath(email.id)}/${step}`, body, csrfToken);
    await load();
    setBusy(false);
    const w = words[email.channel];
    if (result.ok) toast.success(w(`done.${step}`));
    else toast.error(w(`problem.${emailProblemOf(result.failure)}`));
  }

  if (typeof read === 'string') {
    return (
      <Card title={t('title')}>
        {read === 'failed' ? (
          <LoadError
            message={t('unavailable')}
            retryLabel={t('retry')}
            onRetry={() => {
              setRead('loading');
              void load();
            }}
          />
        ) : (
          <SkeletonRows label={t('loading')} />
        )}
      </Card>
    );
  }
  const { emails, languages, links, groups } = read;
  const withPush = read.pushMode !== 'off' || emails.some(({ channel }) => channel === 'push');
  const general = words[withPush ? 'push' : 'email'];
  const first = languages[0] ?? '';
  const nameOf = (email: CampaignEmail) => {
    const texts = email.texts[first] ?? Object.values(email.texts)[0];
    if (texts === undefined) return '';
    return isPushTexts(texts) ? texts.title : texts.subject;
  };
  const audienceOf = ({ kind, groupId }: CampaignEmail) =>
    groupId === null
      ? t('goes-to.everyone', { kind: t(`kind.${kind}`) })
      : t('goes-to.group', {
          kind: t(`kind.${kind}`),
          group: groups?.find((group) => group.groupId === groupId)?.name ?? t('group.unknown'),
        });
  const pageOf = ({ linkId }: CampaignEmail) => {
    const link = links.find((one) => one.id === linkId);
    return link === undefined ? t('link.gone') : partsText([link.label, link.path], locale);
  };
  const usable = links.some((link) => link.active);
  const canAdd = manage && canEditCampaign(campaign.state);

  const columns: readonly SuperColumn<CampaignEmail>[] = [
    {
      id: 'email',
      header: general('col.email'),
      primary: true,
      headClassName: 'min-w-52',
      cell: (email) => (
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold wrap-anywhere">
            <bdi>{nameOf(email)}</bdi>
          </span>
          <span className="text-sm wrap-anywhere text-fg-muted">
            {withPush ? `${t(`channel.${email.channel}`)} · ` : null}
            {audienceOf(email)}
          </span>
        </span>
      ),
    },
    {
      id: 'status',
      header: t('col.status'),
      headClassName: 'min-w-52',
      cell: (email) => (
        <span className="flex flex-col items-start gap-1">
          <Badge tone={STATUS_TONE[email.status]}>{t(`status.${email.status}`)}</Badge>
          {email.halt === null ? null : (
            <span className="text-sm">
              {email.status === 'DRAFT' ? `${t('back')} ` : null}
              {words[email.channel](`halt.${email.halt}`)}
            </span>
          )}
          {email.status === 'DRAFT' && email.blockers.length === 0 ? (
            <span className="text-sm text-fg-muted">{t('ready')}</span>
          ) : null}
          {(email.status === 'DRAFT' || email.status === 'AWAITING_APPROVAL') &&
          canEditCampaign(campaign.state)
            ? email.blockers
                // The banner above says these two once for all of them.
                .filter((one) => one !== 'switched-off' && one !== 'campaign-not-planned')
                .map((blocker) => (
                  <span key={blocker} className="text-sm text-fg-muted">
                    {words[email.channel](`blocker.${blockerWords(email, blocker)}`)}
                  </span>
                ))
            : null}
        </span>
      ),
    },
    {
      id: 'audience',
      header: t('col.audience'),
      numeric: true,
      cell: ({ audience }) => (audience === null ? '—' : number(audience)),
    },
    {
      id: 'when',
      header: t('col.when'),
      headClassName: 'min-w-40',
      cell: ({ sendAt, finishedAt }) => {
        const at = finishedAt ?? sendAt;
        return at === null
          ? '—'
          : t(finishedAt === null ? 'at' : 'ended-at', {
              at: shortInstantInZone(at, locale, zone, true),
            });
      },
    },
    {
      id: 'sent',
      header: t('col.sent'),
      numeric: true,
      headClassName: 'min-w-40',
      cell: ({ channel, recipients, startedAt }) => {
        if (startedAt === null) return '—';
        const others = (
          ['heldOut', 'weeklyLimit', 'noConsent', 'noAddress', 'failed', 'uncertain'] as const
        ).filter((state) => recipients[state] > 0);
        return (
          <span className="flex flex-col lg:items-end lg:rtl:items-start">
            <span className="font-semibold">{number(recipients.sent)}</span>
            {others.map((state) => (
              <span key={state} className="text-sm text-fg-muted">
                {(state === 'weeklyLimit' ? general : words[channel])(`result.${state}`, {
                  count: recipients[state],
                })}
              </span>
            ))}
          </span>
        );
      },
    },
  ];
  const itemsOf = (email: CampaignEmail): readonly MenuItem[] => {
    const { status, channel } = email;
    const w = words[channel];
    const item = (step: Open['step'], label: string, tone?: 'critical'): MenuItem => ({
      id: step,
      label,
      ...(tone === undefined ? {} : { tone }),
      onSelect: () => setOpen({ step, channel, email }),
    });
    const view = item('view', t('view.open'));
    if (!manage) return [view];
    if (status === 'DRAFT') {
      const writable = canEditCampaign(campaign.state);
      return [
        ...(writable
          ? [
              item('write', t('edit')),
              ...(modeOf(read, channel) === 'off'
                ? []
                : [
                    {
                      id: 'sample',
                      label: t('sample'),
                      help: w('sample-help'),
                      disabled: busy,
                      onSelect: () => void ask(email, 'sample'),
                    },
                    {
                      id: 'count',
                      label: t('count'),
                      disabled: busy,
                      onSelect: () => void ask(email, 'count'),
                    },
                    item('schedule', t('schedule.open')),
                  ]),
            ]
          : [view]),
        item('delete', t('delete.open'), 'critical'),
      ];
    }
    const waiting = status === 'AWAITING_APPROVAL';
    return [
      waiting && email.approvable ? item('approve', t('approve.open')) : view,
      ...((waiting || status === 'SCHEDULED') && email.startedAt === null
        ? [item('unschedule', t('unschedule.open'))]
        : []),
      ...(waiting || status === 'SCHEDULED' || status === 'SENDING'
        ? [item('stop', t('stop.open'), 'critical')]
        : []),
    ];
  };
  const channels: readonly EmailChannel[] = read.pushMode === 'off' ? ['email'] : ['email', 'push'];
  const add = canAdd ? (
    <div className="flex flex-wrap items-center gap-3">
      {channels.map((channel) => (
        <Button
          key={channel}
          variant="secondary"
          disabled={!usable || emails.length >= MAX_EMAILS}
          onClick={() => setOpen({ step: 'write', channel, email: null })}
        >
          {words[channel]('add')}
        </Button>
      ))}
    </div>
  ) : null;
  const waiting = emails.some((email) => email.status === 'AWAITING_APPROVAL');
  const dialog =
    open === null || open.email === null
      ? null
      : {
          email: open.email,
          name: nameOf(open.email),
          csrfToken,
          onClose: close,
        };

  return (
    <>
      <Card title={general('title')}>
        <p className="text-fg-muted">
          {general('help', {
            part: numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
              read.holdOutBps / 10_000,
            ),
          })}
        </p>
        {(withPush ? (['email', 'push'] as const) : (['email'] as const)).map((channel) => {
          const mode = modeOf(read, channel);
          return mode === 'live' ? null : (
            <Banner
              key={channel}
              tone="info"
              {...(withPush ? { title: t(`channels.${channel}`) } : {})}
            >
              {words[channel](`mode-${mode}`)}
            </Banner>
          );
        })}
        {campaign.state === 'DRAFT' && emails.length > 0 ? (
          <Banner tone="info">{general('blocker.campaign-not-planned')}</Banner>
        ) : null}
        {waiting ? <Banner tone="attention">{general('waiting')}</Banner> : null}
        {emails.length === 0 ? (
          <EmptyState
            size="compact"
            icon="mail"
            title={general('empty')}
            body={!canAdd ? undefined : general(usable ? 'empty-help' : 'no-link')}
            action={usable ? add : null}
          />
        ) : (
          <>
            <SuperTable
              caption={general('title')}
              rows={emails}
              rowId={(email) => email.id}
              rowName={(email) =>
                // An email and a notification can say the same.
                withPush ? `${nameOf(email)}, ${t(`channel.${email.channel}`)}` : nameOf(email)
              }
              columns={columns}
              actions={{
                header: t('actions'),
                label: (name: string) => t('actions-for', { name }),
                items: itemsOf,
              }}
            />
            {add === null ? null : (
              <div className="flex flex-wrap items-center gap-3">
                {add}
                {!usable || emails.length >= MAX_EMAILS ? (
                  <p className="text-sm text-fg-muted">
                    {general(usable ? 'problem.too-many' : 'no-link')}
                  </p>
                ) : null}
              </div>
            )}
          </>
        )}
      </Card>

      {open?.step === 'write' ? (
        <EmailFormDialog
          campaignId={campaign.id}
          channel={open.channel}
          email={open.email}
          languages={languages}
          links={links}
          groups={groups}
          csrfToken={csrfToken}
          onClose={close}
          onDone={() => done(t('done.saved'))}
        />
      ) : dialog === null || open === null ? null : open.step === 'schedule' ? (
        <EmailScheduleDialog
          {...dialog}
          around={{ approvalAbove: read.approvalAbove, mode: modeOf(read, dialog.email.channel) }}
          zone={zone}
          onDone={(email) =>
            done(
              words[dialog.email.channel](
                email?.status === 'AWAITING_APPROVAL' ? 'done.waits' : 'done.schedule',
              ),
            )
          }
        />
      ) : open.step === 'approve' || open.step === 'view' ? (
        <EmailViewDialog
          {...dialog}
          approve={open.step === 'approve'}
          audience={audienceOf(dialog.email)}
          page={pageOf(dialog.email)}
          zone={zone}
          languages={languages}
          onDone={() => done(words[dialog.email.channel]('done.approve'))}
        />
      ) : (
        <EmailConfirmDialog
          {...dialog}
          step={open.step}
          onDone={() =>
            done(
              words[dialog.email.channel](`done.${open.step as 'unschedule' | 'stop' | 'delete'}`),
            )
          }
        />
      )}
    </>
  );
}
