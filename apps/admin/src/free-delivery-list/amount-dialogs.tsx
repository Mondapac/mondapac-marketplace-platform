'use client';

import { Banner, Button, ConfirmAction, Dialog, TextField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { promotionsProblemOf } from '../promotions-settings/errors.ts';
import { decimalOf } from '../promotions-settings/form.ts';
import { freeDeliveryProof } from '../promotions-settings/types.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { formatMinor, parseAmount } from '../wallet/money.ts';
import {
  MAX_BULK_AMOUNTS,
  OWN_AMOUNTS_PATH,
  rowsOf,
  type OwnAmountKind,
  type OwnAmountSettings,
  type OwnAmountTask,
  type OwnAmountsChanged,
} from './types.ts';

interface TaskProps {
  readonly kind: OwnAmountKind;
  readonly task: OwnAmountTask;
  /** The name of the row, for a task on one row. */
  readonly name: string | null;
  readonly settings: OwnAmountSettings;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onChanged: () => void;
  /** The settings or the rows are no longer what the admin saw: nothing was changed. */
  readonly onOutdated: () => void;
}

/** How many rows a selection holds and how many of them have an own amount. */
interface Held {
  readonly rows: number;
  readonly own: number;
  /** Which rows they are, for everything that matches. */
  readonly rowsKey: string | undefined;
}

/**
 * What the two dialogs share. A selection is counted by the server first (a dry run), so the dialog
 * names the number the change will be for, on every page and also with Previous and next; the key of
 * those rows goes back with the change, and other rows change nothing.
 */
function useAmountTask({
  kind,
  task,
  settings,
  csrfToken,
  onClose,
  onChanged,
  onOutdated,
}: Omit<TaskProps, 'name'>) {
  const t = useTranslations(`free-delivery-list.${kind}`);
  const tp = useTranslations('free-delivery-list.page');
  const te = useTranslations('promotionsSettings.error');
  const guarded = useGuardedCall();
  const single = task.target.kind === 'row';
  const [held, setHeld] = useState<Held | null>(
    single ? { rows: 1, own: 1, rowsKey: undefined } : null,
  );
  const [uncounted, setUncounted] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  /** What had the focus before a try that failed: its controls were off meanwhile. */
  const refocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (busy) return;
    refocus.current?.focus();
    refocus.current = null;
  }, [busy]);
  const path = `${OWN_AMOUNTS_PATH[kind]}/bulk`;
  // The task and the version stand for the time the dialog is open.
  const asked = useRef({ task, version: settings.version, onOutdated });
  asked.current.onOutdated = onOutdated;

  /** Says what went wrong; an outdated list is the page's to say, as the dialog closes. */
  const refused = useRef<(failure: ApiFailure) => void>(() => undefined);
  refused.current = (failure) => {
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const key = promotionsProblemOf(failure);
    if (key === 'changed') asked.current.onOutdated();
    else if (failure.code === 'batch.too-large') {
      setProblem(tp('too-many', { max: MAX_BULK_AMOUNTS }));
    } else setProblem(te(key));
  };

  useEffect(() => {
    if (single) return;
    let current = true;
    const { task: open, version } = asked.current;
    void callApi<OwnAmountsChanged>(
      'POST',
      path,
      {
        action: open.action === 'remove' ? 'remove' : 'default',
        expectedVersion: version,
        ...rowsOf(open.target),
        dryRun: true,
      },
      csrfToken,
    ).then((result) => {
      if (!current) return;
      if (result.ok) {
        const { matched: rows, changed: own, rowsKey } = result.body;
        setHeld({ rows, own, rowsKey });
        return;
      }
      const { failure } = result;
      const known =
        failure.status === 401 ||
        failure.code === 'batch.too-large' ||
        !['unavailable', 'unknown'].includes(promotionsProblemOf(failure));
      if (known) refused.current(failure);
      else setUncounted(true);
    });
    return () => {
      current = false;
    };
  }, [single, path, csrfToken, attempt]);

  function recount() {
    setUncounted(false);
    setAttempt((value) => value + 1);
  }

  async function run(thresholdMinor?: string) {
    if (inFlight.current || held === null) return;
    inFlight.current = true;
    setBusy(true);
    setProblem(null);
    const { version } = asked.current;
    const pressed = document.activeElement;
    const rows = rowsOf(task.target);
    const result = await guarded<OwnAmountsChanged>(
      'POST',
      path,
      {
        action: task.action,
        ...(thresholdMinor === undefined ? {} : { thresholdMinor }),
        expectedVersion: version,
        ...rows,
        ...(rows.matching === undefined ? {} : { expectedRows: held.rowsKey }),
      },
      csrfToken,
      // A code is given for the amounts as the admin saw them, not for a later version.
      freeDeliveryProof(version),
    );
    inFlight.current = false;
    setBusy(false);
    if (!result.ok) {
      // The dialog stays with what was typed, and the rows stay ticked. Its controls were off
      // meanwhile, so the focus goes back to where it was.
      if (!isStepUpCancelled(result)) refused.current(result.failure);
      if (pressed instanceof HTMLElement) refocus.current = pressed;
      return;
    }
    const { changed: count } = result.body;
    toast.success(
      task.action === 'remove' ? tp('remove.done', { count }) : t('changed', { count }),
    );
    onClose();
    onChanged();
  }

  return { t, tp, held, uncounted, recount, busy, problem, run };
}

