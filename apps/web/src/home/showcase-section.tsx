import { useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { formatMoney } from '../format/money.ts';
import { CategoryArt } from '../icons/category-icon.tsx';
import { Icon } from '../icons/icon.tsx';
import type { CSSProperties } from 'react';
import type { ShowcaseCard, ShowcaseView } from '../storefront/types.ts';
import { CardPhoto } from './card-photo.tsx';
import { cardHref, ProductCard } from './product-card.tsx';
import { ShowcaseRow } from './showcase-row.tsx';
import { ShowcaseTimer } from './showcase-timer.tsx';

/**
 * One showcase of the library on the home page (CMS > Showcases): its head (icon, title, subtitle,
 * "Show all"), then the cards in one of four layouts. The look comes from the showcase itself: a
 * ready colour or a checked custom colour, regular or compact cards, and on which devices it shows.
 * The Tile row layout follows with brand and category showcases.
 */
export function ShowcaseSection({ view }: { readonly view: ShowcaseView }) {
  const t = useTranslations('home');
  const tBrowse = useTranslations('browse');
  const headingId = `${useId()}-sc`;
  // The automatic title comes from the site's own translated texts (the browse menu's, for the
  // sources it names); an admin's own title is shown as written.
  const title =
    view.titleKey === undefined
      ? view.title
      : view.titleKey === 'specials'
        ? tBrowse('specials')
        : view.titleKey === 'bestsellers'
          ? tBrowse('best-sellers')
          : view.titleKey === 'new-arrivals'
            ? tBrowse('new')
            : view.titleKey === 'top-rated'
              ? t('showcase-top-rated')
              : t('showcase-featured');
  const shared = view.layout === 'deal-band' ? sharedEnd(view.items) : undefined;
  const style: CSSProperties | undefined =
    view.colour.preset === 'custom'
      ? ({
          '--sc-bg': view.colour.background,
          '--sc-fg': view.colour.text,
        } as CSSProperties)
      : undefined;
  const cards = view.items.map((item) => (
    <li key={item.id}>
      <ProductCard
        product={item}
        showcase={{ ...view.card, timeLeft: view.card.timeLeft && shared === undefined }}
      />
    </li>
  ));
  const head = (
    <div className="sc-head">
      <div className="sc-title">
        {view.icon === undefined ? null : <Icon name={view.icon} />}
        <h2 id={headingId}>{title}</h2>
      </div>
      {view.subtitle === undefined ? null : <p className="sc-sub">{view.subtitle}</p>}
      {shared === undefined || !view.card.timeLeft ? null : (
        <ShowcaseTimer
          endsAt={shared}
          serverNow={view.card.serverNow}
          timeZone={view.card.timeZone}
        />
      )}
      {view.href === undefined ? null : (
        <Link className="sc-all" href={view.href} aria-label={t('show-all-of', { title })}>
          {t('show-all')}
          <Icon name="chevr" />
        </Link>
      )}
    </div>
  );
  const classes = [
    'sc',
    `sc-l-${view.layout}`,
    `sc-${view.colour.preset}`,
    view.compact ? 'sc-compact' : '',
    view.devices === 'all' ? '' : `sc-only-${view.devices}`,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <section className={classes} style={style} aria-labelledby={headingId}>
      {head}
      {view.layout === 'carousel' || view.layout === 'deal-band' ? (
        <ShowcaseRow label={title}>{cards}</ShowcaseRow>
      ) : view.layout === 'grid' ? (
        <ul className={`sc-grid sc-rows-${view.rows}`}>{cards}</ul>
      ) : (
        <Ranked view={view} />
      )}
    </section>
  );
}

/**
 * The instant every special of the band ends, when they all end together: only then is one shared
 * countdown true. Otherwise each card keeps its own time.
 */
export function sharedEnd(items: readonly ShowcaseCard[]): string | undefined {
  const ends = items.map((item) => item.specialEndsAt);
  const first = ends[0];
  if (first === undefined) return undefined;
  const at = Date.parse(first);
  return ends.every((e) => e !== undefined && Date.parse(e) === at) ? first : undefined;
}

/** A numbered list: a real ordered list, so a screen reader announces the place of each product. */
function Ranked({ view }: { readonly view: ShowcaseView }) {
  const t = useTranslations('home');
  const locale = useLocale();
  const ranked = view.items.some((item) => item.rank !== undefined);
  const List = ranked ? 'ol' : 'ul';
  return (
    <List className={`sc-rank sc-rows-${view.rows}`}>
      {view.items.map((item) => {
        const href = cardHref(item);
        const { price } = item;
        return (
          <li key={item.id}>
            {item.rank === undefined ? null : (
              <span className="sc-n num" aria-hidden="true">
                {item.rank}
              </span>
            )}
            <span className="sc-thumb">
              {item.imageUrl ? (
                <CardPhoto src={item.imageUrl} category={item.category} set={item.imageSet} />
              ) : (
                <CategoryArt code={item.category} />
              )}
            </span>
            <span className="sc-info">
              <Link href={href} className="sc-name">
                <bdi>{item.name}</bdi>
              </Link>
              {price === undefined ? null : (
                <span className="pr num">
                  <b className={item.onSpecial === true ? 'sp' : undefined}>
                    {item.priceFrom === true
                      ? t('price-from', { price: formatMoney(price, locale) })
                      : formatMoney(price, locale)}
                  </b>
                  {item.wasPrice ? (
                    <s>
                      <span className="sr-only">{t('regular-price')}</span>
                      {formatMoney(item.wasPrice, locale)}
                    </s>
                  ) : null}
                  <span className="gst">{t('including-gst')}</span>
                </span>
              )}
            </span>
          </li>
        );
      })}
    </List>
  );
}
