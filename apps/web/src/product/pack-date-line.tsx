import { useLocale, useTranslations } from 'next-intl';
import type { CartGroupLine, CartView } from '../cart/cart.ts';
import { unitKey } from '../cart/live-cart.ts';
import { formatDate } from '../format/date.ts';
import type { PackDate } from '../storefront/types.ts';

const DAY = { day: 'numeric', month: 'short', year: 'numeric' } as const;

/**
 * "Use by 31 Dec 2026": the date on the pack of what a near-expiry sale sells, shown with its price;
 * nothing for ordinary stock. `limited` adds that only some units have the price.
 */
export function PackDateLine({
  packDate,
  limited = false,
}: {
  readonly packDate: PackDate | undefined;
  readonly limited?: boolean;
}) {
  const t = useTranslations('pack-date');
  const locale = useLocale();
  if (packDate === undefined) return null;
  return (
    <span className="packd">
      <b>{t(packDate.kind, { date: formatDate(packDate.date, locale, DAY) })}</b>
      {limited ? <small>{t('limited')}</small> : null}
    </span>
  );
}

/** The same on a line of the cart, with how many of its units have the date when not all do. */
export function CartLinePackDate({
  view,
  line,
}: {
  readonly view: CartView;
  readonly line: CartGroupLine;
}) {
  const t = useTranslations('pack-date');
  const locale = useLocale();
  const found = view.packDates.find((entry) => unitKey(entry) === line.id);
  if (found === undefined) return null;
  const date = formatDate(found.date, locale, DAY);
  return (
    <span className="packd">
      <b>
        {found.units < line.quantity
          ? t(`some-${found.kind}`, { units: found.units, total: line.quantity, date })
          : t(found.kind, { date })}
      </b>
    </span>
  );
}
