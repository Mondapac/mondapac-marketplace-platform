'use client';

import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmAction,
  EmptyState,
  SuperTable,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { partsText } from '../shared/intl.ts';
import { useCampaignCommand, type CampaignProblem } from './campaign-commands.ts';
import { PopupStatusBadge } from '../content/popups/popup-labels.tsx';
import { shortInstantInZone } from '../shared/format.ts';
import {
  CONTENT_KINDS,
  contentHref,
  pickIdOf,
  type CampaignContentItem,
  type ReadableContent,
} from './campaign-content.ts';
import { CampaignContentDialog } from './campaign-content-dialog.tsx';
import { canEditCampaign, type CampaignDetail } from './types.ts';

const LINK = 'font-semibold wrap-anywhere text-link underline-offset-2 hover:underline';

/**
 * The landing pages, popups, slides and showcases of a campaign, each with what is not ready yet
 * and why, and the dialog that chooses them (marketing plan PR 4.2).
 */
export function CampaignContentCard({
  campaign,
  manage,
  readable,
  csrfToken,
  zone,
  onDone,
  onStale,
}: {
  readonly campaign: CampaignDetail;
  /** Holds `marketing.campaign.manage`. */
  readonly manage: boolean;
  readonly readable: ReadableContent;
  readonly csrfToken: string;
  readonly zone: string;
  readonly onDone: () => void;
  /** The campaign changed meanwhile: read it again. */
  readonly onStale: () => void;
}) {
  const t = useTranslations('campaigns.content');
  const td = useTranslations('campaigns.detail');
  const tContent = useTranslations('content.campaign-dates');
  const tc = useTranslations('campaigns');
  const locale = useLocale();
  const [open, setOpen] = useState<'choose' | 'take-out' | null>(null);
  const { items, notReady, byCampaignDates } = campaign.content;
  const day = (instant: string) => shortInstantInZone(instant, locale, zone, true);

  /** What the row is called: a slide by its words, anything else by its own name. */
  const nameOf = ({ kind, state, content }: CampaignContentItem): string => {
    if (state !== 'read') return t(`unread.${state}`);
    if (content === null) return t('unknown');
    return kind === 'SLIDE' ? (content.detail ?? t('slide-no-words')) : content.name;
  };
  const lineOf = ({ kind, content }: CampaignContentItem): string => {
    if (content === null) return t(`kind.${kind}`);
    if (kind === 'SLIDE') return t('slide-line', { slider: content.name });
    return content.detail === null
      ? t(`kind.${kind}`)
      : partsText([t(`kind.${kind}`), content.detail], locale);
  };
  const runs = (from: string | null, to: string | null): string => {
    if (from === null) return to === null ? t('always') : t('until', { to: day(to) });
    return to === null
      ? td('from', { from: day(from) })
      : tc('runs', { from: day(from), to: day(to) });
  };

  const columns: readonly SuperColumn<CampaignContentItem>[] = [
    {
      id: 'item',
      header: t('col.item'),
      primary: true,
      headClassName: 'min-w-44',
      cell: (item) => (
        <span className="flex min-w-0 flex-col">
          {item.content === null ? (
            <span className="text-fg-muted">{nameOf(item)}</span>
          ) : (
            <a href={contentHref(item)} className={LINK}>
              {nameOf(item)}
            </a>
          )}
          <span className="text-sm wrap-anywhere text-fg-muted">{lineOf(item)}</span>
        </span>
      ),
    },
    {
      id: 'ready',
      header: td('col.ready'),
      headClassName: 'min-w-40',
      cell: ({ state, issues }) =>
        // Nothing is made ready for a campaign that is over.
        state !== 'read' || campaign.state === 'ENDED' ? (
          '—'
        ) : issues.length === 0 ? (
          <Badge tone="success">{td('ready')}</Badge>
        ) : (
          <span className="flex flex-col items-start gap-1">
            <Badge tone="attention">{td('not-ready')}</Badge>
            {issues.map((issue) => (
              <span key={issue} className="text-sm">
                {t(`issue.${issue}`)}
              </span>
            ))}
          </span>
        ),
    },
    {
      id: 'status',
      header: td('col.status'),
      headClassName: 'min-w-40',
      cell: ({ content, hidden }) =>
        content === null ? (
          '—'
        ) : (
          <span className="flex flex-col items-start gap-1">
            <PopupStatusBadge status={content.status} />
            {hidden && content.status === 'live' ? (
              <>
                <Badge tone="attention">{tContent('hidden')}</Badge>
                <span className="text-sm text-fg-muted">{t('hidden-now')}</span>
              </>
            ) : null}
          </span>
        ),
    },
    {
      id: 'runs',
      header: td('col.runs'),
      headClassName: 'min-w-40',
      cell: ({ content }) => (content === null ? '—' : runs(content.startsAt, content.endsAt)),
    },
  ];
  const choose =
    manage && canEditCampaign(campaign.state) && CONTENT_KINDS.some((kind) => readable[kind]) ? (
      <Button variant="secondary" onClick={() => setOpen('choose')}>
        {t('choose')}
      </Button>
    ) : manage && campaign.state === 'ENDED' && byCampaignDates && items.length > 0 ? (
      // An ended campaign keeps its popups, slides and showcases off the site.
      <Button variant="secondary" onClick={() => setOpen('take-out')}>
        {t('take-out.open')}
      </Button>
    ) : null;

  return (
    <Card title={t('title')}>
      <p className="text-fg-muted">{t(byCampaignDates ? 'help-dates' : 'help')}</p>
      {campaign.kind === 'LOCAL' ? <p className="text-fg-muted">{t('help-local')}</p> : null}
      {campaign.state !== 'ENDED' && notReady > 0 ? (
        <Banner tone="attention">{t('not-ready', { count: notReady })}</Banner>
      ) : null}
      {items.length > 0 ? (
        <>
          <SuperTable
            caption={t('title')}
            rows={items}
            rowId={(item) => `${item.kind}:${pickIdOf(item)}`}
            rowName={nameOf}
            columns={columns}
          />
          {choose === null ? null : <div>{choose}</div>}
        </>
      ) : (
        <EmptyState
          size="compact"
          icon="image"
          title={t('none')}
          body={t('none-help')}
          action={choose}
        />
      )}
      {open === 'choose' ? (
        <CampaignContentDialog
          campaign={campaign}
          readable={readable}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onStale={onStale}
          onDone={() => {
            setOpen(null);
            onDone();
          }}
        />
      ) : null}
      {open === 'take-out' ? (
        <TakeContentOut
          campaign={campaign}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onStale={onStale}
          onDone={() => {
            setOpen(null);
            onDone();
          }}
        />
      ) : null}
    </Card>
  );
}

/** Takes everything out of an ended campaign, so it shows by its own dates again. */
function TakeContentOut({
  campaign,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly campaign: CampaignDetail;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
  readonly onStale: () => void;
}) {
  const t = useTranslations('campaigns.content.take-out');
  const td = useTranslations('campaigns.dialog');
  const command = useCampaignCommand(csrfToken);
  const [problem, setProblem] = useState<CampaignProblem | null>(null);
  const stale = problem === 'changed';
  async function confirm() {
    const answer = await command.run(campaign, { kind: 'content', content: [] });
    if (answer === null) onDone();
    else if (answer !== 'cancelled' && answer !== 'busy') setProblem(answer);
  }
  return (
    <ConfirmAction
      open
      level={2}
      title={t('title', { name: campaign.name })}
      body={<p>{t('body', { count: campaign.content.items.length })}</p>}
      rowName={campaign.name}
      confirmLabel={t('action')}
      cancelLabel={td(stale ? 'close' : 'cancel')}
      pending={command.pending}
      confirmDisabled={stale}
      error={problem === null ? null : td(`problem.${problem}`)}
      onConfirm={() => void confirm()}
      onCancel={() => {
        if (command.pending) return;
        onClose();
        if (stale) onStale();
      }}
    />
  );
}
