'use client';

import {
  Badge,
  Banner,
  Button,
  CARD_TABLE,
  EmptyState,
  SettingsPage,
  SettingsSection,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { startInMarket } from '../tax/rates.ts';
import { CategoryCancelDialog, CategoryChangeDialog } from './category-dialogs.tsx';
import { CATEGORIES_PATH, type CategoriesPage, type CategoryDifference } from './category-types.ts';
import { rateWith, useDifferenceWords } from './category-values.ts';
import { DecisionHistory, NextChangeDialog } from './change-parts.tsx';

const HEAD = 'px-4 py-3 text-start font-medium';

type Open =
  | { readonly kind: 'add' }
  | { readonly kind: 'change' | 'view' | 'cancel'; readonly categoryId: string };

/**
 * Settings, Money, Commission and payouts, Commission by category (ADR-0077): the categories whose
 * products cost sellers more or less than the general rate, the change that comes next, and every decision.
 * The nearest category with a difference counts; a rate a seller has of its own never changes with it.
 */
export function CategoriesPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: CategoriesPage;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('commission-settings.categories');
  const shared = useTranslations('commission-settings');
  const locale = useLocale();
  const { percent, differenceText } = useDifferenceWords();
  const [page, setPage] = useState(initial);
  const [open, setOpen] = useState<Open | null>(null);
  const [history, setHistory] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const close = () => setOpen(null);

  /** Reads the page again; false when that failed and it still shows the old answers. */
  async function reload(): Promise<boolean> {
    const fresh = await callApi<CategoriesPage>('GET', CATEGORIES_PATH);
    if (fresh.ok) setPage(fresh.body);
    else if (fresh.failure.status === 401) window.location.assign('/session-ended');
    setOutdated(!fresh.ok);
    return fresh.ok;
  }

  const at = (iso: string) => startInMarket(iso, locale, page.timeZone);
  // One whose difference was taken away again is only in the history.
  const rows = page.differences.filter((row) => row.differenceBps !== null || row.next !== null);
  const row =
    open === null || open.kind === 'add'
      ? undefined
      : page.differences.find(({ categoryId }) => categoryId === open.categoryId);
  const next = row?.next ?? null;
  const dialog = { page, csrfToken, onClose: close, onReload: reload };
  /** "3 points higher (18%)": with the rate its products carry now; none does once it is out of use. */
  const inForce = ({ categoryId, differenceBps }: CategoryDifference) => {
    const category = page.categories.find(({ id }) => id === categoryId);
    return category === undefined
      ? differenceText(differenceBps)
      : t('with-rate', {
          value: differenceText(differenceBps),
          rate: percent(rateWith(page, category.effectiveBps)),
        });
  };
  const banners = [
    canManage ? null : (
      <Banner key="read-only" tone="info">
        {shared('read-only')}
      </Banner>
    ),
    outdated ? (
      <Banner key="outdated" tone="attention">
        {shared('reload-failed')}
      </Banner>
    ) : null,
  ].filter((banner) => banner !== null);
  const add = (
    <Button aria-haspopup="dialog" onClick={() => setOpen({ kind: 'add' })}>
      {t('add')}
    </Button>
  );

  return (
    <SettingsPage
      title={t('title')}
      actions={
        <>
          <Button variant="secondary" aria-haspopup="dialog" onClick={() => setHistory(true)}>
            {shared('history.open')}
          </Button>
          {canManage ? add : null}
        </>
      }
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      overlay={
        <>
          <DecisionHistory
            decisions={page.versions.map(({ categoryPath, differenceBps, ...version }) => ({
              ...version,
              name: categoryPath,
              value: differenceText(differenceBps),
            }))}
            timeZone={page.timeZone}
            title={t('history-title')}
            empty={t('history-empty')}
            open={history}
            onClose={() => setHistory(false)}
          />
          {open?.kind === 'add' ? <CategoryChangeDialog {...dialog} categoryId={null} /> : null}
          {open?.kind === 'change' && row !== undefined ? (
            <CategoryChangeDialog {...dialog} categoryId={row.categoryId} />
          ) : null}
          {open?.kind === 'view' && row !== undefined && next !== null ? (
            <NextChangeDialog
              decision={page.versions.find(({ id }) => id === next.id)}
              title={shared('view.title', { name: row.path })}
              value={differenceText(next.differenceBps)}
              starts={at(next.startsAt)}
              onClose={close}
              onCancel={
                canManage && next.cancellable
                  ? () => setOpen({ kind: 'cancel', categoryId: row.categoryId })
                  : null
              }
            />
          ) : null}
          {open?.kind === 'cancel' && row !== undefined && next !== null ? (
            <CategoryCancelDialog {...dialog} row={row} next={next} />
          ) : null}
        </>
      }
    >
      <SettingsSection title={t('list-title')}>
        <div className="flex flex-col gap-1 px-5 pt-3 pb-4 text-sm text-fg-muted">
          <p className="m-0 max-w-prose">
            {t('about', {
              rate: percent(page.generalRateBps),
              max: percent(page.maxDifferenceBps),
            })}
          </p>
          {page.generalNext === null ? null : (
            <p className="m-0 max-w-prose">
              {t('general-next', {
                rate: percent(page.generalNext.rateBps),
                at: at(page.generalNext.startsAt),
              })}
            </p>
          )}
          <p className="m-0 max-w-prose">{t('own-rate', { count: page.sellersWithOwnRate })}</p>
        </div>
        {rows.length === 0 ? (
          <EmptyState
            size="compact"
            icon="wallet"
            title={t('empty-title')}
            body={t('empty-body')}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className={CARD_TABLE.table}>
              <caption className="sr-only">{t('list-title')}</caption>
              <thead className={CARD_TABLE.head}>
                <tr>
                  <th scope="col" className={HEAD}>
                    {t('category')}
                  </th>
                  {['in-force', 'since', 'next'].map((column) => (
                    <th key={column} scope="col" className={HEAD}>
                      {shared(`col.${column}`)}
                    </th>
                  ))}
                  <th scope="col" className={CARD_TABLE.actionsHead}>
                    <span className="sr-only">{shared('col.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody className={CARD_TABLE.body}>
                {rows.map((each) => (
                  <CategoryRow
                    key={each.categoryId}
                    row={each}
                    canManage={canManage}
                    inForce={inForce(each)}
                    at={at}
                    onOpen={(kind) => setOpen({ kind, categoryId: each.categoryId })}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SettingsSection>
    </SettingsPage>
  );
}

function CategoryRow({
  row,
  canManage,
  inForce,
  at,
  onOpen,
}: {
  readonly row: CategoryDifference;
  readonly canManage: boolean;
  readonly inForce: string;
  readonly at: (iso: string) => string;
  readonly onOpen: (kind: 'change' | 'view') => void;
}) {
  const t = useTranslations('commission-settings.categories');
  const shared = useTranslations('commission-settings');
  const { differenceText } = useDifferenceWords();
  const kind = row.next === null ? 'change' : 'view';
  return (
    <tr className={CARD_TABLE.row}>
      <td className={CARD_TABLE.cell}>
        <span className="flex flex-wrap items-center gap-2">
          <bdi className="font-medium wrap-anywhere text-fg">{row.path}</bdi>
          {row.inUse ? null : <Badge tone="neutral">{t('not-in-use')}</Badge>}
        </span>
      </td>
      <td className={CARD_TABLE.labelled} data-label={shared('col.in-force')}>
        <span>{inForce}</span>
      </td>
      <td className={CARD_TABLE.labelled} data-label={shared('col.since')}>
        <span>{row.since === null ? t('never') : at(row.since)}</span>
      </td>
      <td className={CARD_TABLE.labelled} data-label={shared('col.next')}>
        <span>
          {row.next === null
            ? shared('no-next')
            : shared('next-from', {
                value: differenceText(row.next.differenceBps),
                at: at(row.next.startsAt),
              })}
        </span>
      </td>
      <td className={CARD_TABLE.actions}>
        {kind === 'change' && !canManage ? null : (
          <Button
            variant="secondary"
            aria-label={shared(`${kind}-label`, { name: row.path })}
            onClick={() => onOpen(kind)}
          >
            {shared(`${kind}-button`)}
          </Button>
        )}
      </td>
    </tr>
  );
}
