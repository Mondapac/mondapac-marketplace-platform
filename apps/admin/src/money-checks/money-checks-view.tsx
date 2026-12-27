'use client';

import { Banner, Button } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { ListPagingMode } from '../sales/cursor-paging.ts';
import { ChecksTable } from './checks-table.tsx';
import { DifferencesList } from './differences-list.tsx';
import type { View } from './list/differences-list-types.ts';
import type { CheckName, MoneyCheck } from './types.ts';

/** The page Money checks: what each check said last, then the differences they found. */
export function MoneyChecksView({
  initial,
  paging,
  accountId,
  marketId,
  zone,
  csrfToken,
  initialView,
  sellerId,
  check,
}: {
  /** The checks as the page server read them; null when it could not. */
  readonly initial: readonly MoneyCheck[] | null;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly zone: string;
  readonly csrfToken: string;
  readonly initialView: View;
  readonly sellerId: string | null;
  readonly check: CheckName | null;
}) {
  const t = useTranslations('money-checks');
  const tl = useTranslations('load');
  const [checks, setChecks] = useState(initial);
  const [stale, setStale] = useState(false);
  const reload = useCallback(async () => {
    const result = await callApi<{ readonly checks: readonly MoneyCheck[] }>(
      'GET',
      'commission-payouts/admin/money-checks',
    );
    if (result.ok) setChecks(result.body.checks);
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    setStale(!result.ok);
  }, []);
  return (
    <div className="flex flex-col gap-6">
      <section aria-label={t('checks')} className="flex flex-col gap-3">
        {stale && checks !== null ? (
          <Banner tone="attention">
            <span className="flex flex-wrap items-center gap-3">
              {t('error.checks-stale')}
              <Button variant="secondary" onClick={() => void reload()}>
                {tl('retry')}
              </Button>
            </span>
          </Banner>
        ) : null}
        <ChecksTable checks={checks} zone={zone} onRetry={() => void reload()} />
      </section>
      <section aria-labelledby="money-differences">
        <h2 id="money-differences" className="mb-2 text-lg font-semibold text-fg">
          {t('differences')}
        </h2>
        <DifferencesList
          initialView={initialView}
          sellerId={sellerId}
          check={check}
          paging={paging}
          accountId={accountId}
          marketId={marketId}
          zone={zone}
          csrfToken={csrfToken}
          onClosed={() => void reload()}
        />
      </section>
    </div>
  );
}
