'use client';

import {
  Banner,
  Button,
  Card,
  DataList,
  EmptyState,
  LoadError,
  RadioGroup,
  Select,
  SkeletonRows,
  SwitchRow,
  toast,
  useUnsavedChangesGuard,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { ProductField } from '../discounts/form/product-field.tsx';
import { exponentOf, formatMinor } from '../price/money.ts';
import { costOf, MAX_POINTS_PRODUCTS, SHOP_POINTS_PATH, type OwnShopPoints } from './types.ts';

/** The sale of the example, in whole units of the currency. */
const SAMPLE_GOODS = 80;

interface Draft {
  readonly on: boolean;
  readonly perMajor: number;
  readonly chosen: boolean;
  readonly productIds: readonly string[];
}

const draftOf = ({ terms }: OwnShopPoints): Draft => ({
  on: (terms?.perMajor ?? 0) > 0,
  perMajor: Math.max(1, terms?.perMajor ?? 1),
  chosen: (terms?.productIds ?? null) !== null,
  productIds: terms?.productIds ?? [],
});

const same = (a: Draft, b: Draft): boolean =>
  a.on === b.on &&
  (!a.on ||
    (a.perMajor === b.perMajor &&
      a.chosen === b.chosen &&
      (!a.chosen || [...a.productIds].sort().join() === [...b.productIds].sort().join())));

type Problem = 'changed' | 'closed' | 'check' | 'denied' | 'generic';
const PROBLEMS: Readonly<Record<string, Problem>> = {
  'loyalty.shop-points-changed': 'changed',
  'loyalty.shop-points-closed': 'closed',
  'validation.failed': 'check',
};

/**
 * Marketing, Extra points (marketing plan PR 6.8): how many points the shop adds for buyers on its own
 * goods, on which products, and what they cost it. The price is the one of the day it saves; a later
 * price of Mondapac reaches the shop only when it saves again, so both are on the page.
 */
export function ExtraPoints({
  marketId,
  seesProducts,
  csrfToken,
}: {
  readonly marketId: string;
  readonly seesProducts: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('extra-points');
  const tl = useTranslations('load');
  const [own, setOwn] = useState<OwnShopPoints | null>(null);
  const [state, setState] = useState<'ready' | 'failed' | 'denied'>('ready');

  const load = useCallback(async () => {
    setState('ready');
    const result = await callApi<OwnShopPoints>('GET', SHOP_POINTS_PATH);
    if (result.ok) setOwn(result.body);
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    else setState(result.failure.status === 403 ? 'denied' : 'failed');
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (state === 'denied') {
    return (
      <EmptyState size="page" icon="lock" title={t('no-access.title')} body={t('no-access.body')} />
    );
  }
  if (state === 'failed') {
    return <LoadError message={t('failed')} retryLabel={tl('retry')} onRetry={() => void load()} />;
  }
  if (own === null) return <SkeletonRows label={t('loading')} rows={4} />;
  return (
    <Terms
      // A save or a reload starts the form again from what is saved.
      key={`${own.terms?.version ?? 0}/${own.price.version}/${own.open}`}
      own={own}
      marketId={marketId}
      seesProducts={seesProducts}
      csrfToken={csrfToken}
      onReload={load}
    />
  );
}

function Terms({
  own,
  marketId,
  seesProducts,
  csrfToken,
  onReload,
}: {
  readonly own: OwnShopPoints;
  readonly marketId: string;
  readonly seesProducts: boolean;
  readonly csrfToken: string;
  readonly onReload: () => Promise<void>;
}) {
  const t = useTranslations('extra-points');
  const ts = useTranslations('settings.leave');
  const locale = useLocale();
  const { terms, price, maxPerMajor } = own;
  const { currency } = price;
  const saved = draftOf(own);
  const [draft, setDraft] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [noProduct, setNoProduct] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const change = (part: Partial<Draft>) => {
    setDraft((now) => ({ ...now, ...part }));
    setNoProduct(false);
    setProblem(null);
  };
  const money = (minor: string) => formatMinor(minor, currency, locale);
  const major = (amount: number) =>
    formatMinor(`${amount}${'0'.repeat(exponentOf(currency))}`, currency, locale);

  const dirty = !same(draft, saved);
  // Saving again with nothing else changed is how a shop takes the price of today.
  const oldPrice =
    own.open && saved.on && terms !== null && terms.pricePer100Minor !== price.pricePer100Minor;
  const guard = useUnsavedChangesGuard(
    dirty && !saving,
    {
      title: ts('title'),
      message: (info) => ts('message', { count: info.count, page: info.page }),
      stay: ts('stay'),
      leave: ts('leave'),
    },
    { count: 1, page: t('title') },
  );

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (draft.on && draft.chosen && draft.productIds.length === 0) {
      setNoProduct(true);
      return;
    }
    setSaving(true);
    setProblem(null);
    const result = await callApi<unknown>(
      'PUT',
      SHOP_POINTS_PATH,
      {
        perMajor: draft.on ? draft.perMajor : 0,
        productIds: draft.on && draft.chosen ? draft.productIds : null,
        pricePer100Minor: Number(price.pricePer100Minor),
        expectedVersion: terms?.version ?? 0,
      },
      csrfToken,
    );
    setSaving(false);
    if (result.ok) {
      toast.success(t(draft.on ? 'saved' : 'saved-off'));
      await onReload();
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else {
      setProblem(
        PROBLEMS[result.failure.code] ?? (result.failure.status === 403 ? 'denied' : 'generic'),
      );
    }
  }

  const kept = saved.on && terms !== null && !dirty;
  const agreed = !kept ? price.pricePer100Minor : terms.pricePer100Minor;
  const cost = costOf(SAMPLE_GOODS, draft.perMajor, agreed, own.taxRateBps ?? 0);
  return (
    <form
      className="flex max-w-(--mp-size-form-max) flex-col gap-4"
      noValidate
      onSubmit={(event) => void save(event)}
    >
      {guard.dialog}
      {own.open ? null : <Banner tone="info">{t('closed')}</Banner>}
      {problem === null ? null : (
        <Banner tone="critical">
          <div className="flex flex-col items-start gap-2">
            {t(`problem.${problem}`)}
            {problem === 'changed' || problem === 'closed' ? (
              <Button type="button" variant="secondary" size="sm" onClick={() => void onReload()}>
                {t('reload')}
              </Button>
            ) : null}
          </div>
        </Banner>
      )}
      <Card title={t('give.title')}>
        <SwitchRow
          label={t('give.on')}
          help={t('give.on-help')}
          checked={draft.on}
          changed={draft.on !== saved.on}
          disabled={saving || (!own.open && !draft.on)}
          onCheckedChange={(on) => change({ on })}
        />
        {draft.on ? (
          <>
            <div className="sm:max-w-xs">
              <Select
                label={t('give.per', { amount: major(1) })}
                value={String(draft.perMajor)}
                disabled={saving || !own.open}
                options={Array.from({ length: maxPerMajor }, (_, index) => ({
                  value: String(index + 1),
                  label: t('give.points', { count: index + 1 }),
                }))}
                onChange={(event) => change({ perMajor: Number(event.target.value) })}
              />
            </div>
            <RadioGroup
              legend={t('give.products')}
              name="extra-points-products"
              value={draft.chosen ? 'chosen' : 'all'}
              disabled={saving || !own.open}
              options={[
                { value: 'all', label: t('give.all') },
                { value: 'chosen', label: t('give.chosen') },
              ]}
              onChange={(value) => change({ chosen: value === 'chosen' })}
            />
            {draft.chosen ? (
              <ProductField
                label={t('give.field')}
                help={t('give.chosen-help', { max: MAX_POINTS_PRODUCTS })}
                error={noProduct ? t('give.none-chosen') : undefined}
                noAccess={t('give.no-products', { count: draft.productIds.length })}
                ids={draft.productIds}
                max={MAX_POINTS_PRODUCTS}
                allowed={seesProducts}
                disabled={saving || !own.open}
                marketId={marketId}
                onChange={(productIds) => change({ productIds })}
                onNames={ignoreNames}
              />
            ) : null}
          </>
        ) : null}
      </Card>
      {draft.on ? (
        <Card title={t('cost.title')}>
          {oldPrice ? (
            <Banner tone="info">
              {t(dirty ? 'cost.new-price' : 'cost.old-price', {
                agreed: money(terms.pricePer100Minor),
                now: money(price.pricePer100Minor),
              })}
            </Banner>
          ) : null}
          <DataList
            missing=""
            variant="totals"
            rows={[
              { label: t('cost.price'), value: money(agreed) },
              {
                label: t('cost.points', { goods: major(SAMPLE_GOODS) }),
                value: t('give.points', { count: cost.points }),
              },
              {
                label: t(own.taxRateBps === null ? 'cost.pay-only' : 'cost.pay'),
                value: money(cost.price),
              },
              ...(own.taxRateBps === null
                ? []
                : [
                    { label: t('cost.tax'), value: money(cost.tax) },
                    { label: t('cost.all'), value: money(cost.all), emphasis: true },
                  ]),
            ]}
          />
          <ul className="flex list-disc flex-col gap-1 ps-5 text-sm text-fg-muted">
            {(['when', 'refund', 'unused', 'kept', 'new-orders', 'less'] as const).map((id) => (
              <li key={id}>{t(`cost.rule.${id}`)}</li>
            ))}
          </ul>
        </Card>
      ) : null}
      <div className="flex justify-end">
        <Button
          type="submit"
          className="max-sm:w-full"
          loading={saving}
          disabled={!dirty && !oldPrice}
        >
          {t(dirty || !oldPrice ? 'save' : 'save-price')}
        </Button>
      </div>
    </form>
  );
}

const ignoreNames = () => undefined;
