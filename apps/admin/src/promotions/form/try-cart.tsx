'use client';

import { Banner, Button, Card, DataList, Select, SwitchRow, TextField } from '@mondapac/ui';
import { ltr } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { numberFormat } from '../../shared/intl.ts';
import { MoneyField } from '../../wallet/money-field.tsx';
import { exampleAmount, formatMinor, parseAmount } from '../../wallet/money.ts';
import {
  PREVIEW_PATH,
  hasGroup,
  hasZones,
  isGift,
  isLimited,
  type FormOptions,
  type FormProblems,
  type PromotionForm,
  problemsFromApi,
} from './promotion-form.ts';

/** A product and a store that are in no promotion: what "not in the promotion" is sent as. */
const OTHER_PRODUCT = '01900000-0000-7000-8000-000000000001';
/** Stands for a product of the chosen categories, brands or collections (`insideProductIds`). */
const INSIDE_PRODUCT = '01900000-0000-7000-8000-000000000003';
const OTHER_STORE = '01900000-0000-7000-8000-000000000002';
const OTHER_ZONE = 'other-zone';

interface Share {
  readonly promotionId: string;
  readonly amountMinor: string;
  readonly sellerShareMinor: string;
  readonly platformShareMinor: string;
}
export interface TriedCart {
  readonly currency: string;
  readonly applied: readonly Share[];
  readonly totals: Readonly<
    Record<'goodsGrossMinor' | 'shippingGrossMinor' | 'payableMinor', string>
  >;
  readonly draft: {
    readonly promotionId: string;
    readonly limitedByCommission: boolean;
    readonly commissionRateBps: number;
  } | null;
}

type Problem = 'form' | 'network' | 'denied' | 'disabled' | 'generic';

/**
 * "Try a cart": the server prices a small cart as if the promotion on the page were live, before
 * it is saved. The result is dropped as soon as the promotion or the cart changes.
 */
