'use client';

import { Banner, Button, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';

/** What `GET catalog/seller/products/:productId/food-verification` answers. */
export interface FoodVerification {
  readonly factsHash: string;
  readonly verifiedAt: string | null;
  readonly source: string | null;
  readonly dueAt: string | null;
  readonly due: boolean;
}

const isVerification = (body: unknown): body is FoodVerification =>
  typeof body === 'object' &&
  body !== null &&
  typeof (body as FoodVerification).factsHash === 'string' &&
  typeof (body as FoodVerification).due === 'boolean';

/**
 * "Still correct?" on the Food facts card (diet and allergen DA2 part 4 and DA3 part 5b): when the
 * food facts buyers see were last verified, and a button to say they are still right. It confirms
 * the facts the shop shows now, never the unsaved values of this form: the API refuses a
 * confirmation of facts that changed since the page read them (409), and the seller reads again.
 * Not shown for a product without published food facts, or when the answer cannot be read.
 */
export function FoodVerificationLine({
  productId,
  csrfToken,
}: {
  readonly productId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('catalog.edit.food-verify');
  const format = usePanelFormat();
  const dayOf = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium' });
  const [state, setState] = useState<FoodVerification | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'changed' | 'failed' | null>(null);
  const base = `catalog/seller/products/${encodeURIComponent(productId)}/food-verification`;

  const load = useCallback(async () => {
    const result = await callApi<FoodVerification>('GET', base);
    // A failed re-read keeps the line the seller already has; only the first read hides it.
    if (result?.ok === true && isVerification(result.body)) setState(result.body);
  }, [base]);

  useEffect(() => {
    let live = true;
    void callApi<FoodVerification>('GET', base).then((result) => {
      if (live) setState(result?.ok === true && isVerification(result.body) ? result.body : null);
    });
    return () => {
      live = false;
    };
  }, [base]);

  if (state === null) return null;

  async function confirm() {
    if (state === null || busy) return;
    setBusy(true);
    setProblem(null);
    const result = await callApi<FoodVerification>(
      'POST',
      `${base}/confirm`,
      { factsHash: state.factsHash },
      csrfToken,
    );
    setBusy(false);
    if (result.ok && isVerification(result.body)) {
      setState(result.body);
      toast.success(t('done'));
      return;
    }
    if (result.ok) {
      setProblem('failed');
      return;
    }
    if (result.failure.code === 'catalog.food-facts-changed') {
      setProblem('changed');
      await load();
      return;
    }
    setProblem('failed');
  }

  return (
    <div className="flex flex-col gap-2">
      {state.due ? <Banner tone="attention">{t('due')}</Banner> : null}
      {problem === null ? null : <Banner tone="critical">{t(`error.${problem}`)}</Banner>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-sm text-fg-secondary">
          {state.verifiedAt === null ? t('never') : t('last', { date: dayOf(state.verifiedAt) })}
          {state.dueAt === null ? '' : ` ${t('next', { date: dayOf(state.dueAt) })}`}
        </p>
        <Button variant="secondary" disabled={busy} onClick={() => void confirm()}>
          {busy ? t('confirming') : t('confirm')}
        </Button>
      </div>
      <p className="m-0 text-sm text-fg-muted">{t('help')}</p>
    </div>
  );
}
