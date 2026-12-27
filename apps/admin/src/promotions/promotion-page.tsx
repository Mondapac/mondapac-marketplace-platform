'use client';

import {
  BackLink,
  Banner,
  Button,
  Card,
  DataList,
  LinkButton,
  PageHeader,
  Tabs,
  tabIdOf,
  toast,
  weeklyHoursText,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useWeeklyHoursWords } from './hours-words.ts';
import { BUYER_REFERRAL_HREF } from '../referrals/types.ts';
import { formatDay } from '../catalog/product-form/certificate-types.ts';
import { formatInstantInZone } from '../shared/format.ts';
import { numberFormat } from '../shared/intl.ts';
import { formatMinor, isMore } from '../wallet/money.ts';
import { canDuplicate, canEdit } from './form/promotion-form.ts';
import { PromotionActivity } from './promotion-activity.tsx';
import { PromotionBudgetDialog, PromotionConfirmDialog } from './promotion-dialogs.tsx';
import { BudgetBar, PromotionStatusBadges, useOwnerName } from './promotion-labels.tsx';
import type { RuleNameGates } from './rule-name-gates.ts';
import { useRuleNames } from './rule-names.ts';
import { ruleRows, ruleSentences, type RuleWords } from './promotion-rule.ts';
import { PromotionCodes, PromotionCredits, PromotionSellers } from './promotion-tabs.tsx';
import { useRejectionLabel } from './review/review-labels.tsx';
import { PromotionReviewPanel } from './review/review-panel.tsx';
import {
  PROMOTIONS_HREF,
  canChangeBudget,
  canPause,
  canResume,
  isReferralReward,
  duplicatePromotionHref,
  editPromotionHref,
  isPointsReward,
  promotionPath,
  type PromotionDetail,
} from './types.ts';

export type PromotionTab = 'overview' | 'codes' | 'credits' | 'sellers' | 'activity';
/** The one panel the tab row switches (ARIA tabs). */
const PANEL_ID = 'promotion-tab-panel';

/** The tabs of a type: codes, credits and sellers only where the type has them. */
export function promotionTabs(
  promotion: Pick<PromotionDetail, 'type' | 'budgetMinor'>,
): readonly PromotionTab[] {
  return [
    'overview',
    ...(promotion.type === 'BATCH_CODE' && !isPointsReward(promotion.type, promotion.budgetMinor)
      ? (['codes'] as const)
      : []),
    ...(promotion.type === 'REFERRAL' || promotion.type === 'CASHBACK'
      ? (['credits'] as const)
      : []),
    ...(promotion.type === 'CO_FUNDED_CAMPAIGN' ? (['sellers'] as const) : []),
    'activity',
  ];
}

export interface PromotionPageGates extends RuleNameGates {
  readonly sellers: boolean;
  readonly orders: boolean;
  /** Decides on a promotion above the limit for one buyer (`promotions.gift-coupon.approve`). */
  readonly approve: boolean;
}

/**
 * One promotion for a manager (marketing plan PR 0.3): what it does in plain words, how often it
 * was used and who paid, its budget with the warning near its end, its dates, and tabs for its
 * codes, credits, sellers and history. Edit, Duplicate, Pause, Resume and Change budget… are here,
 * and Review… while a seller's promotion waits for a decision (PR 0.5).
 */
