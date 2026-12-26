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
  Switch,
  SwitchStateText,
  toast,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { PromotionStatusBadges } from '../promotions/promotion-labels.tsx';
import { promotionHref } from '../promotions/types.ts';
import { numberFormat } from '../shared/intl.ts';
import { formatMinor } from '../wallet/money.ts';
import {
  CampaignLinkDialog,
  CampaignPartnerDialog,
  RemoveLinkDialog,
  RemovePartnerDialog,
} from './campaign-link-dialogs.tsx';
import {
  MAX_LINKS,
  campaignLinksPath,
  linkPath,
  problemOfLink,
  type CampaignLink,
  type CampaignLinks,
  type CampaignPartner,
} from './link-types.ts';
import { broughtBy, type CampaignReport } from './report-types.ts';
import { canEditCampaign, type CampaignDetail } from './types.ts';

type Open =
  | { readonly kind: 'link' | 'remove-link'; readonly link: CampaignLink | null }
  | { readonly kind: 'partner' | 'remove-partner'; readonly partner: CampaignPartner | null };

/**
 * The links of a campaign and whose codes its promotions are (marketing plan PR 4.3). A link in use
 * is switched off, not removed: a printed address keeps opening its page. A partner code is one of
 * the campaign's own promotions, so its discount and limits are changed on that promotion.
 */
