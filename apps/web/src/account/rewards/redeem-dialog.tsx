'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../icons/icon.tsx';
import { usePageWindow, useStore } from '../../shell/store-context.tsx';
import { useDialog } from '../use-dialog.ts';
import {
  outcomeOf,
  redeem,
  type PointsReward,
  type RedeemRefusal,
  type ReturnReason,
} from './points-api.ts';
import { usePointsWords } from './use-points-words.ts';

type Step =
  | { readonly kind: 'ask' }
  | { readonly kind: 'working' }
  | { readonly kind: 'done' }
  | { readonly kind: 'returned'; readonly reason: ReturnReason }
  | {
      readonly kind: 'refused';
      readonly reason: Exclude<RedeemRefusal, 'signed-out'>;
      /** An earlier press has no answer yet, so it cannot be said that no points were used. */
      readonly isAgain: boolean;
    }
  /** The points are taken and the reward takes longer than the window waits. */
  | { readonly kind: 'waiting' }
  /** No answer: Try again asks about the same redemption. */
  | { readonly kind: 'unknown' };

/** Refusals before the API looks at the request itself. */
const UNCLEAR: ReadonlySet<RedeemRefusal> = new Set(['busy', 'other-account', 'signed-out']);

/**
 * The window before points are used (marketing plan section 11): what they become, what is left, and what
 * is needed for it. Then how it went. Closing it while it works stops nothing: the reward is made anyway,
 * and the page says where the points went.
 */
export function RedeemDialog({
  reward,
  available,
  creditWaits,
  request,
  onAnswered,
  onSettled,
  onClose,
}: {
  readonly reward: PointsReward;
  readonly available: number;
  /** Checkout does not take store credit yet. */
  readonly creditWaits: boolean;
  /**
   * The key of this press and the version it was made for: the same two until the answer is known.
   * `isAgain`: it was sent before, and nobody knows yet if it took the points.
   */
  readonly request: () => {
    readonly key: string;
    readonly version: number;
    readonly isAgain: boolean;
  };
  readonly onAnswered: () => void;
  /** The points or the reward may have changed. */
  readonly onSettled: () => void;
  readonly onClose: () => void;
}) {
  const { t, titleOf, inTextOf, termsOf } = usePointsWords(creditWaits);
  const { customer, setCustomer } = useStore();
  const id = useId();
  const [step, setStep] = useState<Step>({ kind: 'ask' });
  const [mounted, setMounted] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    setMounted(true);
    return () => {
      isOpen.current = false;
    };
  }, []);
  // Closed while the reward is being made: the page shows from then on how it goes.
  const isTaken = useRef(false);
  const close = () => {
    if (isTaken.current) onSettled();
    onClose();
  };
  useDialog(mounted, close, panel, () => title.current);
  usePageWindow(mounted);
  // The buttons change with the step: the focus stays in the window, at what is new.
  useLayoutEffect(() => {
    if (step.kind !== 'ask') title.current?.focus();
  }, [step.kind]);

  const use = async () => {
    if (customer === null) return;
    setStep({ kind: 'working' });
    const { key, version, isAgain } = request();
    const answer = await redeem(customer.email, reward, version, key);
    if (answer.kind === 'unknown') {
      onSettled();
      return setStep({ kind: 'unknown' });
    }
    // These say nothing about a request that was sent before: it keeps its key.
    const saysNothing = answer.kind === 'refused' && UNCLEAR.has(answer.reason);
    if (!(isAgain && saysNothing)) onAnswered();
    if (answer.kind === 'refused') {
      if (answer.reason === 'signed-out') {
        // Closed already: someone may have logged in since.
        if (!isOpen.current) return;
        onClose();
        return setCustomer(null);
      }
      // What is read now would be the other account's.
      if (answer.reason !== 'other-account') onSettled();
      if (isAgain && answer.reason === 'busy') return setStep({ kind: 'unknown' });
      return setStep({ kind: 'refused', reason: answer.reason, isAgain: isAgain && saysNothing });
    }
    if (!isOpen.current) return onSettled();
    isTaken.current = true;
    const outcome = await outcomeOf(answer.id, () => !isOpen.current);
    if (!isOpen.current) return;
    isTaken.current = false;
    onSettled();
    setStep(
      outcome === null
        ? { kind: 'waiting' }
        : outcome.state === 'DONE'
          ? { kind: 'done' }
          : { kind: 'returned', reason: outcome.refusal ?? 'NOT_AVAILABLE' },
    );
  };

  const what = titleOf(reward.benefit);
  const cost = t('count', { count: reward.points });
  const heading: Record<Step['kind'], string> = {
    ask: t('ask', { reward: inTextOf(reward.benefit) }),
    working: t('working'),
    done: t('done'),
    returned: t('returned'),
    refused: t('refused'),
    waiting: t('waiting'),
    unknown: t('unknown'),
  };
  const body = (): string | null => {
    switch (step.kind) {
      case 'ask':
        return null;
      case 'working':
        return t('working-body');
      case 'done':
        return t(`done-${reward.benefit.kind}`, { reward: what });
      case 'returned':
        return `${t(`returned-${step.reason}`)} ${t('returned-body')}`;
      case 'refused':
        return step.isAgain
          ? t(`refused-${step.reason}`)
          : `${t(`refused-${step.reason}`)} ${t('refused-body')}`;
      case 'waiting':
        return t('waiting-body');
      case 'unknown':
        return t('unknown-body');
    }
  };
  const said = body();
  if (!mounted) return null;
  return createPortal(
    <div className="amw open">
      <div className="amscrim" onClick={close} />
      <div className="ambox">
        <div
          className="amdlg pt-dlg"
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-h`}
          aria-describedby={`${id}-b`}
        >
          <div className="amh">
            <h2 id={`${id}-h`} ref={title} tabIndex={-1}>
              {heading[step.kind]}
            </h2>
            <button className="iconbtn" type="button" aria-label={t('close')} onClick={close}>
              <Icon name="close" />
            </button>
          </div>
          <div id={`${id}-b`} className="pt-body">
            {step.kind === 'ask' ? (
              <>
                <dl>
                  <div>
                    <dt>{t('cost')}</dt>
                    <dd>{cost}</dd>
                  </div>
                  <div>
                    <dt>{t('left')}</dt>
                    <dd>{t('count', { count: available - reward.points })}</dd>
                  </div>
                </dl>
                <ul>
                  {[...termsOf(reward.benefit), t('needs-email'), t('no-way-back')].map((term) => (
                    <li key={term}>{term}</li>
                  ))}
                </ul>
              </>
            ) : null}
            <p role="status">{said}</p>
          </div>
          {step.kind === 'working' ? null : (
            <div className="ac-acts">
              {step.kind === 'ask' || step.kind === 'unknown' ? (
                <button className="btn" type="button" onClick={() => void use()}>
                  {step.kind === 'ask' ? t('use', { count: reward.points }) : t('try-again')}
                </button>
              ) : null}
              <button
                className={step.kind === 'ask' || step.kind === 'unknown' ? 'btn ghost' : 'btn'}
                type="button"
                onClick={close}
              >
                {t(step.kind === 'ask' ? 'cancel' : 'close')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
