'use client';

import {
  Banner,
  Button,
  Card,
  DataList,
  LinkButton,
  LoadError,
  SidePanel,
  Spinner,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { dayInZone, formatInstantInZone, shortInstantInZone } from '../../shared/format.ts';
import type { PromotionProblem } from '../promotion-commands.ts';
import { PromotionConfirmDialog } from '../promotion-dialogs.tsx';
import { useOwnerName, useRuleWords } from '../promotion-labels.tsx';
import { goodsWords, ruleRows, ruleSentences } from '../promotion-rule.ts';
import type { RuleNameGates } from '../rule-name-gates.ts';
import { useRuleNames } from '../rule-names.ts';
import { canPause, goodsKindOf, promotionHref } from '../types.ts';
import { useReviewDecision } from './review-commands.ts';
import { RejectPromotionDialog } from './review-dialogs.tsx';
import { ReviewReasonLabel, ReviewStatusBadge, useRejectionLabel } from './review-labels.tsx';
import { reviewPath, targetOf, type ReviewDetail } from './types.ts';

/** The products named at first; the rest open with a button. */
const PRODUCTS_SHOWN = 10;

/** The names of the products open them with `products` (`catalog.product.view`). */
export interface ReviewPanelGates extends RuleNameGates {
  readonly sellers: boolean;
}

/**
 * One entry of the review queue beside the page it was opened from (marketing plan PR 0.5): why it
 * is there, what the discount does in plain words, its products, and what the seller did before;
 * with Approve, Reject… and, while buyers get the discount, Pause…. The decision is made on the
 * version shown here: when the seller changed the promotion meanwhile, nothing is decided and the
 * panel asks to read it again.
 */
export function PromotionReviewPanel({
  reviewId,
  csrfToken,
  zone,
  gates,
  onClose,
  onChanged,
}: {
  /** Null: closed. */
  readonly reviewId: string | null;
  readonly csrfToken: string;
  /** The IANA zone of the times (ADR-0005). */
  readonly zone: string;
  readonly gates: ReviewPanelGates;
  readonly onClose: () => void;
  /** A decision or a pause was made: the page behind reads its data again. */
  readonly onChanged: () => void;
}) {
  const t = useTranslations('promotions.review.panel');
  const [entry, setEntry] = useState<ReviewDetail | null>(null);
  const close = useCallback(() => {
    setEntry(null);
    onClose();
  }, [onClose]);
  return (
    <SidePanel
      open={reviewId !== null}
      onClose={close}
      title={t('title')}
      description={entry === null ? undefined : entry.promotion.name}
      closeLabel={t('close')}
    >
      {reviewId === null ? null : (
        <ReviewBody
          key={reviewId}
          reviewId={reviewId}
          entry={entry}
          onEntry={setEntry}
          csrfToken={csrfToken}
          zone={zone}
          gates={gates}
          onChanged={onChanged}
          onDecided={() => {
            close();
            onChanged();
          }}
        />
      )}
    </SidePanel>
  );
}

function ReviewBody({
  reviewId,
  entry,
  onEntry,
  csrfToken,
  zone,
  gates,
  onChanged,
  onDecided,
}: {
  readonly reviewId: string;
  readonly entry: ReviewDetail | null;
  readonly onEntry: (entry: ReviewDetail) => void;
  readonly csrfToken: string;
  readonly zone: string;
  readonly gates: ReviewPanelGates;
  readonly onChanged: () => void;
  readonly onDecided: () => void;
}) {
  const t = useTranslations('promotions.review');
  const tp = useTranslations('promotions.review.panel');
  const td = useTranslations('promotions.dialog');
  const tt = useTranslations('promotions.type');
  const tr = useTranslations('promotions.rule.label');
  const te = useTranslations('promotions.detail');
  const locale = useLocale();
  const wordsOf = useRuleWords();
  const names = useRuleNames(entry?.promotion ?? null, gates);
  const ownerName = useOwnerName();
  const rejectionLabel = useRejectionLabel();
  const command = useReviewDecision(csrfToken);
  const [load, setLoad] = useState<'loading' | 'ready' | 'gone' | 'failed'>('loading');
  const [dialog, setDialog] = useState<'reject' | 'pause' | null>(null);
  const [problem, setProblem] = useState<PromotionProblem | null>(null);
  const [allProducts, setAllProducts] = useState(false);
  const live = useRef(true);

  const read = useCallback(async () => {
    setLoad('loading');
    setProblem(null);
    const result = await callApi<ReviewDetail>('GET', reviewPath(reviewId));
    if (!live.current) return;
    if (result.ok) {
      onEntry(result.body);
      setLoad('ready');
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else setLoad(result.failure.status === 404 ? 'gone' : 'failed');
  }, [reviewId, onEntry]);
  useEffect(() => {
    live.current = true;
    void read();
    return () => {
      live.current = false;
    };
  }, [read]);

  if (load === 'gone') return <Banner tone="attention">{tp('gone')}</Banner>;
  if (load === 'failed') {
    return (
      <LoadError message={tp('failed')} retryLabel={tp('retry')} onRetry={() => void read()} />
    );
  }
  if (load === 'loading' || entry === null) {
    return (
      <p role="status" className="flex items-center gap-2 text-fg-muted">
        <Spinner />
        {tp('loading')}
      </p>
    );
  }

  const { review, promotion, displayStatus, seller, products, history } = entry;
  const target = targetOf(entry);
  const words = { ...wordsOf(promotion.currency), names };
  const terms = { ...promotion, seller };
  const open = review.status === 'OPEN';
  const instant = (at: string) => formatInstantInZone(at, locale, zone);
  const goods = goodsKindOf(promotion);
  const shown = allProducts ? products : products.slice(0, PRODUCTS_SHOWN);

  async function approve() {
    setProblem(null);
    const answer = await command.decide(target, { decision: 'APPROVE' });
    if (answer === null) {
      toast.success(t('done.approve', { name: promotion.name }));
      onDecided();
    } else if (answer !== 'signed-out' && answer !== 'busy') setProblem(answer);
  }

  const buttons = (
    <div className="flex flex-wrap gap-2">
      <Button
        loading={command.pending}
        disabled={problem === 'changed'}
        onClick={() => void approve()}
      >
        {tp('approve')}
      </Button>
      <Button
        variant="destructive"
        disabled={command.pending || problem === 'changed'}
        onClick={() => setDialog('reject')}
      >
        {tp('reject')}
      </Button>
      {canPause(displayStatus) ? (
        <Button
          variant="secondary"
          disabled={command.pending || problem === 'changed'}
          onClick={() => setDialog('pause')}
        >
          {te('pause')}
        </Button>
      ) : null}
    </div>
  );

  return (
    <div className="flex min-h-full flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="wrap-anywhere">
            {te('line', {
              type: tt(promotion.type),
              owner: ownerName(seller),
              code: promotion.code ?? 'none',
            })}
          </p>
          <a
            href={promotionHref(promotion.id)}
            className="self-start font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
          >
            {tp('open')}
          </a>
        </div>
        {open ? (
          <ReviewReasonLabel reason={review.reason} status={displayStatus} />
        ) : (
          <ReviewStatusBadge status={review.status} />
        )}
      </div>
      {open ? (
        <Banner tone={review.reason === 'POST_REVIEW' ? 'info' : 'attention'}>
          {tp(`why.${review.reason}`)}
        </Banner>
      ) : (
        <Banner tone={review.status === 'APPROVED' ? 'success' : 'critical'}>
          <span className="flex flex-col gap-1">
            <span>
              {tp(`decided.${review.status}`, {
                at: review.decidedAt === null ? '' : instant(review.decidedAt),
              })}
            </span>
            {review.rejection === null ? null : (
              <span className="whitespace-pre-line wrap-anywhere">
                {rejectionLabel(review.rejection.reason)}
                {review.rejection.note === null ? '' : `\n${review.rejection.note}`}
              </span>
            )}
          </span>
        </Banner>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title={te('rule')}>
          <div className="flex flex-col gap-1">
            {ruleSentences(terms, words).map((sentence, index) => (
              <p key={index} className="font-medium wrap-anywhere">
                {sentence}
              </p>
            ))}
          </div>
          <DataList
            missing={te('no-end')}
            rows={[
              ...ruleRows(terms, words).map((row) => ({
                label: tr(row.key),
                value: <span className="wrap-anywhere">{row.value}</span>,
              })),
              { label: te('starts'), value: instant(promotion.startsAt) },
              {
                label: te('ends'),
                value: promotion.endsAt === null ? null : instant(promotion.endsAt),
              },
            ]}
          />
        </Card>
        <div className="flex flex-col gap-4">
          <Card title={tp('products', { count: products.length })}>
            {products.length === 0 ? (
              <p className="text-fg-muted">
                {goods === null || goods === 'PRODUCT'
                  ? tp('products-all')
                  : goodsWords(terms, words)}
              </p>
            ) : (
              <>
                <ul className="flex flex-col gap-2">
                  {shown.map((product) => {
                    const name =
                      product.name ?? tp('product-unnamed', { id: product.id.slice(0, 8) });
                    return (
                      <li key={product.id} className="wrap-anywhere">
                        {gates.products ? (
                          <a
                            href={`/catalog/products/${encodeURIComponent(product.id)}/edit`}
                            className="text-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus"
                          >
                            {name}
                          </a>
                        ) : (
                          name
                        )}
                        {product.id === promotion.giftProductId ? (
                          <span className="text-fg-muted"> {tp('product-gift')}</span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                {products.length > shown.length ? (
                  <div>
                    <Button variant="secondary" onClick={() => setAllProducts(true)}>
                      {tp('products-more', { count: products.length })}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </Card>
          <Card title={tp('seller')}>
            <DataList
              missing={tp('unknown')}
              rows={[
                { label: tp('store'), value: ownerName(seller) },
                {
                  label: tp('sells-since'),
                  value:
                    entry.sellerActiveSince === null
                      ? null
                      : dayInZone(entry.sellerActiveSince, locale, zone),
                },
                { label: tp('approved-before'), value: String(history.approved) },
                { label: tp('rejected-before'), value: String(history.rejected) },
              ]}
            />
            {history.latest.length === 0 ? (
              <p className="text-sm text-fg-muted">{tp('history-none')}</p>
            ) : (
              <div className="flex flex-col gap-2">
                <h4 className="text-sm font-semibold">{tp('history')}</h4>
                <ul className="flex flex-col gap-2">
                  {history.latest.map((past) => (
                    <li key={`${past.promotionId}-${past.openedAt}`} className="flex flex-col">
                      <span className="flex flex-wrap items-center gap-2">
                        <a
                          href={promotionHref(past.promotionId)}
                          className="wrap-anywhere text-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus"
                        >
                          <bdi>{past.name}</bdi>
                        </a>
                        <ReviewStatusBadge status={past.status} />
                      </span>
                      <span className="text-sm text-fg-muted">
                        {shortInstantInZone(past.openedAt, locale, zone, true)}
                        {past.rejectionReason === null
                          ? ''
                          : ` · ${rejectionLabel(past.rejectionReason)}`}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {gates.sellers ? (
              <div>
                <LinkButton variant="secondary" href={`/sellers/${encodeURIComponent(seller.id)}`}>
                  {te('open-seller')}
                </LinkButton>
              </div>
            ) : null}
          </Card>
        </div>
      </div>
      {open ? (
        <div className="sticky -bottom-4 -mx-4 mt-auto -mb-4 flex flex-col gap-3 border-t border-line bg-surface px-4 py-3 sm:-mx-6 sm:px-6">
          {problem === 'changed' ? (
            <Banner tone="attention">
              <span className="flex flex-wrap items-center justify-between gap-3">
                <span>{tp('changed')}</span>
                <Button variant="secondary" onClick={() => void read()}>
                  {td('reload')}
                </Button>
              </span>
            </Banner>
          ) : problem === null ? null : (
            <Banner tone="critical">{td(`problem.${problem}`)}</Banner>
          )}
          {buttons}
        </div>
      ) : null}
      {dialog === 'reject' ? (
        <RejectPromotionDialog
          target={target}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onStale={() => {
            setDialog(null);
            setProblem('changed');
          }}
          onDone={() => {
            setDialog(null);
            toast.success(t('done.reject', { name: promotion.name }));
            onDecided();
          }}
        />
      ) : null}
      {dialog === 'pause' ? (
        <PromotionConfirmDialog
          kind="pause"
          promotion={{
            id: promotion.id,
            name: promotion.name,
            status: displayStatus,
            owner: 'seller',
          }}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onStale={() => void read()}
          onDone={() => {
            setDialog(null);
            toast.success(tp('paused', { name: promotion.name }));
            onChanged();
            // The entry stays open: it is read again on its new version.
            void read();
          }}
        />
      ) : null}
    </div>
  );
}