export function PromotionPage({
  initial,
  initialTab,
  gates,
  csrfToken,
  zone,
}: {
  readonly initial: PromotionDetail;
  readonly initialTab: string | undefined;
  readonly gates: PromotionPageGates;
  readonly csrfToken: string;
  /** The IANA zone the page shows its times in (ADR-0005). */
  readonly zone: string;
}) {
  const t = useTranslations('promotions');
  const td = useTranslations('promotions.detail');
  const tr = useTranslations('promotions.rule');
  const locale = useLocale();
  const ownerName = useOwnerName();
  const rejectionLabel = useRejectionLabel();
  const [promotion, setPromotion] = useState(initial);
  const tabs = promotionTabs(promotion);
  const [tab, setTab] = useState<PromotionTab>(
    tabs.find((candidate) => candidate === initialTab) ?? 'overview',
  );
  const [dialog, setDialog] = useState<
    'pause' | 'resume' | 'budget' | 'review' | 'approve' | 'decline' | null
  >(null);
  const [version, setVersion] = useState(0);
  const [stale, setStale] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const {
    currency,
    displayStatus,
    budgetMinor,
    budgetUse,
    usage,
    seller,
    openReviewId,
    openApproval,
    rejection,
  } = promotion;
  const reward = isReferralReward(promotion.type, budgetMinor);
  const pointsReward = isPointsReward(promotion.type, budgetMinor);
  const money = (minor: string) => formatMinor(minor, currency, locale);
  const percent = (bps: number) =>
    numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(bps / 10_000);
  const raisedBudget =
    openApproval === null || openApproval.raisedBudgetMinor === null
      ? null
      : money(openApproval.raisedBudgetMinor);
  const names = useRuleNames(promotion, gates);
  const hoursWords = useWeeklyHoursWords();
  const words: RuleWords = {
    names,
    locale,
    t: (key, values) => tr(key, values),
    money,
    percent,
    hours: (hours) => weeklyHoursText(hours, locale, hoursWords),
    day: (date) => formatDay(date, locale),
  };

  const select = (next: string) => {
    const chosen = tabs.find((candidate) => candidate === next) ?? 'overview';
    setTab(chosen);
    const url = new URL(window.location.href);
    if (chosen === 'overview') url.searchParams.delete('tab');
    else url.searchParams.set('tab', chosen);
    window.history.replaceState(null, '', url);
  };

  /** Reads the promotion again; when it cannot, the page says that what it shows may be old. */
  const refresh = async () => {
    const result = await callApi<PromotionDetail>('GET', promotionPath(promotion.id));
    if (!result.ok && result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setStale(!result.ok);
    if (result.ok) setPromotion(result.body);
    setVersion((value) => value + 1);
  };
  const done = (kind: 'pause' | 'resume' | 'budget' | 'budget-waits' | 'approve' | 'decline') => {
    setDialog(null);
    // The banner with the buttons goes away.
    if (kind === 'approve' || kind === 'decline') heading.current?.focus();
    toast.success(t(`done.${kind}`, { name: promotion.name }));
    void refresh();
  };
  const close = () => setDialog(null);
  const target = {
    id: promotion.id,
    name: promotion.name,
    status: displayStatus,
    owner: seller === null ? ('platform' as const) : ('seller' as const),
  };

  const overview = (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card title={td('rule')}>
        <div className="flex flex-col gap-1">
          {ruleSentences(promotion, words).map((sentence, index) => (
            <p key={index} className="font-medium wrap-anywhere">
              {sentence}
            </p>
          ))}
        </div>
        <DataList
          missing=""
          rows={ruleRows(promotion, words).map((row) => ({
            label: tr(`label.${row.key}`),
            value: <bdi className="wrap-anywhere">{row.value}</bdi>,
          }))}
        />
      </Card>
      <div className="flex flex-col gap-4">
        <Card title={td('usage')}>
          <DataList
            variant="totals"
            missing=""
            rows={[
              { label: td('orders'), value: numberFormat(locale, {}).format(usage.usesCount) },
              { label: td('paid-platform'), value: money(usage.platformShareMinor) },
              { label: td('paid-sellers'), value: money(usage.sellerShareMinor) },
              { label: td('given'), value: money(usage.spentMinor), emphasis: true },
            ]}
          />
        </Card>
        <Card title={td('budget')}>
          {budgetMinor === null || budgetUse === null ? (
            <p className="text-fg-muted">{td('budget-none')}</p>
          ) : (
            <BudgetBar
              name={promotion.name}
              currency={currency}
              budgetMinor={budgetMinor}
              spentMinor={usage.spentMinor}
              use={budgetUse}
            />
          )}
          {canChangeBudget(displayStatus, seller) && !reward && !pointsReward ? (
            <div>
              <Button variant="secondary" onClick={() => setDialog('budget')}>
                {td('change-budget')}
              </Button>
            </div>
          ) : seller === null ? null : (
            <p className="text-sm text-fg-muted">{td('budget-seller')}</p>
          )}
        </Card>
        <Card title={td('schedule')}>
          <DataList
            missing={td('no-end')}
            rows={[
              { label: td('starts'), value: formatInstantInZone(promotion.startsAt, locale, zone) },
              {
                label: td('ends'),
                value:
                  promotion.endsAt === null
                    ? null
                    : formatInstantInZone(promotion.endsAt, locale, zone),
              },
              {
                label: td('created'),
                value: formatInstantInZone(promotion.createdAt, locale, zone),
              },
            ]}
          />
        </Card>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <BackLink href={PROMOTIONS_HREF} label={td('back')} />
      <PageHeader
        headingRef={heading}
        title={promotion.name}
        badges={
          <PromotionStatusBadges
            status={displayStatus}
            pausedBy={promotion.pausedBy}
            testMode={promotion.testMode}
          />
        }
        actions={
          <>
            {seller !== null && gates.sellers ? (
              <LinkButton variant="secondary" href={`/sellers/${encodeURIComponent(seller.id)}`}>
                {td('open-seller')}
              </LinkButton>
            ) : null}
            {canDuplicate(promotion) && !pointsReward ? (
              <LinkButton variant="secondary" href={duplicatePromotionHref(promotion.id)}>
                {td('duplicate')}
              </LinkButton>
            ) : null}
            {canEdit({ ...promotion, status: displayStatus }) && !pointsReward ? (
              <LinkButton variant="secondary" href={editPromotionHref(promotion.id)}>
                {td('edit')}
              </LinkButton>
            ) : null}
            {canPause(displayStatus) && !reward ? (
              <Button variant="secondary" onClick={() => setDialog('pause')}>
                {td('pause')}
              </Button>
            ) : null}
            {canResume(displayStatus) && promotion.type !== 'REFERRAL' ? (
              <Button onClick={() => setDialog('resume')}>{td('resume')}</Button>
            ) : null}
            {openReviewId === null ? null : (
              <Button onClick={() => setDialog('review')}>{td('review')}</Button>
            )}
          </>
        }
      />
      <p className="wrap-anywhere text-fg-muted">
        {td('line', {
          type: t(`type.${promotion.type}`),
          owner: ownerName(seller),
          code: promotion.code ?? 'none',
        })}
      </p>
      {reward ? (
        <Banner tone="info">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{td('referral-reward')}</span>
            <LinkButton variant="secondary" href={BUYER_REFERRAL_HREF}>
              {td('open-referral')}
            </LinkButton>
          </div>
        </Banner>
      ) : null}
      {pointsReward ? <Banner tone="info">{td('points-reward')}</Banner> : null}
      {stale ? <Banner tone="attention">{td('stale')}</Banner> : null}
      {openApproval === null ? null : (
        <Banner
          tone="attention"
          title={td(raisedBudget === null ? 'approval.title' : 'approval.title-budget')}
        >
          <div className="flex flex-col gap-3">
            <p className="wrap-anywhere">
              {isMore(openApproval.worthMinor, openApproval.limitMinor)
                ? td('approval.why', {
                    worth: money(openApproval.worthMinor),
                    limit: money(openApproval.limitMinor),
                  })
                : td('approval.why-together', {
                    worth: money(openApproval.togetherMinor),
                    limit: money(openApproval.togetherLimitMinor),
                  })}{' '}
              {raisedBudget === null || budgetMinor === null
                ? td('approval.until')
                : td('approval.until-budget', {
                    budget: money(budgetMinor),
                    raised: raisedBudget,
                  })}{' '}
              {td(raisedBudget === null ? 'approval.asked' : 'approval.asked-budget', {
                who: openApproval.requestedByLabel ?? td('approval.unnamed'),
                when: formatInstantInZone(openApproval.requestedAt, locale, zone),
              })}
            </p>
            {openApproval.isOwnRequest ? (
              <p>{td(raisedBudget === null ? 'approval.own' : 'approval.own-budget')}</p>
            ) : gates.approve ? (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setDialog('approve')}>{td('approval.approve')}</Button>
                <Button variant="destructive" onClick={() => setDialog('decline')}>
                  {td('approval.decline')}
                </Button>
              </div>
            ) : (
              <p>{td('approval.no-permission')}</p>
            )}
          </div>
        </Banner>
      )}
      {rejection === null ? null : (
        <Banner
          tone="critical"
          title={td('rejected', { reason: rejectionLabel(rejection.reason) })}
        >
          {rejection.note === null ? (
            td('rejected-no-note')
          ) : (
            <span className="whitespace-pre-line wrap-anywhere">
              {td('rejected-note', { note: rejection.note })}
            </span>
          )}
        </Banner>
      )}
      {displayStatus === 'REJECTED' && seller === null ? (
        <Banner tone="critical" title={td('approval.declined-title')}>
          {td('approval.declined')}
        </Banner>
      ) : null}
      {promotion.testMode ? <Banner tone="info">{td('test-mode')}</Banner> : null}
      {displayStatus === 'BUDGET_USED_UP' ? (
        <Banner tone="attention">{td('budget-gone')}</Banner>
      ) : budgetUse?.level === 'warning' &&
        displayStatus !== 'ENDED' &&
        displayStatus !== 'PENDING_APPROVAL' ? (
        <Banner tone="attention">
          {td('budget-warning', { percent: percent(budgetUse.percent * 100) })}
        </Banner>
      ) : null}
      <Tabs
        label={td('tabs')}
        items={tabs.map((id) => ({ id, label: td(`tab.${id}`), help: td(`tab.${id}`) }))}
        activeId={tab}
        onSelect={select}
        panelId={PANEL_ID}
      />
      <div
        id={PANEL_ID}
        role="tabpanel"
        tabIndex={0}
        aria-labelledby={tabIdOf(PANEL_ID, tab)}
        className="focus-visible:outline-2 focus-visible:outline-focus"
      >
        {tab === 'overview' ? overview : null}
        {tab === 'codes' ? (
          <PromotionCodes
            promotion={promotion}
            version={version}
            closed={displayStatus === 'REJECTED' || displayStatus === 'ENDED'}
            csrfToken={csrfToken}
            onMade={() => setVersion((value) => value + 1)}
          />
        ) : null}
        {tab === 'credits' ? (
          <PromotionCredits
            id={promotion.id}
            version={version}
            zone={zone}
            canOpenCustomers={gates.customers}
            canOpenOrders={gates.orders}
          />
        ) : null}
        {tab === 'sellers' ? (
          <PromotionSellers
            id={promotion.id}
            version={version}
            zone={zone}
            csrfToken={csrfToken}
            canOpenSellers={gates.sellers}
          />
        ) : null}
        {tab === 'activity' ? (
          <PromotionActivity id={promotion.id} zone={zone} version={version} />
        ) : null}
      </div>
      {dialog === 'budget' ? (
        <PromotionBudgetDialog
          promotion={{
            id: promotion.id,
            name: promotion.name,
            currency,
            budgetMinor,
            spentMinor: usage.spentMinor,
            shared: promotion.funding === 'CO_FUNDED',
          }}
          csrfToken={csrfToken}
          onClose={close}
          onStale={() => void refresh()}
          onDone={(waits) => done(waits ? 'budget-waits' : 'budget')}
        />
      ) : dialog === null || dialog === 'review' ? null : (
        <PromotionConfirmDialog
          kind={dialog}
          promotion={target}
          approvalId={openApproval?.id}
          raisedBudget={raisedBudget}
          csrfToken={csrfToken}
          onClose={close}
          onStale={() => void refresh()}
          onDone={() => done(dialog)}
        />
      )}
      <PromotionReviewPanel
        reviewId={dialog === 'review' ? openReviewId : null}
        csrfToken={csrfToken}
        zone={zone}
        gates={gates}
        onClose={close}
        onChanged={() => void refresh()}
      />
    </div>
  );
}
