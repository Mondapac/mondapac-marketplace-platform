'use client';

import { Badge, Banner, Button, Card, DataList, Dialog, TextField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { formatMinor, isMore, parseAmount, typedAmount } from '../wallet/money.ts';
import { pointsProblemOf, type PointsProblem } from './commands.ts';
import { SHOP_POINTS_PATH, type ShopPointsPrice, type ShopPointsPriceView } from './types.ts';

/**
 * What a shop pays for 100 extra points it gives (marketing plan PR 6.8), beside what they are worth
 * to a buyer: when they are worth more, Mondapac pays the difference. A new price asks for a fresh
 * two-step code and counts for what shops save from then on.
 */
export function ShopPriceCard({
  initial,
  publisher,
  csrfToken,
}: {
  readonly initial: ShopPointsPriceView;
  readonly publisher: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('points-program.shop-price');
  const tp = useTranslations('points-program.problem');
  const locale = useLocale();
  const guarded = useGuardedCall();
  const [view, setView] = useState(initial);
  const [typed, setTyped] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<PointsProblem | null>(null);
  const { currency, worthPer100Minor: worth, maxPricePer100Minor: most } = view;
  const money = (minor: string) => formatMinor(minor, currency, locale);
  const lossAt = (price: string) => worth !== null && isMore(worth, price);
  const parsed = parseAmount(typed ?? '', currency);
  const close = () => {
    if (saving) return;
    setTyped(null);
    setWrong(false);
    setProblem(null);
  };

  async function reload() {
    const result = await callApi<ShopPointsPriceView>('GET', SHOP_POINTS_PATH);
    if (result.ok) {
      setView(result.body);
      close();
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else setProblem(pointsProblemOf(result.failure));
  }

  async function save() {
    if (saving) return;
    if (!parsed.ok || isMore(parsed.minor, most)) {
      setWrong(true);
      return;
    }
    setSaving(true);
    setProblem(null);
    const result = await guarded<ShopPointsPrice>(
      'PUT',
      SHOP_POINTS_PATH,
      { pricePer100Minor: Number(parsed.minor), expectedVersion: view.version },
      csrfToken,
    );
    setSaving(false);
    if (isStepUpCancelled(result)) return;
    if (result.ok) {
      setView((now) => ({ ...now, ...result.body }));
      setTyped(null);
      toast.success(t('done'));
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else {
      const named = pointsProblemOf(result.failure);
      if (named === 'check') setWrong(true);
      else setProblem(named);
    }
  }

  return (
    <Card title={t('title')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Badge tone={view.open ? 'success' : 'neutral'}>{t(view.open ? 'open' : 'closed')}</Badge>
        {publisher ? (
          <Button
            variant="secondary"
            onClick={() => setTyped(typedAmount(view.pricePer100Minor, currency))}
          >
            {t('change')}
          </Button>
        ) : null}
      </div>
      <DataList
        missing={t('no-money')}
        rows={[
          { label: t('price'), value: money(view.pricePer100Minor) },
          { label: t('worth'), value: worth === null ? null : money(worth) },
        ]}
      />
      {lossAt(view.pricePer100Minor) ? <Banner tone="attention">{t('loss')}</Banner> : null}
      <p className="text-sm text-fg-muted">{t('help')}</p>
      {typed === null ? null : (
        <Dialog
          open
          title={t('change')}
          onClose={close}
          actions={
            <>
              <Button variant="secondary" disabled={saving} onClick={close}>
                {t('cancel')}
              </Button>
              {problem === 'changed' ? (
                <Button onClick={() => void reload()}>{t('reload')}</Button>
              ) : (
                <Button loading={saving} onClick={() => void save()}>
                  {t('save')}
                </Button>
              )}
            </>
          }
        >
          <form
            noValidate
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            {problem === null ? null : (
              <Banner tone="critical">{problem === 'changed' ? t('changed') : tp(problem)}</Banner>
            )}
            <TextField
              label={t('label', { currency })}
              help={t('label-help', { most: money(most) })}
              value={typed}
              inputMode="decimal"
              autoComplete="off"
              error={wrong ? t('wrong', { most: money(most) }) : undefined}
              onChange={(event) => {
                setTyped(event.target.value);
                setWrong(false);
              }}
            />
            {parsed.ok && lossAt(parsed.minor) ? (
              <Banner tone="attention">{t('loss')}</Banner>
            ) : null}
            <p className="text-sm text-fg-muted">{t('from-now')}</p>
          </form>
        </Dialog>
      )}
    </Card>
  );
}
