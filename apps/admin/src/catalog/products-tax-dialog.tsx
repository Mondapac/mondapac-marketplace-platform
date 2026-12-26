'use client';

import {
  Banner,
  Button,
  Dialog,
  TaxReasonField,
  taxReasonFits,
  tidyTaxReason,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { listText, numberFormat } from '../shared/intl.ts';
import { useTaxValueLabel } from '../shared/tax-category-options.ts';
import type { ProductTax } from './products-types.ts';

/** Accept a difference, or take an accepted one back so it shows for a check again. */
export type TaxDialogKind = 'accept' | 'reopen';

interface TaxRow {
  readonly id: string;
  readonly tax: ProductTax;
}

/** The answer of POST catalog/admin/product-tax-differences/accept and /reopen. */
interface TaxAnswer {
  readonly counts: { readonly done: number; readonly skipped: number };
  readonly results: readonly { readonly outcome: string; readonly reason?: string }[];
}

/** The reasons a product is skipped, in the words of the toast. */
const SKIP_KEYS: Readonly<Record<string, string>> = {
  'product.not-published': 'not-published',
  'tax.changed': 'changed',
  'tax.already-accepted': 'already-accepted',
  'tax.not-offered': 'not-offered',
  'tax.not-accepted': 'not-accepted',
};

/** The ticked products by the pair of tax categories they carry, the largest group first. */
function groupsOf(rows: readonly TaxRow[]) {
  const groups = new Map<
    string,
    { taxCategoryCode: string; categoryTaxCode: string; productIds: string[] }
  >();
  for (const { id, tax } of rows) {
    if (tax.categoryTaxCode === null) continue;
    const key = `${tax.taxCategoryCode}/${tax.categoryTaxCode}`;
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, {
        taxCategoryCode: tax.taxCategoryCode,
        categoryTaxCode: tax.categoryTaxCode,
        productIds: [id],
      });
    } else group.productIds.push(id);
  }
  return [...groups.values()].sort((a, b) => b.productIds.length - a.productIds.length);
}

/**
 * The confirmation of the two tax items of the Bulk action menu (ADR-0073 decision 8; tax section
 * PR 1.5): the ticked products by their tax and their category's, and for an acceptance the reason
 * it is recorded with. The dialog stays open, with what was typed, when the request fails.
 */
export function ProductsTaxDialog({
  kind,
  rows,
  selected,
  csrfToken,
  onClose,
  onChanged,
}: {
  readonly kind: TaxDialogKind;
  readonly rows: readonly TaxRow[];
  /** How many products are ticked: the ones without this check are left out, and it says so. */
  readonly selected: number;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onChanged: () => void;
}) {
  const t = useTranslations('catalog.products.tax-dialog');
  const tf = useTranslations('catalog.productForm.tax-field');
  const locale = useLocale();
  const label = useTaxValueLabel('');
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const groups = groupsOf(rows);
  const count = rows.length;

  function summary({ counts, results }: TaxAnswer): string {
    const parts: string[] = [];
    if (counts.done > 0) parts.push(t(`${kind}.done`, { count: counts.done }));
    if (counts.skipped > 0) {
      const byReason = new Map<string, number>();
      for (const item of results) {
        if (item.outcome !== 'skipped') continue;
        const key = SKIP_KEYS[item.reason ?? ''] ?? 'other';
        byReason.set(key, (byReason.get(key) ?? 0) + 1);
      }
      const reasons = [...byReason].map(
        ([key, n]) => `${numberFormat(locale, {}).format(n)} ${t(`skip.${key}`)}`,
      );
      parts.push(t('skipped', { count: counts.skipped, reasons: listText(reasons, locale) }));
    }
    return parts.join(' ');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (kind === 'accept' && !taxReasonFits(reason)) {
      setTried(true);
      form.current?.querySelector('textarea')?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await callApi<TaxAnswer>(
      'POST',
      `catalog/admin/product-tax-differences/${kind}`,
      kind === 'accept'
        ? { differences: groups, reason: tidyTaxReason(reason) }
        : { productIds: rows.map((row) => row.id) },
      csrfToken,
    );
    setBusy(false);
    if (!result.ok) {
      const { status, code } = result.failure;
      setProblem(
        status === 401 || status === 403
          ? 'denied'
          : code === 'conflict.retry'
            ? 'conflict'
            : code === 'product.not-found' || code === 'validation.failed'
              ? 'invalid'
              : 'unavailable',
      );
      return;
    }
    if (result.body.counts.done === 0) toast.warning(summary(result.body));
    else toast.success(summary(result.body));
    onClose();
    onChanged();
  }

  return (
    <Dialog
      open
      title={t(`${kind}.title`, { count })}
      onClose={() => {
        if (!busy) onClose();
      }}
      {...(kind === 'reopen' ? { initialFocus: cancel } : {})}
      actions={
        <>
          <Button ref={cancel} variant="secondary" disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={formId} loading={busy}>
            {t(`${kind}.confirm`)}
          </Button>
        </>
      }
    >
      <form
        ref={form}
        id={formId}
        method="post"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => void submit(event)}
      >
        {problem === null ? null : <Banner tone="critical">{t(`error.${problem}`)}</Banner>}
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {groups.map((group) => (
            <li key={`${group.taxCategoryCode}/${group.categoryTaxCode}`}>
              {t('group', {
                count: group.productIds.length,
                tax: label(group.taxCategoryCode),
                category: label(group.categoryTaxCode),
              })}
            </li>
          ))}
        </ul>
        {selected > count ? (
          <p className="m-0 text-fg-muted">{t(`${kind}.left-out`, { n: count, selected })}</p>
        ) : null}
        <p className="m-0">{t(`${kind}.body`, { count })}</p>
        {kind === 'accept' ? (
          <TaxReasonField
            name="reason"
            labels={{
              label: t('reason'),
              help: t('reason-help', { count }),
              counter: (n, max) => tf('reason-counter', { n, max }),
              short: tf('reason-short'),
              long: tf('reason-long'),
              optional: tf('reason-optional'),
            }}
            value={reason}
            required
            showError={tried}
            disabled={busy}
            onChange={setReason}
          />
        ) : null}
      </form>
    </Dialog>
  );
}
