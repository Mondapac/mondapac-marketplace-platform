'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { formatInstantDay } from '../format/instant.ts';
import { formatMoney } from '../format/money.ts';
import { ltr } from '../i18n/bidi.ts';
import type { CartCoupon, CouponTerms } from '../storefront/types.ts';

/** The coupons shown before "Show all". */
const SHOWN = 3;

/** A coupon by what it gives ("A$5.00 off"), its only name for the buyer. */
export function useCouponTitle(): (coupon: Pick<CouponTerms, 'reward' | 'cap'>) => string {
  const t = useTranslations('cart');
  const locale = useLocale();
  return ({ reward, cap }) =>
    reward.kind === 'free-delivery'
      ? t('coupon-free-delivery')
      : reward.kind === 'fixed'
        ? t('coupon-fixed', { amount: formatMoney(reward.amount, locale) })
        : cap === null
          ? t('coupon-percent', { percent: String(reward.percent) })
          : t('coupon-percent-cap', {
              percent: String(reward.percent),
              cap: formatMoney(cap, locale),
            });
}

/**
 * The buyer's own coupons against this cart, in the server's order (the biggest saving first): what
 * each saves with a Use button, or in one line why it cannot be used now. Nothing is worked out here.
 */
export function CouponList({
  coupons,
  disabled,
  onUse,
}: {
  readonly coupons: readonly CartCoupon[];
  readonly disabled: boolean;
  readonly onUse: (coupon: CartCoupon) => void;
}) {
  const t = useTranslations('cart');
  const locale = useLocale();
  const titleOf = useCouponTitle();
  const [all, setAll] = useState(false);
  const id = useId();
  const listed = all ? coupons : coupons.slice(0, SHOWN);
  return (
    <>
      <ul className="cpl" id={`${id}-list`}>
        {listed.map((coupon, n) => {
          const { outcome, endsAt, timeZone, limitedItems } = coupon;
          const usable = outcome.status === 'usable';
          return (
            <li key={coupon.use} className={usable ? undefined : 'off'}>
              <div>
                <b>{titleOf(coupon)}</b>
                <div id={`${id}-${n}`}>
                  <span className={usable ? 'cps' : 'cpw'}>
                    {outcome.status === 'usable'
                      ? t('coupon-saves', { amount: formatMoney(outcome.saving, locale) })
                      : outcome.reason === 'minimum-spend'
                        ? t(
                            limitedItems
                              ? 'coupon-refused-minimum-spend-limited'
                              : 'coupon-refused-minimum-spend',
                            {
                              amount: formatMoney(outcome.remaining, locale),
                            },
                          )
                        : t(`coupon-refused-${outcome.reason}`)}
                  </span>
                  {coupon.code === null ? null : (
                    <small>{t('coupon-code', { code: ltr(coupon.code, locale) })}</small>
                  )}
                  {limitedItems ? <small>{t('coupon-limited')}</small> : null}
                  {endsAt === null ? null : (
                    <small>
                      {t('coupon-ends', { date: formatInstantDay(endsAt, locale, true, timeZone) })}
                    </small>
                  )}
                </div>
              </div>
              {usable ? (
                <button
                  className="btn ghost small"
                  type="button"
                  aria-label={t('coupon-use-named', { coupon: titleOf(coupon) })}
                  aria-describedby={`${id}-${n}`}
                  disabled={disabled}
                  onClick={() => onUse(coupon)}
                >
                  {t('coupon-use')}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {coupons.length > SHOWN ? (
        <button
          className="lnk cpt"
          type="button"
          aria-expanded={all}
          aria-controls={`${id}-list`}
          onClick={() => setAll(!all)}
        >
          {all ? t('coupon-show-fewer') : t('coupon-show-all', { count: coupons.length })}
        </button>
      ) : null}
    </>
  );
}
