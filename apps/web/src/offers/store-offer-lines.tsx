import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { formatInstantDay } from '../format/instant.ts';
import { formatMoney } from '../format/money.ts';
import { isolate, ltr } from '../i18n/bidi.ts';
import { intlLocale } from '../i18n/locale.ts';
import { Icon } from '../icons/icon.tsx';
import { productHref } from '../storefront/links.ts';
import type { StoreOfferLine } from '../storefront/store-offers.ts';
import type { Money } from '../storefront/types.ts';

// The stores' own offers as short lines ("Buy 2, get 1 free"), on the Offers page and on the
// Offers tab of a store (marketing plan PR 2.6). The words are written here from the offer's own
// facts, with every limit it has; the name a seller gave it is never shown. What a buyer pays is
// worked out in the cart only, so the block says so.

/** The lines in view before "Show all" (a full row on a wide screen). */
const SHOWN = 3;

type Words = ReturnType<typeof useTranslations<'offers'>>;

/** What the offer gives, in one short sentence. */
function sentenceOf(
  line: StoreOfferLine,
  t: Words,
  money: (value: Money) => string,
  percent: (bps: number) => string,
): string {
  const { reward } = line;
  const amount = reward.kind === 'percent' ? percent(reward.bps) : money(reward.amount);
  switch (line.kind) {
    case 'buy-get': {
      const counts = { buy: line.buyQty ?? 0, get: line.getQty ?? 0 };
      if (reward.kind === 'fixed') return t('line-buy-get-amount', { ...counts, amount });
      return reward.bps === 10_000
        ? t('line-buy-get-free', counts)
        : t('line-buy-get', { ...counts, amount });
    }
    case 'multi-buy':
      return t(line.productCount === 1 ? 'line-multi-buy' : 'line-multi-buy-any', {
        count: line.groupQty ?? 0,
        price: amount,
      });
    case 'bundle':
      return t('line-bundle', { amount });
    case 'cart':
      return line.minSpend === null
        ? t('line-cart', { amount })
        : t('line-cart-min', { amount, min: money(line.minSpend) });
    default:
      return t('line-sale', { amount });
  }
}

/** The limits of the offer, each a short phrase; the ones the sentence already says are left out. */
function limitsOf(
  line: StoreOfferLine,
  t: Words,
  money: (value: Money) => string,
  percent: (bps: number) => string,
): string[] {
  const { cap, minSpend, usesPerCustomer, timesPerOrder, maxShareBps } = line;
  // Over units of one item the offer is what it says; a different, cheaper item is held to the share.
  const mixed = line.kind === 'buy-get' && line.reward.kind === 'percent';
  return [
    minSpend === null || line.kind === 'cart' ? null : t('line-min', { amount: money(minSpend) }),
    cap === null ? null : t('line-cap', { amount: money(cap) }),
    line.kind === 'buy-get' && line.productCount !== 1 ? t('line-cheapest') : null,
    maxShareBps === null
      ? null
      : t(mixed ? 'line-max-share-mixed' : 'line-max-share', { percent: percent(maxShareBps) }),
    line.limitedUnits ? t('line-limited') : null,
    timesPerOrder === null ? null : t('line-per-order', { count: timesPerOrder }),
    usesPerCustomer === null ? null : t('line-per-customer', { count: usesPerCustomer }),
    line.combinable ? null : t('line-alone'),
  ].filter((part): part is string => part !== null);
}

function Goods({ line }: { readonly line: StoreOfferLine }) {
  const t = useTranslations('offers');
  if (line.productCount === 0) return <p className="ofl-goods">{t('line-any')}</p>;
  const more = line.productCount - line.products.length;
  return (
    <p className="ofl-goods">
      {line.products.map((product, index) => (
        <span key={product.id}>
          {index === 0 ? null : (
            <span className="ofl-dot" aria-hidden="true">
              {' · '}
            </span>
          )}
          <Link href={productHref(product.id, product.name)}>
            <bdi>{product.name}</bdi>
            {product.quantity === null || product.quantity === 1 ? null : (
              <>
                {' '}
                <span className="num">{t('line-quantity', { count: product.quantity })}</span>
              </>
            )}
          </Link>
        </span>
      ))}
      {more > 0 ? <span> {t('line-more', { count: more })}</span> : null}
    </p>
  );
}

function Line({ line, withStore }: { readonly line: StoreOfferLine; readonly withStore: boolean }) {
  const t = useTranslations('offers');
  const locale = useLocale();
  const money = (value: Money) => formatMoney(value, locale, { whole: true });
  const percent = (bps: number) =>
    ltr(
      new Intl.NumberFormat(intlLocale(locale), {
        style: 'percent',
        maximumFractionDigits: 2,
      }).format(bps / 10_000),
      locale,
    );
  const limits = limitsOf(line, t, money, percent);
  return (
    <li className="ofl">
      <h3>{sentenceOf(line, t, money, percent)}</h3>
      <Goods line={line} />
      {limits.length === 0 ? null : <p className="ofl-limits">{limits.join(' · ')}</p>}
      {line.endsAt === null ? null : (
        <p className="ofl-limits num">
          {t('line-ends', {
            // The end is the first moment it no longer runs: the last day is the one before it.
            date: formatInstantDay(
              new Date(Date.parse(line.endsAt) - 1).toISOString(),
              locale,
              true,
              line.timeZone,
            ),
          })}
        </p>
      )}
      {withStore ? (
        <Link className="ofl-store" href={`/s/${encodeURIComponent(line.store)}`}>
          <Icon name="store" />
          <span className="sr-only">{t('line-store')} </span>
          {isolate(line.storeName, locale)}
        </Link>
      ) : null}
    </li>
  );
}

const keyOf = (line: StoreOfferLine, index: number) => `${line.store}|${line.kind}|${index}`;

export function StoreOfferLines({
  lines,
  title,
  withStore = true,
}: {
  readonly lines: readonly StoreOfferLine[];
  readonly title: string;
  /** False on the store's own page, where the store needs no name. */
  readonly withStore?: boolean;
}) {
  const t = useTranslations('offers');
  if (lines.length === 0) return null;
  const list = (part: readonly StoreOfferLine[]) => (
    <ul>
      {part.map((line, index) => (
        <Line key={keyOf(line, index)} line={line} withStore={withStore} />
      ))}
    </ul>
  );
  const rest = lines.slice(SHOWN);
  return (
    <section className="ofls" aria-label={title}>
      <div className="ofls-head">
        <h2>{title}</h2>
        <p>{t('lines-note')}</p>
      </div>
      {list(lines.slice(0, SHOWN))}
      {rest.length === 0 ? null : (
        <details>
          <summary>
            <span className="ofls-more">{t('lines-more', { count: rest.length })}</span>
            <span className="ofls-less">{t('lines-less')}</span>
            <Icon name="chevd" />
          </summary>
          {list(rest)}
        </details>
      )}
    </section>
  );
}
