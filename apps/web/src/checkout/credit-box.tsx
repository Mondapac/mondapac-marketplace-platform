'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { CodeBoxes } from '../account/code-boxes.tsx';
import {
  isInstant,
  startCreditConfirmation,
  verifyCreditConfirmation,
  type ApiResult,
  type CheckoutCredit,
} from '../account/customer-api.ts';
import { formatMoney } from '../format/money.ts';
import { dateLocale } from '../i18n/locale.ts';
import { Icon } from '../icons/icon.tsx';
import type { Money } from '../storefront/types.ts';

// Paying with store credit (marketing plan PR 3.1): the switch in Payment method, what it pays, and
// the emailed code the server asks for before it spends the credit. Every amount is the server's;
// nothing here moves credit, and Pay is refused when the server finds another amount.

/** An instant as day and time in the buyer's own time zone (the browser's), with the zone's name. */
export const lockEnd = (instant: string, locale: string): string =>
  new Intl.DateTimeFormat(dateLocale(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(instant));

export function CreditBox({
  credit,
  on,
  onSwitch,
  busy,
  confirmed,
}: {
  readonly credit: CheckoutCredit;
  readonly on: boolean;
  readonly onSwitch: (on: boolean) => void;
  /** Pay is running, or the amounts are being asked again. */
  readonly busy: boolean;
  /** The code was right; Pay is still to be pressed. */
  readonly confirmed: boolean;
}) {
  const t = useTranslations('checkout.credit');
  const locale = useLocale();
  const id = useId();
  const { available, usable, cardAmount, held, lockedUntil } = credit;
  const money = (m: Money) => formatMoney(m, locale);
  // Nothing to use and nothing set aside: there is nothing to say.
  if (usable.amount === 0 && held.amount === 0) return null;
  return (
    <div className="ckcr">
      <div className="ckcr-h">
        <div id={`${id}-text`}>
          <b>{t('title')}</b>
          <small>
            {usable.amount === available.amount
              ? t('have', { available: money(available) })
              : t('have-part', { available: money(available), usable: money(usable) })}
          </small>
        </div>
        {usable.amount === 0 ? null : (
          <label className="ac-sw2">
            <input
              type="checkbox"
              role="switch"
              checked={on}
              disabled={busy || lockedUntil !== null}
              aria-label={t('switch')}
              aria-describedby={`${id}-text`}
              onChange={(event) => onSwitch(event.currentTarget.checked)}
            />
            <i />
          </label>
        )}
      </div>
      {held.amount > 0 ? (
        <p className="legal ckl">
          <Icon name="info" />
          {t('held', { held: money(held) })}
        </p>
      ) : null}
      {lockedUntil !== null ? (
        <p className="infob">
          <Icon name="lock" />
          <span>{t('locked', { when: lockEnd(lockedUntil, locale) })}</span>
        </p>
      ) : null}
      <p className="ckcr-s" role="status">
        {!on
          ? null
          : cardAmount.amount === 0
            ? t('pays-all', { used: money(usable) })
            : t('pays-part', { used: money(usable), card: money(cardAmount) })}
        {on && confirmed ? ` ${t('confirmed')}` : null}
      </p>
    </div>
  );
}

/** What the last call said, as the step words it. */
type Problem =
  | { readonly kind: 'format' | 'exhausted' | 'expired' | 'throttled' | 'failed' }
  | { readonly kind: 'email-unverified' | 'unavailable' }
  | { readonly kind: 'invalid'; readonly attemptsLeft: number | null }
  | { readonly kind: 'locked'; readonly hours: number };

function problemOf(result: ApiResult<unknown>): Problem {
  if (result.kind === 'throttled')
    return result.code === 'code.locked'
      ? {
          kind: 'locked',
          hours: Math.max(1, Math.ceil((result.retryAfterSeconds ?? 24 * 3600) / 3600)),
        }
      : { kind: 'throttled' };
  if (result.kind !== 'invalid') return { kind: 'failed' };
  switch (result.code) {
    case 'validation.failed':
      return { kind: 'format' };
    case 'code.invalid': {
      const left = result.details.attemptsLeft;
      return { kind: 'invalid', attemptsLeft: typeof left === 'number' ? left : null };
    }
    case 'code.attempts-exhausted':
      return { kind: 'exhausted' };
    case 'code.expired':
      return { kind: 'expired' };
    case 'account.email-unverified':
      return { kind: 'email-unverified' };
    case 'credit-confirmation.unavailable':
      return { kind: 'unavailable' };
    default:
      return { kind: 'failed' };
  }
}

/**
 * "Confirm it's you": mails a code when it opens and checks the six digits. The last digit does not
 * send them, unlike sign-in: the button here also pays. `onConfirmed` then goes on with Pay.
 */
export function CreditConfirm({
  submitLabel,
  email,
  order,
  blocked,
  onConfirmed,
  onLocked,
  onSignedOut,
  onCancel,
}: {
  readonly submitLabel: string;
  /** The account's address, where the code goes. */
  readonly email: string;
  /** Names the order and its amounts as the button shows them; another one is another order. */
  readonly order: string;
  /** Pay is off for another reason (an address, a delivery): the code waits. */
  readonly blocked: boolean;
  /** `same`: the order is still the one the button was pressed for, so Pay may go on by itself. */
  readonly onConfirmed: (same: boolean) => void;
  /** The sign-in details changed lately: no credit until then. */
  readonly onLocked: (until: string | null) => void;
  readonly onSignedOut: () => void;
  /** Pay by card alone. */
  readonly onCancel: () => void;
}) {
  const t = useTranslations('checkout.credit');
  const tCode = useTranslations('account.auth.code');
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [digits, setDigits] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sending, setSending] = useState<'first' | 'again' | null>('first');
  const [sent, setSent] = useState<'no' | 'yes' | 'again'>('no');
  const [checking, setChecking] = useState(false);
  const [wait, setWait] = useState(0);
  // The page's handlers as they are when an answer comes, not as they were when it was asked.
  const page = useRef({ order, blocked, onConfirmed, onLocked, onSignedOut });
  page.current = { order, blocked, onConfirmed, onLocked, onSignedOut };
  const open = useRef(false);

  /** Handles an answer that ends the step; true when it did. */
  function ended(result: ApiResult<unknown>): boolean {
    if (result.kind === 'signed-out') {
      page.current.onSignedOut();
      return true;
    }
    if (result.kind === 'invalid' && result.code === 'credit.locked') {
      const { until } = result.details;
      page.current.onLocked(typeof until === 'string' && isInstant(until) ? until : null);
      return true;
    }
    return false;
  }

  function send(again: boolean) {
    setProblem(null);
    setSending(again ? 'again' : 'first');
    void startCreditConfirmation().then((result) => {
      if (!open.current || ended(result)) return;
      setSending(null);
      if (result.kind !== 'ok') {
        setProblem(problemOf(result));
        return;
      }
      setDigits('');
      setWait(result.value.resendAfterSeconds);
      setSent(again ? 'again' : 'yes');
    });
  }

  // One mail per opening, also when React runs the effect twice in development.
  const asked = useRef(false);
  useEffect(() => {
    open.current = true;
    if (!asked.current) {
      asked.current = true;
      send(false);
    }
    return () => {
      open.current = false;
    };
  }, []);

  // The step opens on its title; the boxes take the keyboard once a code is on its way.
  useLayoutEffect(() => box.current?.querySelector<HTMLElement>('h3')?.focus(), []);
  useLayoutEffect(() => {
    if (sent !== 'no') box.current?.querySelector<HTMLElement>('input')?.focus();
  }, [sent]);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((left) => left - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  function check() {
    if (checking || blocked) return;
    if (digits.length !== 6) {
      setProblem({ kind: 'format' });
      return;
    }
    setProblem(null);
    setChecking(true);
    const pressedFor = order;
    void verifyCreditConfirmation(digits).then((result) => {
      if (!open.current || ended(result)) return;
      setChecking(false);
      if (result.kind === 'ok') {
        page.current.onConfirmed(page.current.order === pressedFor && !page.current.blocked);
        return;
      }
      const next = problemOf(result);
      setProblem(next);
      // A wrong code is retyped from the start.
      if (next.kind === 'invalid') {
        setDigits('');
        box.current?.querySelector<HTMLElement>('input')?.focus();
      }
    });
  }

  const message =
    problem === null
      ? null
      : problem.kind === 'invalid'
        ? problem.attemptsLeft === null
          ? tCode('problem.invalid')
          : tCode('problem.invalid-left', { count: problem.attemptsLeft })
        : problem.kind === 'locked'
          ? t('code-locked', { hours: problem.hours })
          : problem.kind === 'email-unverified' || problem.kind === 'unavailable'
            ? t(problem.kind)
            : tCode(`problem.${problem.kind}`);
  // No code can come: only paying by card is left.
  const closed = problem?.kind === 'email-unverified' || problem?.kind === 'unavailable';
  return (
    <div className="ckcf" ref={box} role="group" aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} tabIndex={-1}>
        {t('confirm-title')}
      </h3>
      <p id={`${id}-sent`} role="status">
        {sending === 'first' ? tCode('sending') : sent === 'no' ? '' : t('confirm-body', { email })}
      </p>
      {sent === 'no' ? null : (
        <form
          method="post"
          className="ac-f"
          onSubmit={(event) => {
            event.preventDefault();
            check();
          }}
        >
          <div className={problem === null ? 'ac-fld ac-code' : 'ac-fld ac-code bad'}>
            <CodeBoxes
              groupId={`${id}-code`}
              value={digits}
              label={tCode('code-label')}
              digitLabel={(position, total) => tCode('code-digit', { position, total })}
              invalid={problem !== null}
              describedBy={problem === null ? `${id}-sent` : `${id}-sent ${id}-problem`}
              onChange={(next) => {
                setDigits(next);
                if (problem !== null && problem.kind !== 'locked') setProblem(null);
              }}
            />
          </div>
          <button className="btn" type="submit" aria-disabled={checking || blocked || undefined}>
            {checking ? tCode('checking') : submitLabel}
          </button>
        </form>
      )}
      {message === null ? null : (
        <p className="ac-note ac-warn" role="alert" id={`${id}-problem`}>
          <Icon name="info" />
          <span>{message}</span>
        </p>
      )}
      <div className="ckcf-a">
        {closed || sending === 'first' ? null : (
          <button
            className="btn ghost sm"
            type="button"
            disabled={wait > 0 || sending !== null}
            onClick={() => send(true)}
          >
            {sending === 'again'
              ? tCode('sending')
              : wait > 0
                ? tCode('resend-in', { seconds: wait })
                : tCode('resend')}
          </button>
        )}
        <button className="lnk" type="button" disabled={checking} onClick={onCancel}>
          {t('card-instead')}
        </button>
      </div>
      {sent === 'again' && wait > 0 ? <p role="status">{tCode('resent')}</p> : null}
      {sent === 'no' ? null : <p className="legal">{tCode('spam')}</p>}
    </div>
  );
}
