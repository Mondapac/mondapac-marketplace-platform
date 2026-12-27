'use client';

import {
  Banner,
  Button,
  Card,
  DataList,
  SearchSelect,
  Select,
  TextField,
  type SearchSelectOption,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { commissionRows } from '../price/commission-rows.ts';
import { minorOf } from '../price/money.ts';
import { useCampaignWords } from './campaign-terms.tsx';
import { pricedUnitsOf, useCampaignOffers, type PricedUnit } from './own-units.ts';
import { PAYOUT_PREVIEW_PATH, type PayoutPreview, type SellerCampaign } from './types.ts';

type Problem = 'network' | 'denied' | 'disabled' | 'closed' | 'unavailable' | 'generic';

const BY_CODE: Readonly<Record<string, Problem>> = {
  network: 'network',
  'promotions.disabled': 'disabled',
  'promotions.not-found': 'closed',
  'promotions.unavailable': 'unavailable',
};
const problemOf = (failure: ApiFailure): Problem =>
  BY_CODE[failure.code] ?? (failure.status === 403 ? 'denied' : 'generic');

/** What the campaign promises on one unit at this price, before any of its limits. */
function promisedMinor({ reward }: SellerCampaign, priceMinor: string): bigint {
  const price = BigInt(priceMinor);
  if (reward.kind === 'PERCENT') return (price * BigInt(reward.bps ?? 0)) / 10_000n;
  const amount = BigInt(reward.amountMinor ?? '0');
  return amount < price ? amount : price;
}

/**
 * "You receive" of a campaign, before the store joins: the server prices one unit with this
 * campaign and takes the store's own commission off. With one of the store's products chosen the
 * tax rate is that product's own; with a typed price alone it is an estimate, and the card says so.
 */
export function PayoutSampleCard({
  campaign,
  timeZone,
  marketId,
  canPickProduct,
}: {
  readonly campaign: SellerCampaign;
  readonly timeZone: string | null;
  readonly marketId: string;
  /** Reading own Offers and their prices takes two keys; without them the price is typed. */
  readonly canPickProduct: boolean;
}) {
  const t = useTranslations('campaigns.sample');
  const { currency, eligible } = campaign;
  const { money, percent } = useCampaignWords(campaign, timeZone);
  const listed = eligible.scope === 'LISTED';
  const offers = useCampaignOffers(marketId, listed ? eligible.productIds : null);
  const [offer, setOffer] = useState<SearchSelectOption | null>(null);
  const [units, setUnits] = useState<readonly PricedUnit[]>([]);
  const [unitState, setUnitState] = useState<'ready' | 'loading' | 'failed' | 'none'>('ready');
  const [variantId, setVariantId] = useState<string | null>(null);
  const [price, setPrice] = useState('');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const picking = useRef(0);
  const [result, setResult] = useState<{
    readonly for: string;
    readonly sale: PayoutPreview;
  } | null>(null);
  const [problem, setProblem] = useState<{ readonly for: string; readonly kind: Problem } | null>(
    null,
  );
  // What an answer belongs to: another product, size, price or version of the terms makes it old.
  const key = JSON.stringify([offer?.value, variantId, price.trim(), campaign.updatedAt]);
  const latest = useRef(key);
  latest.current = key;
  const priceMinor = minorOf(price, currency);
  const pickable = canPickProduct && (!listed || eligible.productIds.length > 0);

  async function choose(next: SearchSelectOption | null) {
    const ticket = ++picking.current;
    setOffer(next);
    setUnits([]);
    setVariantId(null);
    if (next === null) {
      setUnitState('ready');
      return;
    }
    setPrice('');
    setUnitState('loading');
    const found = await pricedUnitsOf(next.value);
    if (ticket !== picking.current) return;
    const [first] = found ?? [];
    setUnits(found ?? []);
    setUnitState(found === null ? 'failed' : first === undefined ? 'none' : 'ready');
    if (first !== undefined) {
      setVariantId(first.variantId);
      setPrice(first.price);
    }
  }

  async function run() {
    if (inFlight.current || unitState === 'loading') return;
    setChecked(true);
    if (priceMinor === null) return;
    inFlight.current = true;
    setBusy(true);
    const query = new URLSearchParams({
      priceMinor,
      promotionId: campaign.id,
      ...(offer === null || variantId === null ? {} : { offerId: offer.value, variantId }),
    });
    const answer = await callApi<PayoutPreview>('GET', `${PAYOUT_PREVIEW_PATH}?${query}`);
    inFlight.current = false;
    setBusy(false);
    if (latest.current !== key) return;
    if (answer.ok) {
      setProblem(null);
      setResult({ for: key, sale: answer.body });
      return;
    }
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem({ for: key, kind: problemOf(answer.failure) });
  }

  const sale = result?.for === key ? result.sale : null;
  const shownProblem = problem?.for === key ? problem.kind : null;
  const minus = (minor: string) => (minor === '0' ? money('0') : `−${money(minor)}`);
  const smaller =
    sale !== null &&
    sale.discountMinor !== '0' &&
    BigInt(sale.discountMinor) < promisedMinor(campaign, sale.priceMinor);

  return (
    <Card title={t('title')}>
      <form
        noValidate
        className="@container flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <p className="text-sm text-fg-muted">{t(pickable ? 'body' : 'body-typed')}</p>
        {pickable ? (
          <SearchSelect
            alwaysSearch
            label={t('product')}
            placeholder={t('choose')}
            clearLabel={t('no-product')}
            options={offers.options}
            optionsFor={offers.answers}
            loading={offers.kind === 'loading'}
            loadError={offers.kind === 'failed' ? t('products-failed') : undefined}
            onRetry={() => void offers.search(offers.query)}
            onSearch={(text) => void offers.search(text)}
            labels={{
              search: t('search'),
              noResults: t('no-results'),
              loading: t('loading'),
              retry: t('retry'),
            }}
            value={offer}
            onChange={(next) => void choose(next)}
          />
        ) : null}
        <div className="grid gap-4 @xs:grid-cols-2">
          {units.length > 1 && variantId !== null ? (
            <Select
              label={t('size')}
              value={variantId}
              options={units.map((unit) => ({ value: unit.variantId, label: unit.label }))}
              onChange={(event) => {
                const unit = units.find((one) => one.variantId === event.target.value);
                if (unit === undefined) return;
                setVariantId(unit.variantId);
                setPrice(unit.price);
              }}
            />
          ) : null}
          <TextField
            label={t('price', { currency })}
            inputMode="decimal"
            dir="ltr"
            autoComplete="off"
            value={price}
            disabled={unitState === 'loading'}
            error={checked && priceMinor === null ? t('price-error') : undefined}
            onChange={(event) => setPrice(event.target.value)}
          />
        </div>
        {unitState === 'failed' || unitState === 'none' ? (
          <p className="text-sm text-fg-secondary">{t(`units-${unitState}`)}</p>
        ) : null}
        <div>
          <Button type="submit" variant="secondary" loading={busy}>
            {t('action')}
          </Button>
        </div>
      </form>
      <div aria-live="polite" className="flex flex-col gap-3">
        {shownProblem === null ? null : (
          <Banner tone="critical">{t(`problem.${shownProblem}`)}</Banner>
        )}
        {sale === null ? (
          result === null || shownProblem !== null ? null : (
            <p className="text-sm text-fg-muted">{t('old')}</p>
          )
        ) : (
          <>
            {sale.discountMinor === '0' ? <Banner tone="attention">{t('none')}</Banner> : null}
            <DataList
              variant="totals"
              missing=""
              rows={[
                { label: t('row.price'), value: money(sale.priceMinor) },
                { label: t('row.you-pay'), value: minus(sale.sellerFundedMinor) },
                ...commissionRows(sale).map((row) => ({
                  label: t(`row.${row.key}`, { rate: percent(row.rateBps) }),
                  value: minus(row.minor),
                })),
                {
                  label: t('row.receive'),
                  value: money(sale.sellerReceivesMinor),
                  emphasis: true,
                },
              ]}
            />
            <DataList
              variant="totals"
              missing=""
              rows={[
                { label: t('row.without'), value: money(sale.sellerReceivesWithoutMinor) },
                { label: t('row.buyer'), value: money(sale.shopperPaysMinor) },
                { label: t('row.mondapac-pays'), value: money(sale.platformFundedMinor) },
              ]}
            />
            {smaller ? <p className="text-sm text-fg-secondary">{t('smaller')}</p> : null}
            <p className="text-sm text-fg-muted">
              {t(sale.taxRateEstimated ? 'note-estimated' : 'note')}
            </p>
          </>
        )}
      </div>
    </Card>
  );
}