export function CampaignLinksSection({
  campaign,
  manage,
  csrfToken,
  siteOrigin,
  report = null,
}: {
  readonly campaign: Pick<CampaignDetail, 'id' | 'name' | 'state' | 'offers'>;
  readonly manage: boolean;
  readonly csrfToken: string;
  /** The buyer site, for the whole address; null when the panel does not know it. */
  readonly siteOrigin: string | null;
  /** The results of the campaign, once they are read: adds what each link and code brought. */
  readonly report?: CampaignReport | null;
}) {
  const t = useTranslations('campaigns.links');
  const tc = useTranslations('campaigns');
  const locale = useLocale();
  const [read, setRead] = useState<CampaignLinks | 'loading' | 'failed'>('loading');
  const [open, setOpen] = useState<Open | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const alive = useRef(true);
  const canAdd = manage && canEditCampaign(campaign.state);

  const load = useCallback(async () => {
    const result = await callApi<CampaignLinks>('GET', campaignLinksPath(campaign.id));
    if (!alive.current) return;
    if (result.ok) return setRead(result.body);
    if (result.failure.status === 401) return window.location.assign('/session-ended');
    // What is on the page already stays there when a later reading fails.
    setRead((before) => (typeof before === 'string' ? 'failed' : before));
  }, [campaign.id]);
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
    // The promotions of the campaign decide which codes are its own.
  }, [load, campaign.offers]);

  const addressOf = (link: Pick<CampaignLink, 'slug'>) => `${siteOrigin ?? ''}/go/${link.slug}`;
  async function copy(link: CampaignLink) {
    try {
      await navigator.clipboard.writeText(addressOf(link));
      toast.success(t('copied'));
    } catch {
      toast.error(t('copy-failed'));
    }
  }
  async function turn(link: CampaignLink, active: boolean) {
    setSaving(link.id);
    const { label, path, version: expectedVersion } = link;
    const body = { expectedVersion, label, path, active };
    const result = await callApi('PATCH', linkPath(link.id), body, csrfToken);
    await load();
    setSaving(null);
    if (result.ok) toast.success(t(active ? 'turned-on' : 'turned-off', { name: label }));
    else toast.error(t(`problem.${problemOfLink(result.failure)}`));
  }
  const done = (message: string) => {
    setOpen(null);
    toast.success(message);
    void load();
  };
  const close = (stale: boolean) => {
    setOpen(null);
    if (stale) void load();
  };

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
  const { links, partners, counting } = read;
  // Without a partner the API has no promotion to look up and answers `read`: the page itself
  // knows whether the campaign's promotions can be shown.
  const offersState = read.offersState === 'read' ? campaign.offers.state : read.offersState;
  const taken = new Set(partners.map((partner) => partner.promotionId));
  const codes = campaign.offers.items.flatMap(({ promotionId, offer }) =>
    offer?.type === 'CART_CODE' && offer.code !== null && !taken.has(promotionId)
      ? [{ promotionId, code: offer.code, name: offer.name }]
      : [],
  );

  const emptyPartners = !canEditCampaign(campaign.state)
    ? t('no-partners-ended')
    : offersState !== 'read'
      ? undefined
      : t(codes.length > 0 ? 'no-partners-help' : 'no-codes-help');

  /** Orders and sales of a row; without figures for the campaign there are none for a row. */
  const resultColumns = <Row extends { readonly id: string }>(
    kind: 'link' | 'partner',
  ): readonly SuperColumn<Row>[] => {
    if (report === null || report.results.bySource === null) return [];
    if (kind === 'link' && !report.countsLinks) return [];
    return [
      {
        id: 'orders',
        header: t('col.orders'),
        numeric: true,
        cell: ({ id }) => {
          const { orders } = broughtBy(report, kind, id);
          return orders === null ? tc('report.held-back') : numberFormat(locale).format(orders);
        },
      },
      {
        id: 'sales',
        header: t('col.sales'),
        numeric: true,
        cell: ({ id }) => {
          const { sales } = broughtBy(report, kind, id);
          return sales === null
            ? tc('report.held-back')
            : formatMinor(sales, report.currency, locale);
        },
      },
    ];
  };

  const linkColumns: readonly SuperColumn<CampaignLink>[] = [
    {
      id: 'link',
      header: t('col.link'),
      primary: true,
      headClassName: 'min-w-52',
      cell: (link) => (
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold wrap-anywhere">{link.label}</span>
          <span className="text-sm wrap-anywhere text-fg-muted">{addressOf(link)}</span>
        </span>
      ),
    },
    {
      id: 'page',
      header: t('col.page'),
      cell: ({ path }) => <span className="wrap-anywhere">{path}</span>,
    },
    {
      id: 'opens',
      header: t('col.opens'),
      numeric: true,
      cell: ({ opens }) => numberFormat(locale).format(opens),
    },
    ...resultColumns<CampaignLink>('link'),
    {
      id: 'counts',
      header: t('col.counts'),
      cell: (link) => (
        <span className="inline-flex items-center gap-2 max-lg:min-h-11">
          <Switch
            checked={link.active}
            disabled={!manage || saving !== null}
            aria-label={t('counts-for', { name: link.label })}
            onCheckedChange={(active) => void turn(link, active)}
          />
          <SwitchStateText checked={link.active} onText={t('on')} offText={t('off')} />
        </span>
      ),
    },
  ];
  const partnerColumns: readonly SuperColumn<CampaignPartner>[] = [
    {
      id: 'partner',
      header: t('col.partner'),
      primary: true,
      headClassName: 'min-w-44',
      cell: ({ name }) => <span className="font-semibold wrap-anywhere">{name}</span>,
    },
    {
      id: 'code',
      header: t('col.code'),
      cell: ({ code }) =>
        code === null ? '—' : <span className="font-mono wrap-anywhere">{code}</span>,
    },
    {
      id: 'promotion',
      header: t('col.promotion'),
      headClassName: 'min-w-44',
      cell: ({ promotionId, promotionName, inCampaign }) => (
        <span className="flex min-w-0 flex-col items-start gap-1">
          {promotionName === null ? (
            <span className="text-fg-muted">{tc('detail.unknown')}</span>
          ) : (
            <a
              href={promotionHref(promotionId)}
              className="wrap-anywhere text-link underline-offset-2 hover:underline"
            >
              {promotionName}
            </a>
          )}
          {inCampaign ? null : <Badge tone="attention">{t('left-campaign')}</Badge>}
        </span>
      ),
    },
    {
      id: 'status',
      header: tc('detail.col.status'),
      cell: ({ promotionStatus }) =>
        promotionStatus === null ? (
          '—'
        ) : (
          <PromotionStatusBadges status={promotionStatus} pausedBy={null} testMode={false} />
        ),
    },
    ...resultColumns<CampaignPartner>('partner'),
  ];
  const addLink = canAdd ? (
    <Button
      variant="secondary"
      disabled={links.length >= MAX_LINKS}
      onClick={() => setOpen({ kind: 'link', link: null })}
    >
      {t('add-link')}
    </Button>
  ) : null;
  const addPartner =
    canAdd && codes.length > 0 ? (
      <Button variant="secondary" onClick={() => setOpen({ kind: 'partner', partner: null })}>
        {t('add-partner')}
      </Button>
    ) : null;
  const actions = <Row,>(
    items: (
      row: Row,
    ) => readonly { id: string; label: string; onSelect: () => void; tone?: 'critical' }[],
  ) => ({
    header: t('actions'),
    label: (name: string) => t('actions-for', { name }),
    items,
  });

  return (
    <>
      <Card title={t('title')}>
        <p className="text-fg-muted">{t('help')}</p>
        {counting ? null : <Banner tone="info">{t('not-counting')}</Banner>}
        {links.length === 0 ? (
          <EmptyState
            size="compact"
            icon="link"
            title={t('no-links')}
            body={t('no-links-help')}
            action={addLink}
          />
        ) : (
          <>
            <SuperTable
              caption={t('title')}
              rows={links}
              rowId={(link) => link.id}
              rowName={(link) => link.label}
              columns={linkColumns}
              actions={actions<CampaignLink>((link) => [
                { id: 'copy', label: t('copy'), onSelect: () => void copy(link) },
                ...(manage
                  ? [
                      {
                        id: 'edit',
                        label: t('edit'),
                        onSelect: () => setOpen({ kind: 'link', link }),
                      },
                      {
                        id: 'remove',
                        label: t('remove'),
                        tone: 'critical' as const,
                        onSelect: () => setOpen({ kind: 'remove-link', link }),
                      },
                    ]
                  : []),
              ])}
            />
            {addLink === null ? null : (
              <div className="flex flex-wrap items-center gap-3">
                {addLink}
                {links.length >= MAX_LINKS ? (
                  <p className="text-sm text-fg-muted">{t('problem.too-many')}</p>
                ) : null}
              </div>
            )}
          </>
        )}
      </Card>

      <Card title={t('partners')}>
        <p className="text-fg-muted">{t('partners-help')}</p>
        {offersState === 'read' ? null : <Banner tone="info">{t(`codes-${offersState}`)}</Banner>}
        {partners.length === 0 ? (
          <EmptyState
            size="compact"
            icon="tag"
            title={t('no-partners')}
            body={emptyPartners}
            action={addPartner}
          />
        ) : (
          <>
            <SuperTable
              caption={t('partners')}
              rows={partners}
              rowId={(partner) => partner.id}
              rowName={(partner) => partner.name}
              columns={partnerColumns}
              {...(manage
                ? {
                    actions: actions<CampaignPartner>((partner) => [
                      {
                        id: 'rename',
                        label: t('rename'),
                        onSelect: () => setOpen({ kind: 'partner', partner }),
                      },
                      {
                        id: 'remove',
                        label: t('remove'),
                        tone: 'critical',
                        onSelect: () => setOpen({ kind: 'remove-partner', partner }),
                      },
                    ]),
                  }
                : {})}
            />
            {addPartner === null ? null : <div>{addPartner}</div>}
          </>
        )}
      </Card>

      {open?.kind === 'link' ? (
        <CampaignLinkDialog
          campaignId={campaign.id}
          link={open.link}
          siteOrigin={siteOrigin}
          csrfToken={csrfToken}
          onClose={close}
          onDone={(name) => done(t(open.link === null ? 'link-added' : 'link-saved', { name }))}
        />
      ) : open?.kind === 'partner' ? (
        <CampaignPartnerDialog
          campaignId={campaign.id}
          partner={open.partner}
          codes={codes}
          csrfToken={csrfToken}
          onClose={close}
          onDone={(name) =>
            done(t(open.partner === null ? 'partner-added' : 'partner-saved', { name }))
          }
        />
      ) : open?.kind === 'remove-link' && open.link !== null ? (
        <RemoveLinkDialog
          link={open.link}
          csrfToken={csrfToken}
          onClose={close}
          onDone={(name) => done(t('removed', { name }))}
        />
      ) : open?.kind === 'remove-partner' && open.partner !== null ? (
        <RemovePartnerDialog
          partner={open.partner}
          csrfToken={csrfToken}
          onClose={close}
          onDone={(name) => done(t('removed', { name }))}
        />
      ) : null}
    </>
  );
}
