'use client';

import {
  ActionMenu,
  Button,
  Dialog,
  ExportDialog,
  saveFile,
  toast,
  type ActionMenuItem,
  type ExportFormat,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { listText, numberFormat } from '../shared/intl.ts';
import { ProductsCorrectTaxDialog } from './products-correct-tax-dialog.tsx';
import { ProductsTaxDialog, type TaxDialogKind } from './products-tax-dialog.tsx';
import {
  ACCEPT_TAX_PERMISSION,
  definedFilters,
  BULK_MAX_IDS,
  CORRECT_TAX_PERMISSION,
  DELETE_PERMISSION,
  PAUSE_PERMISSION,
  RETIRE_PERMISSION,
  type OptionalColumn,
  type ProductTax,
  type Query,
} from './products-types.ts';

export type BulkAction = 'pause' | 'resume' | 'delete';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The answer of POST catalog/admin/products/bulk (catalog design 9.2c). */
interface BulkAnswer {
  readonly requested: number;
  readonly eligible: number;
  readonly confirmOfferCount: number;
  readonly affectedOfferCount: number;
  readonly counts: { readonly done: number; readonly skipped: number; readonly failed: number };
  readonly results: readonly {
    readonly productId: string;
    readonly outcome: string;
    readonly reason?: string;
  }[];
}

/** What the request fails with, as the toast words it (one message per cause). */
class BulkFailure extends Error {
  constructor(
    readonly key: string,
    readonly values: Record<string, number> = {},
  ) {
    super(key);
  }
}

/** The rows the menu acts on: the ticked ones, or, after "Select all in this filter", the whole filter. */
export interface BulkSelection {
  readonly ids: readonly string[];
  readonly allMatching: boolean;
  /** Products the current tab, search and filters match. */
  readonly total: number;
}

/** The reasons a product is skipped, in the words of the toast. */
const SKIP_KEYS: Readonly<Record<string, string>> = {
  'product.already-paused': 'already-paused',
  'product.not-paused': 'not-paused',
  'product.not-published': 'not-published',
  'product.not-withdrawable': 'not-withdrawable',
  'product.platform-only': 'not-withdrawable',
  'product.seller-only': 'not-withdrawable',
  'access.denied': 'denied',
};

function bulkFailure(
  status: number,
  code: string,
  details: { max?: number; total?: number; currentCount?: number } | undefined,
): BulkFailure {
  if (code === 'batch.too-large') {
    return new BulkFailure('too-large', { max: details?.max ?? 0, total: details?.total ?? 0 });
  }
  if (code === 'retire.count-changed') {
    return new BulkFailure('count-changed', { count: details?.currentCount ?? 0 });
  }
  if (status === 401 || status === 403) return new BulkFailure('denied');
  if (code === 'validation.failed') return new BulkFailure('invalid');
  return new BulkFailure('unavailable');
}

/**
 * The Bulk action menu of the product list and what it opens (catalog design 9.2c; Figma
 * "Bulk action"): Activate, Deactivate, Export and Delete over the ticked rows or, after "Select
 * all N products in this filter", over every product the filter matches. The button sits with the
 * page's header actions and is disabled until a row is selected; the count shows only in the open
 * menu. Ticked rows whose tax differs from their category, or was accepted as different, add their
 * own item (`ProductsTaxDialog`); with its key "Correct tax" gives ticked rows another tax category
 * (`ProductsCorrectTaxDialog`). Deactivate and Delete ask first (Delete shows how many Offers end, from a dry run, and
 * sends that number back as its confirmation); Export asks for the file format (CSV or XLSX) and then
 * downloads at once; Activate runs at once. Each outcome is a
 * toast with the skipped and failed counts.
 */
export function ProductsBulk({
  selection,
  taxOf,
  query,
  columns,
  permissionKeys,
  csrfToken,
  onSelectAll,
  onClear,
  onChanged,
}: {
  readonly selection: BulkSelection;
  /** The tax of a row that was shown, null when it has none to compare. */
  readonly taxOf: (id: string) => ProductTax | null;
  readonly query: Query;
  readonly columns: readonly OptionalColumn[];
  readonly permissionKeys: readonly string[];
  readonly csrfToken: string;
  readonly onSelectAll: () => void;
  readonly onClear: () => void;
  /** An action changed products: the list loads again and the selection is cleared. */
  readonly onChanged: () => void;
}) {
  const t = useTranslations('catalog.products.bulk');
  const locale = useLocale();
  const [dialog, setDialog] = useState<'pause' | 'delete' | 'export' | null>(null);
  const [taxDialog, setTaxDialog] = useState<TaxDialogKind | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<
    | { readonly state: 'loading' }
    | { readonly state: 'failed' }
    | { readonly state: 'ready'; readonly answer: BulkAnswer }
  >({ state: 'loading' });
  const cancel = useRef<HTMLButtonElement>(null);

  const number = (value: number) => numberFormat(locale, {}).format(value);
  const count = selection.allMatching ? selection.total : selection.ids.length;
  const canPause = permissionKeys.includes(PAUSE_PERMISSION);
  const canDelete =
    permissionKeys.includes(DELETE_PERMISSION) || permissionKeys.includes(RETIRE_PERMISSION);

  // Accepting names the difference the admin saw on each row, so it takes ticked rows only: after
  // "Select all" the item stays, off, with the reason; under a tax filter only the one it fits.
  const canAcceptTax = permissionKeys.includes(ACCEPT_TAX_PERMISSION);
  const taxRows = (check: 'differs' | 'accepted') =>
    selection.allMatching
      ? []
      : selection.ids.flatMap((id) => {
          const tax = taxOf(id);
          return tax?.check === check ? [{ id, tax }] : [];
        });
  const taxItem = (kind: TaxDialogKind, check: 'differs' | 'accepted'): ActionMenuItem[] => {
    const rows = taxRows(check);
    const off = selection.allMatching && (query.filters.tax ?? check) === check;
    return !canAcceptTax || (rows.length === 0 && !off)
      ? []
      : [
          {
            id: `tax-${kind}`,
            label: t(`menu.tax-${kind}`),
            description: off
              ? t('menu.tax-tick', { max: BULK_MAX_IDS })
              : t(`menu.tax-${kind}-help`),
            disabled: off,
            onSelect: () => setTaxDialog(kind),
          },
        ];
  };

  /** Who the request is about: the ticked ids, or the tab and filters as a selector. */
  const target = () => {
    if (!selection.allMatching) return { productIds: selection.ids };
    return {
      selector: {
        view: query.view,
        ...(query.q === '' ? {} : { q: query.q }),
        // Every filter of the list: one left out would act on products the list does not show.
        ...definedFilters(query.filters),
      },
    };
  };

  async function post(
    action: BulkAction,
    extra: Record<string, unknown> = {},
  ): Promise<BulkAnswer> {
    const result = await callApi<BulkAnswer>(
      'POST',
      'catalog/admin/products/bulk',
      { action, ...target(), ...extra },
      csrfToken,
    );
    if (!result.ok) {
      const { failure } = result;
      throw bulkFailure(failure.status, failure.code, failure.details);
    }
    return result.body;
  }

  /** The sentence of an outcome: what was done, then what was skipped and what failed. */
  function summary(action: BulkAction, answer: BulkAnswer): string {
    const { done, skipped, failed } = answer.counts;
    const parts: string[] = [];
    if (done > 0 || (skipped === 0 && failed === 0))
      parts.push(t(`done.${action}`, { count: done }));
    if (skipped > 0) {
      const byReason = new Map<string, number>();
      for (const item of answer.results) {
        if (item.outcome !== 'skipped' || item.reason === undefined) continue;
        const key = SKIP_KEYS[item.reason] ?? 'other';
        byReason.set(key, (byReason.get(key) ?? 0) + 1);
      }
      const reasons = [...byReason].map(([key, n]) => `${number(n)} ${t(`skip.${key}`)}`);
      parts.push(
        reasons.length === 0
          ? t('skipped', { count: skipped })
          : t('skipped-why', { count: skipped, reasons: listText(reasons, locale) }),
      );
    }
    if (failed > 0) parts.push(t('failed', { count: failed }));
    return parts.join(' ');
  }

  function failureText(reason: unknown): string {
    if (reason instanceof BulkFailure) {
      return t(`error.${reason.key}`, {
        max: number(reason.values['max'] ?? 0),
        total: number(reason.values['total'] ?? 0),
        count: number(reason.values['count'] ?? 0),
      });
    }
    return t('error.unavailable');
  }

  /** Runs one action with a toast that follows it, then reloads the list. */
  async function run(action: BulkAction, extra: Record<string, unknown> = {}): Promise<boolean> {
    setBusy(true);
    const id = `products-bulk-${action}`;
    const work = post(action, extra);
    void toast.promise(
      work,
      {
        pending: t(`pending.${action}`),
        success: (answer) => summary(action, answer),
        error: failureText,
      },
      { id },
    );
    try {
      const answer = await work;
      // The shared toast shows a finished request as a success: tell the cases that are not.
      if (answer.counts.failed > 0) toast.error(summary(action, answer), { id });
      else if (answer.counts.done === 0) toast.warning(summary(action, answer), { id });
      onChanged();
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function exportFile(chosen: ExportFormat) {
    setBusy(true);
    const params = new URLSearchParams({ format: chosen });
    if (columns.length > 0) params.set('columns', columns.join(','));
    if (selection.allMatching) {
      const { selector } = target() as { selector: Record<string, string> };
      for (const [key, value] of Object.entries(selector)) params.set(key, value);
    } else {
      params.set('ids', selection.ids.join(','));
    }
    const work = (async (): Promise<number> => {
      let response: Response;
      try {
        response = await fetch(`/api/catalog/admin/products/export?${params.toString()}`, {
          credentials: 'same-origin',
          cache: 'no-store',
        });
      } catch {
        throw new BulkFailure('unavailable');
      }
      if (!response.ok) {
        const body = (await response.json().catch((): unknown => null)) as {
          code?: string;
          details?: { max?: number; total?: number };
        } | null;
        throw bulkFailure(response.status, body?.code ?? 'unknown', body?.details);
      }
      const day = new Date().toISOString().slice(0, 10);
      const save = (blob: Blob, extension: string) =>
        saveFile(blob, `products-${day}.${extension}`);
      if (chosen === 'xlsx') {
        save(new Blob([await response.arrayBuffer()], { type: XLSX_TYPE }), 'xlsx');
        // The file is a workbook, not text: the count is the number of products asked for.
        return count;
      }
      const text = await response.text();
      save(new Blob([text], { type: 'text/csv;charset=utf-8' }), 'csv');
      // One line of the file per product, after the header.
      return Math.max(
        text
          .replace(/^\uFEFF/, '')
          .split('\r\n')
          .filter((line) => line !== '').length - 1,
        0,
      );
    })();
    try {
      await toast.promise(
        work,
        {
          pending: t('pending.export'),
          success: (rows) => t('done.export', { count: rows }),
          error: failureText,
        },
        { id: 'products-bulk-export' },
      );
    } catch {
      // The toast says what went wrong.
    } finally {
      setBusy(false);
    }
  }

  async function openDelete() {
    setPreview({ state: 'loading' });
    setDialog('delete');
    try {
      setPreview({ state: 'ready', answer: await post('delete', { dryRun: true }) });
    } catch {
      setPreview({ state: 'failed' });
    }
  }

  async function confirmDelete() {
    if (preview.state !== 'ready') return;
    const ok = await run('delete', { confirmOfferCount: preview.answer.confirmOfferCount });
    if (ok) {
      setDialog(null);
      return;
    }
    // The count moved since the dialog opened: show the new one, to be confirmed again.
    await openDelete();
  }

  const items: ActionMenuItem[] = [
    ...(canPause
      ? [
          {
            id: 'resume',
            label: t('menu.resume'),
            icon: 'check' as const,
            onSelect: () => void run('resume'),
          },
          {
            id: 'pause',
            label: t('menu.pause'),
            icon: 'ban' as const,
            onSelect: () => setDialog('pause'),
          },
        ]
      : []),
    ...(permissionKeys.includes(CORRECT_TAX_PERMISSION)
      ? [
          {
            id: 'tax-correct',
            label: t('menu.tax-correct'),
            description: selection.allMatching
              ? t('menu.tax-tick', { max: BULK_MAX_IDS })
              : t('menu.tax-correct-help'),
            disabled: selection.allMatching,
            onSelect: () => setCorrecting(true),
          },
        ]
      : []),
    ...taxItem('accept', 'differs'),
    ...taxItem('reopen', 'accepted'),
    {
      id: 'export',
      label: t('menu.export'),
      description: t('menu.export-help'),
      icon: 'download' as const,
      onSelect: () => setDialog('export'),
    },
    ...(canDelete
      ? [
          {
            id: 'delete',
            label: t('menu.delete'),
            icon: 'trash' as const,
            tone: 'critical' as const,
            onSelect: () => void openDelete(),
          },
        ]
      : []),
  ];
  const links = [
    ...(!selection.allMatching && selection.total > count
      ? [
          {
            id: 'select-all',
            label: t('select-all', { count: selection.total }),
            onSelect: onSelectAll,
          },
        ]
      : []),
    { id: 'clear', label: t('clear'), onSelect: onClear },
  ];

  const ready = preview.state === 'ready' ? preview.answer : null;

  return (
    <>
      <ActionMenu
        label={t('button')}
        title={t('selected', { count })}
        items={items}
        links={links}
        disabled={count === 0 || busy}
      />
      <Dialog
        open={dialog === 'pause'}
        title={t('pause.title', { count })}
        onClose={() => setDialog(null)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setDialog(null)}>
              {t('cancel')}
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setDialog(null);
                void run('pause');
              }}
            >
              {t('pause.confirm')}
            </Button>
          </>
        }
      >
        <p>{t('pause.body')}</p>
      </Dialog>
      {correcting ? (
        <ProductsCorrectTaxDialog
          productIds={selection.ids}
          csrfToken={csrfToken}
          onClose={() => setCorrecting(false)}
          onChanged={onChanged}
        />
      ) : null}
      {taxDialog === null ? null : (
        <ProductsTaxDialog
          kind={taxDialog}
          rows={taxRows(taxDialog === 'accept' ? 'differs' : 'accepted')}
          selected={selection.ids.length}
          csrfToken={csrfToken}
          onClose={() => setTaxDialog(null)}
          onChanged={onChanged}
        />
      )}
      <ExportDialog
        open={dialog === 'export'}
        onClose={() => setDialog(null)}
        busy={busy}
        labels={{
          title: t('export.title', { count }),
          body: t('export.body'),
          legend: t('export.legend'),
          csv: t('export.csv'),
          csvHelp: t('export.csv-help'),
          xlsx: t('export.xlsx'),
          xlsxHelp: t('export.xlsx-help'),
          confirm: t('export.confirm'),
          cancel: t('cancel'),
        }}
        onConfirm={(format) => {
          setDialog(null);
          void exportFile(format);
        }}
      />
      <Dialog
        open={dialog === 'delete'}
        title={t('delete.title', { count })}
        onClose={() => setDialog(null)}
        initialFocus={cancel}
        actions={
          <>
            <Button ref={cancel} variant="secondary" onClick={() => setDialog(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="destructive-solid"
              disabled={ready === null || ready.eligible === 0 || busy}
              onClick={() => void confirmDelete()}
            >
              {t('delete.confirm')}
            </Button>
          </>
        }
      >
        {preview.state === 'failed' ? (
          <p role="alert">{t('error.unavailable')}</p>
        ) : ready === null ? (
          <p>{t('delete.checking')}</p>
        ) : (
          <div className="flex flex-col gap-2">
            {ready.eligible === 0 ? (
              <p>{t('delete.none')}</p>
            ) : (
              <p>{t('delete.body', { offers: ready.affectedOfferCount })}</p>
            )}
            {ready.eligible > 0 && ready.eligible < ready.requested ? (
              <p>{t('delete.some-skipped', { count: ready.requested - ready.eligible })}</p>
            ) : null}
          </div>
        )}
      </Dialog>
    </>
  );
}
