'use client';

import { Banner, Button, Dialog, TextField, saveFile, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import type { ApiFailure } from '../api/client.ts';
import { useStepUpProof } from '../step-up/step-up.tsx';
import { promotionPath, type PromotionDetail } from './types.ts';

/** The most orders one code can be good for (promotions, MAX_USES_PER_CODE). */
const MAX_USES = 1000;

type Field = 'count' | 'uses' | 'each';
type FieldErrors = Readonly<Partial<Record<Field, string>>>;
/** The field of the dialog that a field of the request belongs to. */
const FIELD_OF: Readonly<Record<string, Field>> = {
  count: 'count',
  maxUses: 'uses',
  maxUsesPerAccount: 'each',
};
interface Batch {
  readonly count: number;
  readonly maxUses: number;
  readonly maxUsesPerAccount: number;
}

/** A whole number from 1 to `max` as typed, or null. */
function wholeOf(text: string, max: number): number | null {
  const typed = text.trim();
  const value = /^[0-9]{1,7}$/u.test(typed) ? Number(typed) : 0;
  return value >= 1 && value <= max ? value : null;
}

type Problem = 'network' | 'denied' | 'disabled' | 'changed' | 'unavailable' | 'generic';
const PROBLEM: Readonly<Record<string, Problem>> = {
  'promotions.disabled': 'disabled',
  'promotions.not-found': 'changed',
  'promotions.invalid-state': 'changed',
  'promotions.unavailable': 'unavailable',
};

async function failureOf(response: Response): Promise<ApiFailure> {
  const body = (await response.json().catch((): unknown => null)) as Partial<ApiFailure> | null;
  return {
    status: response.status,
    code: typeof body?.code === 'string' ? body.code : 'unknown',
    ...(body?.details === undefined ? {} : { details: body.details }),
  };
}

/**
 * Makes more unique codes, each good for the number of orders the admin says, and saves them as a CSV
 * file. The answer is the only time the codes exist in the clear, so the file is saved before anything
 * else happens; the page keeps none. A promotion with a large platform budget asks for a fresh two-step code first.
 */
export function GenerateCodesDialog({
  promotion,
  most,
  madeUses,
  csrfToken,
  onClose,
  onMade,
}: {
  /** Its limits over all codes, which can be tighter than what each code allows. */
  readonly promotion: Pick<PromotionDetail, 'id' | 'maxTotalUses' | 'maxUsesPerCustomer'>;
  /** The most codes this call can make: the Market's batch size and what is left of its total. */
  readonly most: number;
  /** The orders that the codes made so far allow: the promotion's total limit covers them too. */
  readonly madeUses: number;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onMade: () => void;
}) {
  const t = useTranslations('promotions.codes.dialog');
  const tp = useTranslations('promotions');
  const prove = useStepUpProof();
  const [count, setCount] = useState('');
  const [uses, setUses] = useState('1');
  const [each, setEach] = useState('1');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusals, setRefusals] = useState(0);
  const inFlight = useRef(false);
  const form = useRef<HTMLFormElement>(null);

  // After a refusal, the first wrong field takes the focus, so it is seen and read out.
  useEffect(() => {
    if (refusals > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refusals]);

  const amount = wholeOf(count, most);
  const maxUses = wholeOf(uses, MAX_USES);
  const several = maxUses !== null && maxUses > 1;
  // A code for one order has one customer: the field is not there, and what was typed in it is not sent.
  const maxUsesPerAccount = several ? wholeOf(each, maxUses) : 1;
  const batch: Batch | null =
    amount === null || maxUses === null || maxUsesPerAccount === null
      ? null
      : { count: amount, maxUses, maxUsesPerAccount };
  const total = batch === null ? 0 : batch.count * batch.maxUses;
  const { maxTotalUses, maxUsesPerCustomer } = promotion;
  const overTotal = batch !== null && maxTotalUses !== null && maxTotalUses < madeUses + total;
  const overCustomer =
    batch !== null && maxUsesPerCustomer !== null && maxUsesPerCustomer < batch.maxUsesPerAccount;

  const refuse = (wrong: FieldErrors) => {
    setErrors(wrong);
    setRefusals((now) => now + 1);
  };

  const change = (field: Field, set: (value: string) => void) => (value: string) => {
    set(value);
    setErrors((now) => {
      const rest = { ...now };
      delete rest[field];
      return rest;
    });
  };

  const send = (body: Batch) =>
    fetch(`/api/${promotionPath(promotion.id)}/batch-codes`, {
      method: 'POST',
      headers: {
        accept: 'text/csv, application/json',
        'content-type': 'application/json',
        'x-csrf-token': csrfToken,
      },
      body: JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
    });

  /** What the API refused, on its field; the number of codes when it names none. */
  function refusedFields(failure: ApiFailure): FieldErrors {
    const words: Readonly<Record<Field, string>> = {
      count: t('error.too-many', { max: most }),
      uses: t('error.uses', { max: MAX_USES }),
      each: t('error.uses', { max: maxUses ?? 1 }),
    };
    const fields = (failure.details?.fields ?? []).flatMap(({ path }) => FIELD_OF[path] ?? []);
    return Object.fromEntries(
      (fields.length === 0 ? (['count'] as const) : fields).map((field) => [field, words[field]]),
    );
  }

  async function run(body: Batch): Promise<void> {
    let response = await send(body);
    if (!response.ok) {
      let failure = await failureOf(response);
      const proof = await prove(failure, csrfToken);
      if (proof === 'cancelled') return;
      if (proof !== 'not-asked') {
        response = await send(body);
        if (!response.ok) failure = await failureOf(response);
      }
      if (!response.ok) {
        if (failure.status === 401) window.location.assign('/session-ended');
        else if (failure.code === 'validation.failed') refuse(refusedFields(failure));
        else setProblem(PROBLEM[failure.code] ?? (failure.status === 403 ? 'denied' : 'generic'));
        return;
      }
    }
    const text = await response.text();
    saveFile(
      new Blob([text], { type: 'text/csv;charset=utf-8' }),
      `promotion-codes-${new Date().toISOString().slice(0, 10)}.csv`,
    );
    toast.success(t('done', { count: body.count }));
    onMade();
  }

  async function submit() {
    if (inFlight.current) return;
    setProblem(null);
    if (batch === null) {
      refuse({
        ...(amount === null ? { count: t('error.count', { max: most }) } : {}),
        ...(maxUses === null ? { uses: t('error.uses', { max: MAX_USES }) } : {}),
        ...(maxUsesPerAccount === null ? { each: t('error.uses', { max: maxUses ?? 1 }) } : {}),
      });
      return;
    }
    setErrors({});
    inFlight.current = true;
    setBusy(true);
    try {
      await run(batch);
    } catch {
      setProblem('network');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      title={t('title')}
      onClose={() => (busy ? undefined : onClose())}
      actions={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {tp('dialog.cancel')}
          </Button>
          <Button
            type="submit"
            form="generate-codes"
            loading={busy}
            aria-describedby={batch === null ? undefined : 'generate-codes-summary'}
          >
            {t('action')}
          </Button>
        </>
      }
    >
      <form
        ref={form}
        id="generate-codes"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <p>{t('body')}</p>
        <TextField
          label={t('label')}
          help={t('help', { max: most })}
          inputMode="numeric"
          autoComplete="off"
          value={count}
          error={errors.count}
          onChange={(event) => change('count', setCount)(event.target.value)}
        />
        <TextField
          label={t('uses.label')}
          help={t('uses.help', { max: MAX_USES })}
          inputMode="numeric"
          autoComplete="off"
          value={uses}
          error={errors.uses}
          onChange={(event) => change('uses', setUses)(event.target.value)}
        />
        {several ? (
          <TextField
            label={t('per-customer.label')}
            help={t('per-customer.help')}
            inputMode="numeric"
            autoComplete="off"
            value={each}
            error={errors.each}
            onChange={(event) => change('each', setEach)(event.target.value)}
          />
        ) : null}
        {overTotal || overCustomer ? (
          <Banner tone="attention">
            {overTotal ? <p>{t('summary.total-limit', { limit: maxTotalUses })}</p> : null}
            {overCustomer ? (
              <p>{t('summary.customer-limit', { limit: maxUsesPerCustomer })}</p>
            ) : null}
          </Banner>
        ) : null}
        {batch === null ? null : (
          // Not a live region: it changes with every key. The button is described by it instead.
          <p id="generate-codes-summary">
            {several
              ? t('summary.several', {
                  count: batch.count,
                  uses: batch.maxUses,
                  each: batch.maxUsesPerAccount,
                  total,
                })
              : t('summary.one', { count: batch.count })}{' '}
            {t('summary.fixed')}
          </p>
        )}
        {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
      </form>
    </Dialog>
  );
}
