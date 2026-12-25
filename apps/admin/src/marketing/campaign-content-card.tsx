'use client';

import {
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  SuperTable,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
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
  const tc = useTranslations('campaigns');
  const locale = useLocale();
  const [choosing, setChoosing] = useState(false);
  const { items, notReady } = campaign.content;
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
    return content.detail === null ? t(`kind.${kind}`) : `${t(`kind.${kind}`)} · ${content.detail}`;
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
        state !== 'read' ? (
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
      cell: ({ content }) =>
        content === null ? '—' : <PopupStatusBadge status={content.status} />,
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
      <Button variant="secondary" onClick={() => setChoosing(true)}>
        {t('choose')}
      </Button>
    ) : null;

  return (
    <Card title={t('title')}>
      <p className="text-fg-muted">{t('help')}</p>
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
      {choosing ? (
        <CampaignContentDialog
          campaign={campaign}
          readable={readable}
          csrfToken={csrfToken}
          onClose={() => setChoosing(false)}
          onStale={onStale}
          onDone={() => {
            setChoosing(false);
            onDone();
          }}
        />
      ) : null}
    </Card>
  );
}
