'use client';

import {
  Badge,
  Button,
  CARD_TABLE,
  EmptyState,
  Menu,
  SettingsPage,
  SettingsSection,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { listText } from '../shared/intl.ts';
import { useTaxCategoryOptions } from '../shared/tax-category-options.ts';
import { ConfirmDialog, type ConfirmAction } from './confirm-dialog.tsx';
import { StrategyDialog } from './strategy-dialog.tsx';
import { percentOf, TAX_STRATEGIES_PATH, type TaxStrategy, type TaxStrategyList } from './types.ts';

type Open =
  | { readonly kind: 'form'; readonly strategy: TaxStrategy | null }
  | { readonly kind: 'confirm'; readonly action: ConfirmAction };

/**
 * Settings › Tax: the Market's tax strategies and the one in force. The server answers drive the
 * screen: after every change the list is read again, nothing is optimistic. Without the manage key
 * the page is read-only and shows no action.
 */
export function TaxPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: TaxStrategyList;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('tax');
  const kinds = useTranslations('tax.kind');
  const locale = useLocale();
  const [list, setList] = useState(initial);
  const [open, setOpen] = useState<Open | null>(null);

  async function reload() {
    const fresh = await callApi<TaxStrategyList>('GET', TAX_STRATEGIES_PATH);
    if (fresh.ok) setList(fresh.body);
    else if (fresh.failure.status === 401) window.location.assign('/session-ended');
  }

  const inForce = list.strategies.find((strategy) => strategy.id === list.activeStrategyId);
  const categories = useTaxCategoryOptions(
    list.categories ?? list.categoryCodes.map((code) => ({ code, labelKey: '' })),
  );
  const ownRates = categories.flatMap(({ value, label }) => {
    const bps = list.builtInCategoryRatesBps?.[value];
    return bps === undefined ? [] : [`${label}: ${percentOf(bps, locale)}`];
  });
  const builtInRates =
    ownRates.length === 0
      ? percentOf(list.builtInRateBps, locale)
      : t('built-in-rates', {
          rates: listText(ownRates, locale),
          rate: percentOf(list.builtInRateBps, locale),
        });
  const rateOf = (strategy: TaxStrategy) =>
    strategy.kind === 'flat-rate'
      ? percentOf(strategy.rateBps ?? 0, locale)
      : t('rate-by-category', {
          rate: percentOf(strategy.defaultRateBps ?? 0, locale),
          count: Object.keys(strategy.categoryRatesBps ?? {}).length,
        });

  return (
    <SettingsPage title={t('title')}>
      <SettingsSection title={t('section')} description={canManage ? t('intro') : t('read-only')}>
        <div className="flex flex-col gap-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm text-fg-muted">{t('active-now')}</div>
              <div className="font-medium text-fg">
                {inForce === undefined ? t('built-in') : inForce.name}
              </div>
              <div className="text-sm text-fg-muted">
                {inForce === undefined
                  ? builtInRates
                  : `${rateOf(inForce)} · ${t('built-in-note', { rate: builtInRates })}`}
              </div>
            </div>
            {canManage ? (
              <div className="flex flex-wrap gap-2">
                {inForce === undefined ? null : (
                  <Button
                    variant="secondary"
                    className="min-h-12"
                    onClick={() => setOpen({ kind: 'confirm', action: { kind: 'built-in' } })}
                  >
                    {t('back-to-built-in')}
                  </Button>
                )}
                <Button
                  className="min-h-12"
                  onClick={() => setOpen({ kind: 'form', strategy: null })}
                >
                  {t('add')}
                </Button>
              </div>
            ) : null}
          </div>
          {list.strategies.length === 0 ? (
            <EmptyState
              icon="wallet"
              size="compact"
              title={t('empty-title')}
              body={t('empty-body')}
            />
          ) : (
            <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
              <table className={CARD_TABLE.table}>
                <caption className="sr-only">{t('section')}</caption>
                <thead className={CARD_TABLE.head}>
                  <tr>
                    <th scope="col" className="px-4 py-3 font-medium">
                      {t('col.name')}
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      {t('col.status')}
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      {t('col.kind')}
                    </th>
                    <th scope="col" className="px-4 py-3 font-medium">
                      {t('col.rate')}
                    </th>
                    {canManage ? (
                      <th scope="col" className={CARD_TABLE.actionsHead}>
                        {t('col.actions')}
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className={CARD_TABLE.body}>
                  {list.strategies.map((strategy) => (
                    <tr key={strategy.id} className={CARD_TABLE.row}>
                      <td className={`${CARD_TABLE.cell} break-words font-medium text-fg`}>
                        <bdi>{strategy.name}</bdi>
                      </td>
                      <td className={CARD_TABLE.corner}>
                        <Badge tone={strategy.active ? 'success' : 'neutral'}>
                          {strategy.active ? t('status-active') : t('status-idle')}
                        </Badge>
                      </td>
                      <td className={CARD_TABLE.labelled} data-label={t('col.kind')}>
                        {kinds(strategy.kind)}
                      </td>
                      <td className={CARD_TABLE.labelled} data-label={t('col.rate')}>
                        {rateOf(strategy)}
                      </td>
                      {canManage ? (
                        <td className={CARD_TABLE.actions}>
                          <Menu
                            label={t('actions-for', { name: strategy.name })}
                            items={[
                              {
                                id: 'edit',
                                label: t('edit'),
                                onSelect: () => setOpen({ kind: 'form', strategy }),
                              },
                              ...(strategy.active
                                ? []
                                : [
                                    {
                                      id: 'activate',
                                      label: t('activate'),
                                      onSelect: () =>
                                        setOpen({
                                          kind: 'confirm',
                                          action: { kind: 'activate', strategy },
                                        }),
                                    },
                                    {
                                      id: 'delete',
                                      label: t('delete'),
                                      tone: 'critical' as const,
                                      onSelect: () =>
                                        setOpen({
                                          kind: 'confirm',
                                          action: { kind: 'delete', strategy },
                                        }),
                                    },
                                  ]),
                            ]}
                          />
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </SettingsSection>
      {open?.kind === 'form' ? (
        <StrategyDialog
          strategy={open.strategy}
          categoryCodes={list.categoryCodes}
          categories={list.categories}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onSaved={() => void reload()}
          onGone={() => void reload()}
        />
      ) : null}
      {open?.kind === 'confirm' ? (
        <ConfirmDialog
          action={open.action}
          builtInRates={builtInRates}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onChanged={() => void reload()}
        />
      ) : null}
    </SettingsPage>
  );
}
