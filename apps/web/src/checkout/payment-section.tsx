'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useId, type ReactNode, type RefObject } from 'react';
import { EnglishOnlyLinks } from '../info/english-only.tsx';
import type { CreditSplit } from '../cart/cart.ts';
import { isCouponReference } from '../cart/discount-code.ts';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import type { CardSetup, Money, PayRefusal } from '../storefront/types.ts';
import { Field } from './field.tsx';
import { lockEnd } from './credit-box.tsx';
import type { CardFieldsState } from './stripe-card.ts';

// The Payment method section of the approved design (cart-a-teal): Stripe's fields on the page,
// with the card (Visa and Mastercard) and Apple Pay or Google Pay where the browser offers them.
// Stripe's hosted page was removed (hold-without-card option 1A), so there is no second tile. Above the tiles, what Pay found when it checked the order again.

/** Why Pay is off, for the line under it; null when the buyer can pay. */
export type PayBlock =
  | 'address'
  | 'loading'
  | 'delivery'
  | 'choose'
  | 'offline'
  | 'stock'
  | 'card'
  | 'card-off'
  /** A card payment's outcome is not known yet (BUG-041): Pay waits a moment. */
  | 'checking'
  | null;

/** The stock notice says why Pay is held; both Pay buttons point to it. */
const NOTICE_ID = 'checkout-pay-notice';

/** What the last press of Pay found; nothing was charged in any of these but `checking`. */
export type PayNotice =
  | {
      readonly kind: 'price-changed';
      readonly changes: readonly {
        readonly seller: string;
        /** The delivery method the buyer chose with this seller, by its label. */
        readonly method: string;
        readonly was: Money;
        readonly now: Money;
      }[];
    }
  | {
      readonly kind: 'stock-changed';
      readonly changes: readonly {
        readonly item: string;
        readonly was: number;
        readonly now: number;
      }[];
    }
  /** The server's total moved (prices, fees, tax or a discount); the cart was read again. */
  | { readonly kind: 'total-changed'; readonly was: Money; readonly now: Money }
  | { readonly kind: 'refused'; readonly reason: PayRefusal }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'throttled'; readonly retryAfterSeconds: number | null }
  | { readonly kind: 'declined' }
  /** The card may have been charged: the buyer looks at their orders before paying again. */
  | {
      readonly kind: 'checking';
      readonly retryAfterSeconds: number | null;
      /** Store credit paid the whole order: no card is spoken of. */
      readonly byCredit: boolean;
    }
  /** The store credit this order can use changed (null: none now). */
  | { readonly kind: 'credit-changed'; readonly now: Money | null }
  /** No store credit until then: the sign-in details changed lately. */
  | { readonly kind: 'credit-locked'; readonly until: string | null }
  /** A unit of the cart was already paid for in that order; nothing was charged now. */
  | {
      readonly kind: 'already-ordered';
      readonly reference: string | null;
      readonly orderId: string;
    }
  | { readonly kind: 'failed' };

/** The Card tile's fields as the page holds them. */
export interface CardForm {
  readonly setup: CardSetup;
  /** Stripe's frames are mounted into this element. */
  readonly target: RefObject<HTMLDivElement | null>;
  readonly state: CardFieldsState;
  /** Apple Pay or Google Pay is chosen in Stripe's fields: no name on the card is asked. */
  readonly wallet: boolean;
  readonly onRetry: () => void;
  readonly name: string;
  readonly onName: (name: string) => void;
  /** Shown once Pay was pressed without a name. */
  readonly nameError: boolean;
}

