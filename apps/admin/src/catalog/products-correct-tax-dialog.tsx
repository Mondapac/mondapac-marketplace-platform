'use client';

import {
  Banner,
  Button,
  Dialog,
  LoadError,
  RadioGroup,
  Spinner,
  TaxReasonField,
  taxReasonFits,
  tidyTaxReason,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { listText, numberFormat } from '../shared/intl.ts';
import {
  useTaxCategoryOptions,
  useTaxValueLabel,
  type TaxCategory,
} from '../shared/tax-category-options.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { CORRECT_TAX_PERMISSION } from './products-types.ts';

const API = 'catalog/admin/product-tax-corrections';
/** The radio of "the tax category of each product's category"; no tax category code has a space. */
const BY_CATEGORY = 'by category';
const POLL_MS = 1500;
/** Failed reads in a row before the page stops waiting; the batch itself goes on. */
const POLL_FAILURES = 5;

interface Counted {
  readonly code: string;
  readonly products: number;
}

/** The answer of POST catalog/admin/product-tax-corrections: what the stored batch will do. */
interface Prepared {
  /** Null when no product can be corrected: nothing was stored. */
  readonly draft: { readonly id: string; readonly subject: string } | null;
  readonly products: number;
  readonly groups: readonly {
    readonly fromTaxCode: string;
    readonly toTaxCode: string;
    readonly products: number;
  }[];
  readonly skipped: readonly Counted[];
  readonly sellers: number;
  readonly differ: number;
  readonly pending: number;
}

/** The answer of its confirmation and of GET :id. */
interface Progress {
  readonly id: string;
  readonly waiting: number;
  readonly corrected: number;
  readonly failed: number;
  readonly skipped: readonly Counted[];
}

const SKIP_KEYS: Readonly<Record<string, string>> = {
  'product.seller-only': 'platform',
  'product.not-published': 'not-published',
  'tax.unchanged': 'unchanged',
  'tax.no-category-value': 'no-category-value',
  'product.changed': 'changed',
  'tax.not-offered': 'not-offered',
};

const problemOf = ({ status, code }: ApiFailure): string =>
  code === 'tax.second-admin-no-step'
    ? 'second-admin'
    : code === 'tax-correction.not-found'
      ? 'expired'
      : code === 'conflict.retry'
        ? 'conflict'
        : code === 'product.not-found' || code === 'validation.failed' || code === 'batch.too-large'
          ? 'invalid'
          : status === 403
            ? 'denied'
            : 'unavailable';

/**
 * "Correct tax" of sellers' products (ADR-0073 decisions 8 and 10.1; tax section PR 1.6), from the
 * Bulk action menu or from one row. Three steps in one dialog: the new tax category and the reason;
 * what the stored batch will do, confirmed with a two-step code for exactly that batch; and the
 * progress, which goes on when the dialog is closed.
 */
export function ProductsCorrectTaxDialog({
  productIds,
  name,
  csrfToken,
  onClose,
  onChanged,
}: {
  readonly productIds: readonly string[];
  /** The product, when the dialog is about one row. */
  readonly name?: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onChanged: () => void;
}) {
  const t = useTranslations('catalog.products.correct-tax');
  const tf = useTranslations('catalog.productForm.tax-field');
  const locale = useLocale();
  const guarded = useGuardedCall();
  const label = useTaxValueLabel('');
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const progressClose = useRef<HTMLButtonElement>(null);
  const [offered, setOffered] = useState<readonly TaxCategory[] | 'failed' | null>(null);
  const options = useTaxCategoryOptions(Array.isArray(offered) ? offered : []);
  const [target, setTarget] = useState(BY_CATEGORY);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const count = productIds.length;
  const number = (value: number) => numberFormat(locale, {}).format(value);

  const loadOptions = useCallback(async () => {
    setOffered(null);
    const result = await callApi<{ taxCategories: readonly TaxCategory[] }>(
      'GET',
      `${API}/options`,
    );
    setOffered(
      result.ok && Array.isArray(result.body.taxCategories) ? result.body.taxCategories : 'failed',
    );
  }, []);
  useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  // Each step takes the focus: the button that had it is gone with the step before. The first form
  // takes it only from Cancel, where the dialog put it while the tax categories were loading, or from
  // nowhere, after "Try again".
  const step = progress !== null ? 'progress' : prepared !== null ? 'summary' : 'form';
  const loaded = Array.isArray(offered);
  const lastStep = useRef('form');
  useEffect(() => {
    const from = lastStep.current;
    lastStep.current = step;
    if (step === 'progress') progressClose.current?.focus();
    else if (step === 'summary') summary.current?.focus();
    else if (
      loaded &&
      (from !== 'form' ||
        document.activeElement === cancel.current ||
        document.activeElement === document.body)
    ) {
      form.current?.querySelector<HTMLInputElement>('input:checked')?.focus();
    }
  }, [step, loaded]);

  const reasonsOf = (skipped: readonly Counted[]): string =>
    listText(
      skipped.map(
        ({ code, products }) => `${number(products)} ${t(`skip.${SKIP_KEYS[code] ?? 'other'}`)}`,
      ),
      locale,
    );
  const totalOf = (skipped: readonly Counted[]) =>
    skipped.reduce((sum, { products }) => sum + products, 0);

  const finish = useRef<(end: Progress) => void>(() => undefined);
  finish.current = (end) => {
    const parts: string[] = [];
    if (end.corrected > 0) parts.push(t('done', { count: end.corrected }));
    const skipped = totalOf(end.skipped);
    if (skipped > 0) parts.push(t('skipped', { count: skipped, reasons: reasonsOf(end.skipped) }));
    if (end.failed > 0) parts.push(t('failed', { count: end.failed }));
    const text = parts.join(' ');
    if (end.failed > 0) toast.error(text);
    else if (end.corrected === 0) toast.warning(text);
    else toast.success(text);
    onClose();
    onChanged();
  };
  const leave = useRef<() => void>(() => undefined);
  leave.current = () => {
    toast.info(t('goes-on'));
    onClose();
    onChanged();
  };

  // Reads the progress until no product waits. The mails to the sellers may still be on their way.
  const batchId = progress?.id;
  useEffect(() => {
    if (batchId === undefined) return;
    let stopped = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      const result = await callApi<Progress>('GET', `${API}/${batchId}`);
      if (stopped) return;
      if (!result.ok) {
        failures += 1;
        if (result.failure.status === 401) return window.location.assign('/session-ended');
        if (failures >= POLL_FAILURES) return leave.current();
      } else {
        failures = 0;
        if (result.body.waiting === 0) return finish.current(result.body);
        setProgress(result.body);
      }
      timer = setTimeout(() => void read(), POLL_MS);
    };
    timer = setTimeout(() => void read(), POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [batchId]);

  function refused(failure: ApiFailure) {
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const next = problemOf(failure);
    setProblem(next);
    // What was shown is not stored any more: back to the form, with everything typed.
    if (next === 'expired') setPrepared(null);
  }

  async function prepare(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!taxReasonFits(reason)) {
      setTried(true);
      form.current?.querySelector('textarea')?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await callApi<Prepared>(
      'POST',
      API,
      {
        productIds,
        ...(target === BY_CATEGORY
          ? { target: 'category' }
          : { target: 'tax-category', taxCategoryCode: target }),
        reason: tidyTaxReason(reason),
      },
      csrfToken,
    );
    setBusy(false);
    if (result.ok) setPrepared(result.body);
    else refused(result.failure);
  }

  async function confirm() {
    const draft = prepared?.draft;
    if (busy || draft == null) return;
    setBusy(true);
    setProblem(null);
    const result = await guarded<Progress>('POST', `${API}/${draft.id}/confirm`, {}, csrfToken, {
      actionKey: CORRECT_TAX_PERMISSION,
      subject: draft.subject,
    });
    setBusy(false);
    if (result.ok) setProgress(result.body);
    else if (!isStepUpCancelled(result)) refused(result.failure);
  }

  const handled = progress === null || prepared === null ? 0 : prepared.products - progress.waiting;
  const back = () => {
    setPrepared(null);
    setProblem(null);
  };
  const title =
    progress !== null
      ? t('progress-title', { count: prepared?.products ?? 0 })
      : prepared !== null && prepared.draft !== null
        ? name === undefined
          ? t('confirm-title', { count: prepared.products })
          : t('confirm-title-one', { name })
        : name === undefined
          ? t('title', { count })
          : t('title-one', { name });

  return (
    <Dialog
      open
      title={title}
      onClose={() => {
        if (progress !== null) leave.current();
        else if (!busy) onClose();
      }}
      actions={
        progress !== null ? (
          <Button ref={progressClose} variant="secondary" onClick={() => leave.current()}>
            {t('close')}
          </Button>
        ) : prepared !== null ? (
          <>
            <Button variant="secondary" disabled={busy} onClick={back}>
              {t('back')}
            </Button>
            {prepared.draft === null ? (
              <Button onClick={onClose}>{t('close')}</Button>
            ) : (
              <Button loading={busy} onClick={() => void confirm()}>
                {t('confirm')}
              </Button>
            )}
          </>
        ) : (
          <>
            <Button ref={cancel} variant="secondary" disabled={busy} onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit" form={formId} loading={busy} disabled={!Array.isArray(offered)}>
              {t('continue')}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{t(`error.${problem}`)}</Banner>}
        {progress !== null ? (
          <>
            <div role="status" className="flex items-center gap-3">
              <Spinner />
              <p className="m-0">{t('progress', { n: handled, count: prepared?.products ?? 0 })}</p>
            </div>
            <p className="m-0 text-fg-muted">{t('progress-note')}</p>
          </>
        ) : prepared !== null ? (
          <div
            ref={summary}
            role="group"
            aria-label={title}
            tabIndex={-1}
            className="flex flex-col gap-4 outline-none"
          >
            <Summary
              prepared={prepared}
              asked={count}
              label={label}
              reasons={reasonsOf}
              total={totalOf}
            />
          </div>
        ) : offered === 'failed' ? (
          <LoadError
            className=""
            message={t('error.load')}
            retryLabel={t('retry')}
            onRetry={() => void loadOptions()}
          />
        ) : offered === null ? (
          <div role="status" className="flex items-center gap-3">
            <Spinner />
            <p className="m-0 text-fg-muted">{t('loading')}</p>
          </div>
        ) : (
          <form
            ref={form}
            id={formId}
            method="post"
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => void prepare(event)}
          >
            <RadioGroup
              legend={t('target')}
              name="target"
              value={target}
              disabled={busy}
              options={[
                {
                  value: BY_CATEGORY,
                  label: t('by-category'),
                  help: t(name === undefined ? 'by-category-help' : 'by-category-help-one'),
                },
                ...options,
              ]}
              onChange={setTarget}
            />
            <TaxReasonField
              name="reason"
              labels={{
                label: t('reason'),
                help: t('reason-help'),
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
          </form>
        )}
      </div>
    </Dialog>
  );
}

/** What the stored batch will do, and which products it leaves out. */
function Summary({
  prepared,
  asked,
  label,
  reasons,
  total,
}: {
  readonly prepared: Prepared;
  /** How many products the admin chose. */
  readonly asked: number;
  readonly label: (code: string | null) => string;
  readonly reasons: (skipped: readonly Counted[]) => string;
  readonly total: (skipped: readonly Counted[]) => number;
}) {
  const t = useTranslations('catalog.products.correct-tax');
  const { products, groups, skipped, sellers, differ, pending } = prepared;
  const left =
    skipped.length === 0 ? null : (
      <p className="m-0 text-fg-muted">
        {t('left-out', { count: total(skipped), reasons: reasons(skipped) })}
      </p>
    );
  if (products === 0) {
    return (
      <>
        <p className="m-0">{t('none', { count: asked })}</p>
        {left}
      </>
    );
  }
  return (
    <>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {groups.map((group) => (
          <li key={`${group.fromTaxCode}/${group.toTaxCode}`}>
            {t('group', {
              count: group.products,
              from: label(group.fromTaxCode),
              to: label(group.toTaxCode),
            })}
          </li>
        ))}
      </ul>
      {left}
      <ul className="m-0 flex list-disc flex-col gap-1 ps-5">
        <li>{t('effect-orders')}</li>
        <li>{t('effect-sellers', { count: sellers })}</li>
        {differ === 0 ? null : <li>{t('effect-differ', { count: differ })}</li>}
        {pending === 0 ? null : <li>{t('effect-pending', { count: pending })}</li>}
      </ul>
      <p className="m-0 text-sm text-fg-muted">{t('code-note')}</p>
    </>
  );
}