/** The selected rows could not be counted: nothing can be confirmed until they are. */
function Uncounted({ onRetry }: { readonly onRetry: () => void }) {
  const tp = useTranslations('free-delivery-list.page');
  return (
    <Banner tone="critical">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>{tp('uncounted')}</span>
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {tp('retry')}
        </Button>
      </div>
    </Banner>
  );
}

/** One amount for the row or for every selected row. */
export function SetAmountDialog(props: TaskProps) {
  const { task, name, settings, onClose } = props;
  const { t, tp, held, uncounted, recount, busy, problem, run } = useAmountTask(props);
  const locale = useLocale();
  const own = task.target.kind === 'row' ? task.target.row.ownMinor : null;
  const [typed, setTyped] = useState(own === null ? '' : decimalOf(own, settings.currency));
  const [checked, setChecked] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const amount = parseAmount(typed, settings.currency);

  useEffect(() => {
    // After the dialog's own first focus.
    const timer = setTimeout(() => field.current?.querySelector('input')?.focus(), 0);
    return () => clearTimeout(timer);
  }, []);

  function submit() {
    if (!amount.ok) {
      setChecked(true);
      field.current?.querySelector('input')?.focus();
      return;
    }
    void run(amount.minor);
  }

  const count = held?.rows ?? 0;
  return (
    <Dialog
      open
      title={
        name !== null
          ? tp('set.title-one', { name })
          : held === null
            ? tp('set.title')
            : t('set-title', { count })
      }
      onClose={busy ? () => undefined : onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {tp('cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={held === null || count === 0}
            onClick={() => form.current?.requestSubmit()}
          >
            {tp('set.confirm')}
          </Button>
        </>
      }
    >
      <form
        ref={form}
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        {uncounted ? (
          <Uncounted
            onRetry={() => {
              field.current?.querySelector('input')?.focus();
              recount();
            }}
          />
        ) : null}
        {held === null && !uncounted && problem === null ? (
          <p role="status" className="m-0 text-sm text-fg-muted">
            {tp('counting')}
          </p>
        ) : null}
        <div ref={field}>
          <TextField
            label={tp('set.label')}
            name="own-amount"
            inputMode="decimal"
            autoComplete="off"
            prefix={settings.currency}
            value={typed}
            disabled={busy}
            help={t('set-help', {
              amount: formatMinor(settings.defaultMinor, settings.currency, locale),
            })}
            error={checked && !amount.ok ? tp('invalid') : undefined}
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
      </form>
    </Dialog>
  );
}

/** Takes own amounts away: the rows go back to the default, or a saved unknown code is removed. */
export function ClearAmountDialog(props: TaskProps) {
  const { task, name, settings, onClose } = props;
  const { t, tp, held, uncounted, recount, busy, problem, run } = useAmountTask(props);
  const locale = useLocale();
  const text = useRef<HTMLDivElement>(null);
  const step = task.action === 'remove' ? 'remove' : 'default';
  const amount = formatMinor(settings.defaultMinor, settings.currency, locale);
  const body =
    held === null
      ? problem === null
        ? tp('counting')
        : null
      : held.own === 0
        ? t('none-own')
        : name !== null
          ? tp(`${step}.body-one`, { amount, name })
          : t(`${step}-body`, { own: held.own, rows: held.rows, amount });
  return (
    <ConfirmAction
      open
      level={2}
      title={
        name !== null
          ? tp(`${step}.title-one`, { name })
          : held === null
            ? tp(`${step}.title`)
            : t(`${step}-title`, { count: held.rows })
      }
      body={
        <div ref={text} tabIndex={-1} className="outline-none">
          {uncounted ? (
            <Uncounted
              onRetry={() => {
                text.current?.focus();
                recount();
              }}
            />
          ) : (
            <p role="status" className="m-0">
              {body}
            </p>
          )}
        </div>
      }
      rowName=""
      confirmLabel={tp(`${step}.confirm`)}
      cancelLabel={tp('cancel')}
      pending={busy}
      confirmDisabled={held === null || held.own === 0}
      error={problem}
      onConfirm={() => void run()}
      onCancel={onClose}
    />
  );
}