export function PaymentSection({
  due,
  split,
  credit,
  card,
  notice,
  block,
  paying,
  onPay,
  reasonId,
}: {
  /** What the card pays now. */
  readonly due: Money;
  /** Store credit is on: what it pays and what is left for the card. */
  readonly split: CreditSplit | null;
  /** The store credit switch with its code step; null when this buyer has none to use. */
  readonly credit: ReactNode;
  readonly card: CardForm;
  readonly notice: PayNotice | null;
  readonly block: PayBlock;
  readonly paying: boolean;
  readonly onPay: () => void;
  readonly reasonId: string;
}) {
  const t = useTranslations('checkout');
  const heading = useId();
  const byCredit = split?.card.amount === 0;
  /** The page says it above, under its title. */
  const cardOff = card.setup.kind === 'off' && !byCredit;
  return (
    <section className="cks" id="checkout-payment" aria-labelledby={heading}>
      <h2 id={heading} tabIndex={-1}>
        {t('payment-method')}
      </h2>
      {notice ? <Notice notice={notice} /> : null}
      <p className="sr-only" role="status">
        {paying ? t('paying-card') : ''}
      </p>
      {credit}
      {byCredit || cardOff ? null : (
        <>
          <p className="legal ckl">
            <Icon name="card" />
            {t('method-card-note')}
          </p>
          <CardFields card={card} />
        </>
      )}
      {cardOff ? null : (
        <p className="legal ckl">
          <Icon name="info" />
          {t(
            split === null ? 'full-charge' : byCredit ? 'credit.full-charge' : 'credit.part-charge',
          )}
        </p>
      )}
      <div className="ckpm">
        <PayButton
          due={due}
          byCredit={byCredit}
          block={block}
          paying={paying}
          onPay={onPay}
          reasonId={reasonId}
        />
        {block !== null && block !== 'stock' ? (
          <p className="legal" id={reasonId}>
            {t(`pay-block-${block}-above`)}
          </p>
        ) : null}
        <p className="legal">
          {t.rich('agree-order', legalLinks)}
          <EnglishOnlyLinks />
        </p>
      </div>
    </section>
  );
}

export const legalLinks = {
  terms: (chunks: ReactNode) => <Link href="/terms">{chunks}</Link>,
  privacy: (chunks: ReactNode) => <Link href="/privacy">{chunks}</Link>,
};

/** Stripe's card fields with the name on the card (not for a wallet), or the sample's note when no key is set. */
function CardFields({ card }: { readonly card: CardForm }) {
  const t = useTranslations('checkout');
  if (card.setup.kind === 'sample')
    return (
      <div className="cfm">
        <p className="infob">
          <Icon name="info" />
          <span>{t('card-sample')}</span>
        </p>
      </div>
    );
  return (
    <div className="cfm">
      {card.state === 'failed' ? (
        <div className="dwarn2" role="status">
          <Icon name="info" />
          <p>{t('card-load-failed')}</p>
          <span className="dwa">
            <button className="btn ghost sm" type="button" onClick={card.onRetry}>
              {t('try-again-short')}
            </button>
          </span>
        </div>
      ) : null}
      {card.state === 'loading' ? (
        <p className="legal" role="status">
          {t('card-loading')}
        </p>
      ) : null}
      <div ref={card.target} className="sfr" dir="ltr" hidden={card.state === 'failed'} />
      {card.wallet ? null : (
        <Field
          label={t('card-name')}
          autoComplete="cc-name"
          value={card.name}
          onText={card.onName}
          error={card.nameError && card.name.trim() === '' ? t('card-name-missing') : undefined}
        />
      )}
      <p className="legal ckl">
        <Icon name="lock" />
        {t('card-secure')}
      </p>
    </div>
  );
}

