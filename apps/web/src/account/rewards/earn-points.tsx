'use client';

import { useLocale, useTranslations } from 'next-intl';
import { isolate } from '../../i18n/bidi.ts';
import { Icon } from '../../icons/icon.tsx';
import type { Money } from '../../storefront/types.ts';
import { pointsFor, useEarning } from './earning-api.ts';

/**
 * About how many points these goods give the signed-in buyer; nothing for anyone else, while the
 * program is off, and when the number is not known. `about`: a share paid with store credit gives none.
 */
export function EarnPoints({
  goods,
  place,
}: {
  /** Goods after discounts, without delivery. */
  readonly goods: Money;
  readonly place: 'product' | 'cart';
}) {
  const t = useTranslations('account.points');
  const locale = useLocale();
  const earning = useEarning();
  if (earning === null || earning.currency !== goods.currency) return null;
  const count = pointsFor(earning, goods.amount);
  if (count === 0) return null;
  return (
    <p className="pt-earn">
      <Icon name="gift" />
      <span>{t(`earn-${place}`, { count, name: isolate(earning.name, locale) })}</span>
    </p>
  );
}
