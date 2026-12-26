'use client';

import {
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  DataList,
  EmptyState,
  LinkButton,
  PageHeader,
  SuperTable,
  toast,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { PromotionStatusBadges } from '../promotions/promotion-labels.tsx';
import { promotionHref } from '../promotions/types.ts';
import { formatInstantInZone, shortInstantInZone } from '../shared/format.ts';
import { listText } from '../shared/intl.ts';
import { useServiceAreas } from '../shared/picker/service-area-picker-field.tsx';
import { formatMinor } from '../wallet/money.ts';
import { notReadyOf, type ReadableContent } from './campaign-content.ts';
import { CampaignContentCard } from './campaign-content-card.tsx';
import {
  CampaignConfirmDialog,
  CampaignPromotionsDialog,
  type CampaignStep,
} from './campaign-dialogs.tsx';
import { CampaignEmailsSection } from './campaign-emails.tsx';
import { CampaignLinksSection } from './campaign-links.tsx';
import { CampaignReportCard } from './campaign-report.tsx';
import { useCampaignReport } from './use-campaign-report.ts';
import { CampaignBudget, CampaignStateBadge, occasionText } from './campaign-labels.tsx';
import {
  CAMPAIGNS_HREF,
  campaignPath,
  canEditCampaign,
  duplicateCampaignHref,
  editCampaignHref,
  type CampaignDetail,
  type CampaignPart,
} from './types.ts';

export interface CampaignPageGates {
  /** Holds `marketing.campaign.manage`. */
  readonly manage: boolean;
  /** Holds `promotions.promotion.manage`: opens a promotion's page and chooses promotions. */
  readonly promotions: boolean;
  /** Reads the delivery zones by name. */
  readonly zones: boolean;
  /** Holds every key of the campaign's results. */
  readonly results: boolean;
  /** Which kinds of site content the admin may see and choose. */
  readonly content: ReadableContent;
}

/**
 * One campaign (marketing plan section 6, PR 4.1): its parts with what is not ready yet and why,
 * its budget, goal and time. Its site content is a card of its own (PR 4.2) and its links and
 * partner codes a section of their own (PR 4.3), and so are its emails (PR 5.3); what it brought and
 * cost comes first once it has started (PR 4.4).
 */
export function CampaignPage({
  initial,
  gates,
  csrfToken,
  siteOrigin = null,
  zone,
}: {
  readonly initial: CampaignDetail;
  readonly gates: CampaignPageGates;
  readonly csrfToken: string;
  /** The buyer site, for the whole address of a campaign link. */
  readonly siteOrigin?: string | null;
  /** The IANA zone the page shows its times in (ADR-0005). */
  readonly zone: string;
}) {
  const t = useTranslations('campaigns');
  const td = useTranslations('campaigns.detail');
  const tp = useTranslations('promotions');
  const locale = useLocale();
  const router = useRouter();
  const [campaign, setCampaign] = useState(initial);
  const [dialog, setDialog] = useState<CampaignStep | 'promotions' | null>(null);
  const [stale, setStale] = useState(false);
  const { state, offers, budgetLevel } = campaign;
  const { areaNameOf } = useServiceAreas(gates.zones && campaign.zones.length > 0);
  const report = useCampaignReport(campaign, gates.results);
  const at = (instant: string) => formatInstantInZone(instant, locale, zone);
  const live = state === 'SCHEDULED' || state === 'RUNNING';

  /** Reads the campaign again; when it cannot, the page says that what it shows may be old. */
  const refresh = async () => {
    const result = await callApi<CampaignDetail>('GET', campaignPath(campaign.id));
    if (!result.ok && result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setStale(!result.ok);
    if (result.ok) setCampaign(result.body);
  };
  const close = () => setDialog(null);
  const done = (step: CampaignStep | 'promotions' | 'content') => {
    close();
    toast.success(t(`done.${step}`, { name: campaign.name }));
    if (step === 'delete') router.push(CAMPAIGNS_HREF);
    else void refresh();
  };

  const columns: readonly SuperColumn<CampaignPart>[] = [
    {
      id: 'item',
      header: td('col.item'),
      primary: true,
      headClassName: 'min-w-44',
      cell: ({ promotionId, offer }) =>
        offer === null ? (
          <span className="text-fg-muted">{td('unknown')}</span>
        ) : (
          <span className="flex min-w-0 flex-col">
            <a
              href={promotionHref(promotionId)}
              className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline"
            >
              <bdi>{offer.name}</bdi>
            </a>
            <span className="text-sm wrap-anywhere text-fg-muted">
              {td('offer-line', {
                type: tp(`type.${offer.type}`),
                code: offer.code ?? 'none',
                funding: offer.funding,
                sellers: offer.joinedSellers,
              })}
            </span>
          </span>
        ),
    },
    {
      id: 'ready',
      header: td('col.ready'),
      headClassName: 'min-w-40',
      cell: ({ issues }) =>
        issues.length === 0 ? (
          <Badge tone="success">{td('ready')}</Badge>
        ) : (
          <span className="flex flex-col items-start gap-1">
            <Badge tone="attention">{td('not-ready')}</Badge>
            {issues.map((issue) => (
              <span key={issue} className="text-sm">
                {td(`issue.${issue}`)}
              </span>
            ))}
          </span>
        ),
    },
    {
      id: 'status',
      header: td('col.status'),
      cell: ({ offer }) =>
        offer === null ? (
          '—'
        ) : (
          <PromotionStatusBadges status={offer.status} pausedBy={null} testMode={offer.testMode} />
        ),
    },
    {
      id: 'runs',
      header: td('col.runs'),
      headClassName: 'min-w-40',
      cell: ({ offer }) =>
        offer === null
          ? '—'
          : offer.endsAt === null
            ? td('from', { from: shortInstantInZone(offer.startsAt, locale, zone, true) })
            : t('runs', {
                from: shortInstantInZone(offer.startsAt, locale, zone, true),
                to: shortInstantInZone(offer.endsAt, locale, zone, true),
              }),
    },
    {
      id: 'spent',
      header: td('col.spent'),
      numeric: true,
      cell: ({ countedMinor }) => formatMinor(countedMinor, campaign.currency, locale),
    },
  ];
  const canChoose =
    gates.manage && gates.promotions && canEditCampaign(state) && offers.state === 'read';
  const choose = canChoose ? (
    <Button variant="secondary" onClick={() => setDialog('promotions')}>
      {td('choose')}
    </Button>
  ) : null;
  const step = (kind: CampaignStep, variant: 'primary' | 'secondary') => (
    <Button variant={variant} onClick={() => setDialog(kind)}>
      {td(kind)}
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <BackLink href={CAMPAIGNS_HREF} label={td('back')} />
      <PageHeader
        title={campaign.name}
        badges={<CampaignStateBadge state={state} />}
        actions={
          gates.manage ? (
            <>
              {state === 'DRAFT' ? step('delete', 'secondary') : null}
              {state === 'SCHEDULED' ? step('unschedule', 'secondary') : null}
              {state === 'RUNNING' ? step('end', 'secondary') : null}
              <LinkButton variant="secondary" href={duplicateCampaignHref(campaign.id)}>
                {td('duplicate')}
              </LinkButton>
              {canEditCampaign(state) ? (
                <LinkButton variant="secondary" href={editCampaignHref(campaign.id)}>
                  {td('edit')}
                </LinkButton>
              ) : null}
              {state === 'DRAFT' ? step('schedule', 'primary') : null}
            </>
          ) : null
        }
      />
      {stale ? <Banner tone="attention">{td('stale')}</Banner> : null}
      {live && budgetLevel === 'USED_UP' ? (
        <Banner tone="attention" title={td('used-up.title')}>
          {td('used-up.body')}
        </Banner>
      ) : live && budgetLevel === 'NEAR' ? (
        <Banner tone="attention">{td('near')}</Banner>
      ) : null}
      {state !== 'ENDED' && offers.notReady !== null && offers.notReady > 0 ? (
        <Banner tone="attention">{td('parts-not-ready', { count: offers.notReady })}</Banner>
      ) : null}

      <CampaignReportCard read={report} goal={campaign.goal} at={at} />

      <Card title={td('parts')}>
        <p className="text-fg-muted">{td('parts-help')}</p>
        {offers.state === 'read' ? (
          <>
            {offers.items.length > 0 ? (
              <SuperTable
                caption={td('parts')}
                rows={offers.items}
                rowId={(part) => part.promotionId}
                rowName={(part) => part.offer?.name ?? td('unknown')}
                columns={columns}
              />
            ) : (
              <EmptyState
                size="compact"
                icon="tag"
                title={td('no-parts')}
                body={td('no-parts-help')}
                action={choose}
              />
            )}
            {offers.items.length > 0 && choose !== null ? <div>{choose}</div> : null}
          </>
        ) : (
          <Banner tone="info">{td(`offers-${offers.state}`, { count: offers.count })}</Banner>
        )}
      </Card>

      <CampaignLinksSection
        campaign={campaign}
        manage={gates.manage}
        csrfToken={csrfToken}
        siteOrigin={siteOrigin}
        report={typeof report.report === 'string' ? null : report.report}
      />

      <CampaignEmailsSection
        campaign={campaign}
        manage={gates.manage}
        csrfToken={csrfToken}
        zone={zone}
      />

      <CampaignContentCard
        campaign={campaign}
        manage={gates.manage}
        readable={gates.content}
        csrfToken={csrfToken}
        zone={zone}
        onDone={() => done('content')}
        onStale={() => void refresh()}
      />

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title={td('budget')}>
          <CampaignBudget campaign={campaign} />
          <p className="text-sm text-fg-muted">
            {campaign.spentCheckedAt === null
              ? td('budget-not-started')
              : td('budget-checked', { at: at(campaign.spentCheckedAt) })}
          </p>
        </Card>
        <Card title={td('about')}>
          <DataList
            missing={td('none')}
            rows={[
              { label: td('goal'), value: t(`goal.${campaign.goal}`) },
              { label: td('kind'), value: t(`kind.${campaign.kind}`) },
              { label: td('occasion'), value: occasionText(campaign) },
              ...(campaign.zones.length === 0
                ? []
                : [
                    {
                      label: td('zones'),
                      value: (
                        <span className="wrap-anywhere">
                          {listText(
                            campaign.zones.map((code) => areaNameOf(code) ?? code),
                            locale,
                          )}
                        </span>
                      ),
                    },
                  ]),
              { label: td('starts'), value: at(campaign.startsAt) },
              { label: td('ends'), value: at(campaign.endsAt) },
              { label: td('created'), value: at(campaign.createdAt) },
            ]}
          />
        </Card>
      </div>

      {dialog === null ? null : dialog === 'promotions' ? (
        <CampaignPromotionsDialog
          campaign={campaign}
          parts={offers.items}
          csrfToken={csrfToken}
          onClose={close}
          onStale={() => void refresh()}
          onDone={() => done('promotions')}
        />
      ) : (
        <CampaignConfirmDialog
          step={dialog}
          campaign={campaign}
          notReady={notReadyOf(campaign)}
          csrfToken={csrfToken}
          onClose={close}
          onStale={() => void refresh()}
          onDone={() => done(dialog)}
        />
      )}
    </div>
  );
}