function Notice({ notice }: { readonly notice: PayNotice }) {
  const t = useTranslations('checkout');
  const { discount } = useStore();
  const locale = useLocale();
  const b = (chunks: ReactNode) => <b>{chunks}</b>;
  return (
    <div className="dwarn2" role="alert">
      <Icon name="info" />
      {notice.kind === 'price-changed' ? (
        <p>
          <b>{t('notice-price-title')}</b>{' '}
          {notice.changes
            .map((c) =>
              t('notice-price-line', {
                seller: c.seller,
                method: c.method,
                was: formatMoney(c.was, locale),
                now: formatMoney(c.now, locale),
              }),
            )
            .join(' ')}{' '}
          {t('notice-price-body')}
        </p>
      ) : notice.kind === 'stock-changed' ? (
        <>
          <p id={NOTICE_ID}>
            <b>{t('notice-stock-title')}</b>{' '}
            {notice.changes
              .map((c) =>
                c.now === 0
                  ? t('notice-stock-gone', { item: c.item })
                  : t('notice-stock-line', { item: c.item, was: c.was, now: c.now }),
              )
              .join(' ')}{' '}
            {t('notice-stock-body')}
          </p>
          <span className="dwa">
            <Link className="btn ghost sm" href="/cart">
              {t('review-cart')}
            </Link>
          </span>
        </>
      ) : notice.kind === 'total-changed' ? (
        <p>
          <b>{t('notice-total-title')}</b>{' '}
          {t('notice-total-line', {
            was: formatMoney(notice.was, locale),
            now: formatMoney(notice.now, locale),
          })}{' '}
          {t('notice-total-body')}
        </p>
      ) : notice.kind === 'refused' ? (
        <>
          <p>
            {t.rich(
              notice.reason === 'discount' && isCouponReference(discount?.code)
                ? 'notice-refused-coupon'
                : `notice-refused-${notice.reason}`,
              { b },
            )}
          </p>
          {notice.reason === 'stock' ? (
            <span className="dwa">
              <Link className="btn ghost sm" href="/cart">
                {t('review-cart')}
              </Link>
            </span>
          ) : null}
        </>
      ) : notice.kind === 'signed-out' ? (
        <p>{t.rich('notice-signed-out', { b })}</p>
      ) : notice.kind === 'throttled' ? (
        <p>
          {notice.retryAfterSeconds === null
            ? t.rich('notice-throttled', { b })
            : t.rich('notice-throttled-wait', {
                b,
                minutes: Math.max(1, Math.ceil(notice.retryAfterSeconds / 60)),
              })}
        </p>
      ) : notice.kind === 'credit-changed' ? (
        <p>
          {notice.now === null
            ? t.rich('credit.notice-none', { b })
            : t.rich('credit.notice-changed', { b, now: formatMoney(notice.now, locale) })}
        </p>
      ) : notice.kind === 'credit-locked' ? (
        <p>
          {notice.until === null
            ? t.rich('credit.notice-locked', { b })
            : t.rich('credit.notice-locked-until', { b, when: lockEnd(notice.until, locale) })}
        </p>
      ) : notice.kind === 'declined' ? (
        <p>{t.rich('notice-declined', { b })}</p>
      ) : notice.kind === 'already-ordered' ? (
        <>
          <p>
            {t.rich('notice-already-ordered', {
              b,
              has: notice.reference === null ? 'no' : 'yes',
              reference: notice.reference ?? '',
            })}
          </p>
          <span className="dwa">
            <Link className="btn ghost sm" href={`/account/orders/${notice.orderId}`}>
              {t('notice-already-ordered-order', {
                has: notice.reference === null ? 'no' : 'yes',
                reference: notice.reference ?? '',
              })}
            </Link>
            <Link className="btn ghost sm" href="/cart">
              {t('review-cart')}
            </Link>
          </span>
        </>
      ) : notice.kind === 'checking' ? (
        <>
          <p>{t.rich(notice.byCredit ? 'credit.notice-checking' : 'notice-checking', { b })}</p>
          <span className="dwa">
            <Link className="btn ghost sm" href="/account/orders">
              {t('notice-checking-orders')}
            </Link>
          </span>
        </>
      ) : (
        <p>{t.rich('notice-failed', { b })}</p>
      )}
    </div>
  );
}

export function PayButton({
  due,
  byCredit,
  block,
  paying,
  onPay,
  className,
  reasonId,
}: {
  /** What the card pays. */
  readonly due: Money;
  /** Store credit pays the whole order. */
  readonly byCredit: boolean;
  readonly block: PayBlock;
  readonly paying: boolean;
  readonly onPay: () => void;
  readonly className?: string;
  /** The line under the button that says why it is off. */
  readonly reasonId: string;
}) {
  const t = useTranslations('checkout');
  const locale = useLocale();
  const amount = formatMoney(due, locale);
  return (
    <button
      className={className ? `btn wide ${className}` : 'btn wide'}
      type="button"
      data-pay=""
      aria-disabled={block === null && !paying ? undefined : true}
      aria-busy={paying || undefined}
      aria-describedby={block === null ? undefined : block === 'stock' ? NOTICE_ID : reasonId}
      onClick={onPay}
    >
      {paying ? (
        t('paying-card')
      ) : (
        <>
          <Icon name="lock" />
          {byCredit ? t('credit.pay') : t('pay-card', { amount })}
        </>
      )}
    </button>
  );
}
