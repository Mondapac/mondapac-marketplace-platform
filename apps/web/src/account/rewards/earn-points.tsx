'use client';

import { useLocale, useTranslations } from 'next-intl';
import { isolate } from '../../i18n/bidi.ts';
import { Icon } from '../../icons/icon.tsx';
import type { Money } from '../../storefront/types.ts';
import { pointsFor, shopPointsFor, useEarning, type ShopGoods } from './earning-api.ts';

/**
 * About how many points these goods give the signed-in buyer; nothing for anyone else, while the
 * program is off, and when the number is not known. `about`: a share paid with store credit gives none.
 */
export function EarnPoints({
  goods,
  shops,
  place,
}: {
  /** Goods after discounts, without delivery. */
  readonly goods: Money;
  /** The same goods by shop, for the extra points a shop gives. */
  readonly shops: readonly ShopGoods[];
  readonly place: 'product' | 'cart';
}) {
  const t = useTranslations('account.points');
  const locale = useLocale();
  const earning = useEarning(shops.map(({ sellerId }) => sellerId));
  if (earning === null || earning.currency !== goods.currency) return null;
  const extra = shopPointsFor(earning, shops);
  const count = pointsFor(earning, goods.amount) + extra;
  if (count === 0) return null;
  return (
    <p className="pt-earn">
      <Icon name="gift" />
      <span>
        {t(`earn-${place}`, { count, name: isolate(earning.name, locale) })}
        {extra === 0 ? null : <small>{t(`earn-${place}-extra`, { count: extra })}</small>}
      </span>
    </p>
  );
}
