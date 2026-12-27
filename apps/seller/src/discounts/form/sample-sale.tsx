'use client';

import { Banner, Button, Card, DataList, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { commissionRows } from '../../price/commission-rows.ts';
import { formatMinor, minorOf } from '../../price/money.ts';
import { numberFormat } from '../../shared/intl.ts';
import { DISCOUNTS_PREVIEW_PATH, type FormOptions } from '../types.ts';
import { isGift, problemsFromApi, type DiscountForm, type FormProblems } from './discount-form.ts';

/** `POST promotions/seller/preview`. */
export interface SampleSale {
  readonly currency: string;
  readonly goodsMinor: string;
  readonly discountMinor: string;
  readonly buyerPaysMinor: string;
  readonly commissionRateBps: number;
  readonly commissionMinor: string;
  readonly commissionTaxRateBps: number | null;
  readonly commissionTaxIncluded: boolean;
  readonly commissionTaxMinor: string;
  readonly sellerReceivesMinor: string;
  readonly taxRateEstimated: boolean;
  readonly approval: 'NEW_SELLER' | 'HIGH_DISCOUNT' | null;
  readonly heldUntilReviewed: boolean;
}

type Problem = 'form' | 'network' | 'denied' | 'disabled' | 'generic';

/** The units that earn the discount once: what the sample starts from until the seller types. */
function unitsOf(form: DiscountForm): string {
  const count = (text: string) => (/^[1-9]\d{0,2}$/.test(text.trim()) ? Number(text) : 0);
  if (form.type === 'BUY_X_GET_Y') return String(count(form.buyQty) + count(form.getQty) || 1);
  if (form.type === 'MULTI_BUY') return String(count(form.groupQty) || 1);
  return '1';
}

/**
 * "You receive": the server prices a small sale with the discount on the page as if it were live,
 * before it is saved, and takes the seller's own commission off (brief 0.6). The result is dropped
 * as soon as the discount or the sale changes.
 */
export function SampleSaleCard({
  form,
  options,
  request,
  nameOf,
  csrfToken,
  onProblems,
}: {
  readonly form: DiscountForm;
  readonly options: FormOptions;
  /** The discount as the API takes it; null shows the form's problems instead. */
  readonly request: () => Record<string, unknown> | null;
  /** A bundle has a price field for each of its products. */
  readonly nameOf: (productId: string) => string;
  readonly csrfToken: string;
  readonly onProblems: (problems: FormProblems) => void;
}) {
  const t = useTranslations('discounts.sample');
  const locale = useLocale();
  const { currency } = options;
  const bundle = form.type === 'BUNDLE';
  const gift = isGift(form.type);
  const [typedPrice, setPrice] = useState<string | null>(null);
  const [typedQuantity, setQuantity] = useState<string | null>(null);
  const [itemPrices, setItemPrices] = useState<Readonly<Record<string, string>>>({});
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [result, setResult] = useState<{ readonly for: string; readonly sale: SampleSale } | null>(
    null,
  );
  const [problem, setProblem] = useState<{ readonly for: string; readonly kind: Problem } | null>(
    null,
  );

  const quantity = typedQuantity ?? unitsOf(form);
  // The smallest sale that earns the gift, until the seller types another.
  const price = typedPrice ?? (gift ? form.minSpend : '');
  // What the answer belongs to: a later edit of the discount or of the sale makes it old.
  const key = JSON.stringify([form, price, quantity, itemPrices]);
  const latest = useRef(key);
  latest.current = key;

  const priceError = (text: string) =>
    minorOf(text, currency) === null ? t('error.price') : undefined;
  const errors = {
    price: bundle ? undefined : priceError(price),
    quantity:
      bundle || /^([1-9]\d{0,2}|1000)$/.test(quantity.trim()) ? undefined : t('error.quantity'),
    items: form.bundle.map((item) =>
      bundle ? priceError(itemPrices[item.productId] ?? '') : undefined,
    ),
  };
  const shown = (error: string | undefined) => (checked ? error : undefined);

  async function run() {
    if (inFlight.current) return;
    setChecked(true);
    if ([errors.price, errors.quantity, ...errors.items].some((error) => error !== undefined)) {
      return;
    }
    const promotion = request();
    if (promotion === null) {
      setProblem({ for: key, kind: 'form' });
      return;
    }
    inFlight.current = true;
    setBusy(true);
    const answer = await callApi<SampleSale>(
      'POST',
      DISCOUNTS_PREVIEW_PATH,
      {
        promotion,
        lines: bundle
          ? form.bundle.map((item) => ({
              productId: item.productId,
              unitPriceMinor: minorOf(itemPrices[item.productId] ?? '', currency),
              quantity: Number(item.quantity),
            }))
          : [
              { unitPriceMinor: minorOf(price, currency), quantity: Number(quantity) },
              ...(gift
                ? [
                    {
                      productId: form.giftProductId,
                      unitPriceMinor: minorOf(form.amount, currency),
                      quantity: Number(form.getQty),
                    },
                  ]
                : []),
            ],
      },
      csrfToken,
    );
    inFlight.current = false;
    setBusy(false);
    // The seller went on typing: the answer is for a discount that is no longer on the page.
    if (latest.current !== key) return;
    if (answer.ok) {
      setProblem(null);
      setResult({ for: key, sale: answer.body });
      return;
    }
    const { failure } = answer;
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (failure.code === 'validation.failed') {
      onProblems(problemsFromApi(failure.details?.fields ?? [], form.kind).problems);
    }
    setProblem({
      for: key,
      kind:
        failure.code === 'validation.failed'
          ? 'form'
          : failure.code === 'network'
            ? 'network'
            : failure.code === 'promotions.disabled'
              ? 'disabled'
              : failure.status === 403
                ? 'denied'
                : 'generic',
    });
  }

  const sale = result?.for === key ? result.sale : null;
  const shownProblem = problem?.for === key ? problem.kind : null;
  const money = (minor: string) => formatMinor(minor, currency, locale);
  const minus = (minor: string) => (minor === '0' ? money('0') : `−${money(minor)}`);
  const percent = (bps: number) =>
    numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(bps / 10_000);
  const amountField = { inputMode: 'decimal', dir: 'ltr', autoComplete: 'off' } as const;

  return (
    <Card title={t('title')}>
      {bundle && form.bundle.length < 2 ? (
        <p className="text-sm text-fg-muted">{t('choose-first')}</p>
      ) : (
        <form
          noValidate
          className="@container flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run();
          }}
        >
          <p className="text-sm text-fg-muted">
            {t(bundle ? 'body-bundle' : gift ? 'body-gift' : 'body')}
          </p>
          <div className="grid gap-4 @xs:grid-cols-2">
            {bundle ? (
              form.bundle.map((item, index) => (
                <TextField
                  key={item.productId}
                  {...amountField}
                  label={t('price-of', { name: nameOf(item.productId), currency })}
                  value={itemPrices[item.productId] ?? ''}
                  error={shown(errors.items[index])}
                  onChange={(event) =>
                    setItemPrices({ ...itemPrices, [item.productId]: event.target.value })
                  }
                />
              ))
            ) : (
              <>
                <TextField
                  {...amountField}
                  label={t(gift ? 'price-gift' : 'price', { currency })}
                  value={price}
                  error={shown(errors.price)}
                  onChange={(event) => setPrice(event.target.value)}
                />
                {gift ? null : (
                  <TextField
                    label={t('quantity')}
                    inputMode="numeric"
                    autoComplete="off"
                    value={quantity}
                    error={shown(errors.quantity)}
                    onChange={(event) => setQuantity(event.target.value)}
                  />
                )}
              </>
            )}
          </div>
          <div>
            <Button type="submit" variant="secondary" loading={busy}>
              {t('action')}
            </Button>
          </div>
        </form>
      )}
      <div aria-live="polite" className="flex flex-col gap-3">
        {shownProblem === null ? null : (
          <Banner tone={shownProblem === 'form' ? 'attention' : 'critical'}>
            {t(`problem.${shownProblem}`)}
          </Banner>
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
                { label: t('row.goods'), value: money(sale.goodsMinor) },
                { label: t('row.discount'), value: minus(sale.discountMinor) },
                { label: t('row.buyer'), value: money(sale.buyerPaysMinor) },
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
            {sale.heldUntilReviewed ? (
              <p className="text-sm text-fg-secondary">
                {t('held', { percent: percent(options.approvalAboveBps) })}
              </p>
            ) : null}
            <p className="text-sm text-fg-muted">
              {t(sale.taxRateEstimated ? 'note-estimated' : 'note')}
            </p>
          </>
        )}
      </div>
    </Card>
  );
}
