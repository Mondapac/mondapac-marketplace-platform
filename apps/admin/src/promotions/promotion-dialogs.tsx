'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { MoneyField } from '../wallet/money-field.tsx';
import { exampleAmount, formatMinor, isMore, parseAmount } from '../wallet/money.ts';
import { usePromotionCommand, type PromotionProblem } from './promotion-commands.ts';
import { canPause, type BudgetTarget, type PromotionTarget } from './types.ts';

/** Pause, resume, approve or decline one promotion, after saying which one and what happens to carts. */
export function PromotionConfirmDialog({
  kind,
  promotion,
  approvalId,
  raisedBudget = null,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly kind: 'pause' | 'resume' | 'approve' | 'decline';
  readonly promotion: PromotionTarget;
  /** The entry a second admin decides on (approve and decline). */
  readonly approvalId?: string;
  /** That entry is for this larger budget only, written out; the promotion runs on meanwhile. */
  readonly raisedBudget?: string | null;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
  /** The promotion changed meanwhile: it is read again once the dialog closes. */
  readonly onStale: () => void;
}) {
  const t = useTranslations('promotions.dialog');
  const command = usePromotionCommand(csrfToken);
  const [problem, setProblem] = useState<PromotionProblem | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const stale = problem === 'changed';

  const close = () => {
    if (command.pending) return;
    onClose();
    if (stale) onStale();
  };
  async function confirm() {
    const answer = await command.run(
      promotion.id,
      kind === 'approve' || kind === 'decline' ? { kind, approvalId: approvalId ?? '' } : { kind },
    );
    if (answer === null) onDone();
    else if (answer !== 'cancelled' && answer !== 'busy' && answer !== 'waiting')
      setProblem(answer);
  }
  const decides = kind === 'approve' || kind === 'decline';

  return (
    <Dialog
      open
      initialFocus={cancel}
      title={t(decides && raisedBudget !== null ? `${kind}.title-budget` : `${kind}.title`, {
        name: promotion.name,
      })}
      onClose={close}
      actions={
        stale ? (
          <Button onClick={close}>{t('reload')}</Button>
        ) : (
          <>
            <Button ref={cancel} variant="secondary" disabled={command.pending} onClick={close}>
              {t('cancel')}
            </Button>
            <Button
              variant={kind === 'pause' || kind === 'decline' ? 'destructive-solid' : 'primary'}
              loading={command.pending}
              onClick={() => void confirm()}
            >
              {t(`${kind}.action`)}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <p>
          {decides
            ? raisedBudget === null
              ? t(`${kind}.body`)
              : t(`${kind}.body-budget`, { budget: raisedBudget })
            : t(`${kind}.body-${promotion.owner}`)}
        </p>
        {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
      </div>
    </Dialog>
  );
}

/** The total budget of a platform promotion: never below what it has already given. */
export function PromotionBudgetDialog({
  promotion,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly promotion: BudgetTarget;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** `waits`: it runs on with the budget it had until a second admin approves the larger one. */
  readonly onDone: (waits: boolean) => void;
  readonly onStale: () => void;
}) {
  const t = useTranslations('promotions.dialog');
  const locale = useLocale();
  const command = usePromotionCommand(csrfToken);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<PromotionProblem | null>(null);
  const { currency, budgetMinor, spentMinor } = promotion;
  const money = (minor: string) => formatMinor(minor, currency, locale);
  const typed = parseAmount(amount, currency);
  const rejoin =
    promotion.shared && budgetMinor !== null && typed.ok && isMore(typed.minor, budgetMinor);
  const stale = problem === 'changed' || problem === 'not-editable';

  const close = () => {
    if (command.pending) return;
    onClose();
    if (stale) onStale();
  };
  async function save() {
    setProblem(null);
    if (!typed.ok) {
      setError(t(`budget.error.${typed.problem}`, { example: exampleAmount(currency) }));
      return;
    }
    const below = t('budget.error.below-spent', { spent: money(spentMinor) });
    if (isMore(spentMinor, typed.minor)) {
      setError(below);
      return;
    }
    setError(null);
    const answer = await command.run(promotion.id, { kind: 'budget', budgetMinor: typed.minor });
    if (answer === null || answer === 'waiting') onDone(answer === 'waiting');
    // More was spent since the page was read.
    else if (answer === 'below-spent') setError(t('budget.error.below-spent-now'));
    else if (answer !== 'cancelled' && answer !== 'busy') setProblem(answer);
  }

  return (
    <Dialog
      open
      title={t('budget.title', { name: promotion.name })}
      onClose={close}
      actions={
        stale ? (
          <Button onClick={close}>{t('reload')}</Button>
        ) : (
          <>
            <Button variant="secondary" disabled={command.pending} onClick={close}>
              {t('cancel')}
            </Button>
            <Button loading={command.pending} type="submit" form="promotion-budget">
              {t('budget.action')}
            </Button>
          </>
        )
      }
    >
      <form
        id="promotion-budget"
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <p>
          {budgetMinor === null
            ? t('budget.body-none', { spent: money(spentMinor) })
            : t('budget.body', { spent: money(spentMinor), budget: money(budgetMinor) })}
        </p>
        <MoneyField
          name="budget"
          label={t('budget.label', { currency })}
          help={t('budget.help')}
          value={amount}
          error={error ?? undefined}
          announceError
          onChange={(event) => {
            setAmount(event.target.value);
            setError(null);
          }}
        />
        {rejoin ? <Banner tone="attention">{t('budget.rejoin')}</Banner> : null}
        {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
      </form>
    </Dialog>
  );
}

interface BulkResult {
  readonly done: number;
  readonly failed: readonly string[];
}

/**
 * Pause the ticked promotions, one request after the other (each is checked and audited on its
 * own). The dialog names those that are left out because they are not running, and afterwards the
 * ones that could not be paused; those stay as they were.
 */
export function PromotionBulkPauseDialog({
  promotions,
  elsewhere,
  csrfToken,
  onClose,
  onFinished,
}: {
  readonly promotions: readonly PromotionTarget[];
  /** How many are ticked on other pages of the list: they are not paused here. */
  readonly elsewhere: number;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onFinished: () => void;
}) {
  const t = useTranslations('promotions.bulk-dialog');
  const command = usePromotionCommand(csrfToken);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<BulkResult | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const chosen = promotions.filter((promotion) => canPause(promotion.status));
  const left = promotions.length - chosen.length;

  async function run() {
    if (running) return;
    setRunning(true);
    let done = 0;
    const failed: string[] = [];
    for (const promotion of chosen) {
      const answer = await command.run(promotion.id, { kind: 'pause' });
      if (answer === null) done += 1;
      else if (answer === 'cancelled') return;
      else failed.push(promotion.name);
    }
    setRunning(false);
    setResult({ done, failed });
    onFinished();
  }

  const names = (list: readonly string[]) => (
    <ul className="list-disc ps-5 text-sm">
      {list.slice(0, 10).map((name, index) => (
        <li key={index} className="break-words">
          {name}
        </li>
      ))}
    </ul>
  );
  const more = (count: number) =>
    count > 10 ? <p className="text-sm text-fg-muted">{t('more', { count: count - 10 })}</p> : null;

  return (
    <Dialog
      open
      initialFocus={cancel}
      title={t('title', { count: chosen.length })}
      onClose={() => (running ? undefined : onClose())}
      actions={
        result !== null || chosen.length === 0 ? (
          <Button onClick={onClose}>{t('close')}</Button>
        ) : (
          <>
            <Button ref={cancel} variant="secondary" disabled={running} onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button variant="destructive-solid" loading={running} onClick={() => void run()}>
              {t('action')}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {chosen.length === 0 ? (
          <Banner tone="info">{t('none')}</Banner>
        ) : result === null ? (
          <>
            <p>{t('body', { count: chosen.length })}</p>
            {names(chosen.map((promotion) => promotion.name))}
            {more(chosen.length)}
            {left === 0 ? null : (
              <p className="text-sm text-fg-muted">{t('left-out', { count: left })}</p>
            )}
            {elsewhere === 0 ? null : (
              <p className="text-sm text-fg-muted">{t('other-pages', { count: elsewhere })}</p>
            )}
          </>
        ) : (
          <>
            <Banner tone={result.failed.length === 0 ? 'success' : 'attention'}>
              {t('result', { done: result.done, failed: result.failed.length })}
            </Banner>
            {result.failed.length === 0 ? null : names(result.failed)}
            {more(result.failed.length)}
          </>
        )}
      </div>
    </Dialog>
  );
}