export function TryCart({
  form,
  options,
  request,
  csrfToken,
  onProblems,
}: {
  readonly form: PromotionForm;
  readonly options: FormOptions;
  /** The promotion as the API takes it; null shows the form's problems instead. */
  readonly request: () => {
    readonly promotion: Record<string, unknown>;
    readonly promotionId?: string;
  } | null;
  readonly csrfToken: string;
  readonly onProblems: (problems: FormProblems) => void;
}) {
  const t = useTranslations('promotions.try');
  const locale = useLocale();
  const { currency } = options;
  const [price, setPrice] = useState(exampleAmount(currency));
  const [quantity, setQuantity] = useState('2');
  const [other, setOther] = useState('');
  const [delivery, setDelivery] = useState('');
  const [inZone, setInZone] = useState('yes');
  const [inGroup, setInGroup] = useState(true);
  const [giftIn, setGiftIn] = useState(true);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [result, setResult] = useState<{ readonly for: string; readonly cart: TriedCart } | null>(
    null,
  );
  const [problem, setProblem] = useState<{ readonly for: string; readonly kind: Problem } | null>(
    null,
  );

  const limited = isLimited(form);
  const gift = isGift(form.type);
  const byGoodsGroup = form.goods !== 'ALL' && form.goods !== 'PRODUCT';
  const insideProduct = byGoodsGroup
    ? INSIDE_PRODUCT
    : form.goods === 'PRODUCT'
      ? form.productIds[0]
      : undefined;
  const zones = hasZones(form) ? form.zones : [];
  const byGroup =
    hasGroup(form) || (form.type === 'CUSTOMER_GROUP' && form.segment === 'RETURNING_CUSTOMER');
  // What the answer belongs to: a later edit of the promotion or of the cart makes it old.
  const key = JSON.stringify([form, price, quantity, other, delivery, inZone, inGroup, giftIn]);
  const latest = useRef(key);
  latest.current = key;

  const minor = (text: string) => parseAmount(text, currency);
  const amountError = (text: string, required: boolean) => {
    if (text.trim() === '' && !required) return undefined;
    return minor(text).ok ? undefined : t('error.amount', { example: exampleAmount(currency) });
  };
  const errors = {
    price: amountError(price, true),
    quantity: /^[1-9][0-9]{0,3}$/u.test(quantity.trim()) ? undefined : t('error.quantity'),
    other: limited ? amountError(other, false) : undefined,
    // Without a fee there is no delivery to make cheaper.
    delivery:
      form.type === 'FREE_SHIPPING' && !minor(delivery).ok
        ? t('error.delivery', { example: exampleAmount(currency) })
        : amountError(delivery, false),
  };

  async function run() {
    if (inFlight.current) return;
    setChecked(true);
    if (Object.values(errors).some((error) => error !== undefined)) return;
    const body = request();
    if (body === null) {
      setProblem({ for: key, kind: 'form' });
      return;
    }
    const line = (id: string, unit: string, count: number, inside: boolean) => {
      const parsed = minor(unit);
      return {
        id,
        productId: (inside ? insideProduct : undefined) ?? OTHER_PRODUCT,
        sellerId: (inside ? form.sellerIds[0] : undefined) ?? OTHER_STORE,
        unitPriceMinor: parsed.ok ? parsed.minor : '0',
        quantity: count,
      };
    };
    const fee = minor(delivery);
    inFlight.current = true;
    setBusy(true);
    const answer = await callApi<TriedCart>(
      'POST',
      PREVIEW_PATH,
      {
        lines: [
          line('goods', price, Number(quantity), true),
          ...(gift && giftIn
            ? [
                {
                  // At the highest price it may have.
                  ...line('gift', form.amount, Number(form.giftUnits), true),
                  productId: form.giftProductId,
                },
              ]
            : []),
          ...(limited && other.trim() !== '' ? [line('other', other, 1, false)] : []),
        ],
        // The zone of the address travels with the delivery, so a promotion with zones always gets one.
        ...(fee.ok || zones.length > 0
          ? {
              shipping: [
                {
                  id: 'delivery',
                  sellerId: form.sellerIds[0] ?? OTHER_STORE,
                  zoneCode: (inZone === 'yes' ? zones[0] : undefined) ?? OTHER_ZONE,
                  amountMinor: fee.ok ? fee.minor : '0',
                },
              ],
            }
          : {}),
        ...(byGroup && inGroup
          ? {
              customer:
                form.segment === 'MANUAL_GROUP'
                  ? { memberOfGroupIds: [form.groupId] }
                  : { daysSinceLastOrder: Number(form.days) },
            }
          : {}),
        ...(byGoodsGroup ? { insideProductIds: [INSIDE_PRODUCT] } : {}),
        testMode: form.testMode,
        ...body,
      },
      csrfToken,
    );
    inFlight.current = false;
    setBusy(false);
    // The admin went on typing: the answer is for a promotion that is no longer on the page.
    if (latest.current !== key) return;
    if (answer.ok) {
      setProblem(null);
      setResult({ for: key, cart: answer.body });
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

  const cart = result?.for === key ? result.cart : null;
  const shownProblem = problem?.for === key ? problem.kind : null;
  const money = (value: string) => formatMinor(value, currency, locale);
  const minus = (value: string) => (value === '0' ? money('0') : ltr(`−${money(value)}`, locale));
  const draftId = cart?.draft?.promotionId;
  const applied = cart?.applied ?? [];
  const sum = (
    shares: readonly Share[],
    part: 'amountMinor' | 'sellerShareMinor' | 'platformShareMinor',
  ) => shares.reduce((total, share) => total + BigInt(share[part]), 0n).toString();
  const mine = sum(
    applied.filter((share) => share.promotionId === draftId),
    'amountMinor',
  );
  const others = sum(
    applied.filter((share) => share.promotionId !== draftId),
    'amountMinor',
  );
  // Goods and delivery together (the totals of the answer split only the goods).
  const platformPays = sum(applied, 'platformShareMinor');
  const sellersPay = sum(applied, 'sellerShareMinor');
  const shown = (error: string | undefined) => (checked ? error : undefined);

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
        <p className="text-sm text-fg-muted">{t('body')}</p>
        <div className="grid gap-4 @xs:grid-cols-2">
          <MoneyField
            label={t(limited ? 'price-in' : 'price', { currency })}
            value={price}
            error={shown(errors.price)}
            onChange={(event) => setPrice(event.target.value)}
          />
          <TextField
            label={t('quantity')}
            inputMode="numeric"
            autoComplete="off"
            value={quantity}
            error={shown(errors.quantity)}
            onChange={(event) => setQuantity(event.target.value)}
          />
          {limited ? (
            <MoneyField
              label={t('other', { currency })}
              value={other}
              error={shown(errors.other)}
              onChange={(event) => setOther(event.target.value)}
            />
          ) : null}
          <MoneyField
            label={t('delivery', { currency })}
            value={delivery}
            error={shown(errors.delivery)}
            onChange={(event) => setDelivery(event.target.value)}
          />
        </div>
        {zones.length > 0 ? (
          <Select
            label={t('zone')}
            value={inZone}
            options={[
              { value: 'yes', label: t('zone-in') },
              { value: 'no', label: t('zone-out') },
            ]}
            onChange={(event) => setInZone(event.target.value)}
          />
        ) : null}
        {gift ? (
          <SwitchRow label={t('gift-in')} checked={giftIn} onCheckedChange={setGiftIn} />
        ) : null}
        {byGroup ? (
          <SwitchRow label={t('in-group')} checked={inGroup} onCheckedChange={setInGroup} />
        ) : null}
        <div>
          <Button type="submit" variant="secondary" loading={busy}>
            {t('action')}
          </Button>
        </div>
      </form>
      <div aria-live="polite" className="flex flex-col gap-3">
        {shownProblem === null ? null : (
          <Banner tone={shownProblem === 'form' ? 'attention' : 'critical'}>
            {t(`problem.${shownProblem}`)}
          </Banner>
        )}
        {cart === null ? (
          result === null || shownProblem !== null ? null : (
            <p className="text-sm text-fg-muted">{t('old')}</p>
          )
        ) : (
          <>
            {mine === '0' ? <Banner tone="attention">{t('none')}</Banner> : null}
            <DataList
              variant="totals"
              missing=""
              rows={[
                { label: t('row.goods'), value: money(cart.totals.goodsGrossMinor) },
                ...(cart.totals.shippingGrossMinor === '0'
                  ? []
                  : [{ label: t('row.delivery'), value: money(cart.totals.shippingGrossMinor) }]),
                { label: t('row.mine'), value: minus(mine) },
                ...(others === '0' ? [] : [{ label: t('row.others'), value: minus(others) }]),
                {
                  label: t('row.pays'),
                  value: money(cart.totals.payableMinor),
                  emphasis: true,
                },
                { label: t('row.platform'), value: money(platformPays) },
                ...(sellersPay === '0'
                  ? []
                  : [{ label: t('row.sellers'), value: money(sellersPay) }]),
              ]}
            />
            {cart.draft?.limitedByCommission === true ? (
              <p className="text-sm text-fg-secondary">
                {t(gift ? 'commission-gift' : 'commission', {
                  rate: numberFormat(locale, {
                    style: 'percent',
                    maximumFractionDigits: 2,
                  }).format(cart.draft.commissionRateBps / 10_000),
                })}
              </p>
            ) : null}
          </>
        )}
      </div>
    </Card>
  );
}
