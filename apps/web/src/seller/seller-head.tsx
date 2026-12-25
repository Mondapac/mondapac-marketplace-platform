import { useLocale, useTranslations } from 'next-intl';
import { FollowControl } from '../account/follow-button.tsx';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { SellerLogo } from '../product/seller-logo.tsx';
import type { SellerShop } from '../storefront/types.ts';
import { BannerPicture } from './store-picture.tsx';
import { Ring } from './rings.tsx';
import { StoreStatus } from '../store-hours/store-hours-view.tsx';
import type { StoreHours } from '../store-hours/store-hours.ts';
import { ShareMenu } from './share-menu.tsx';

// The seller page's header card (design option B, john 6 Dec 2026): the neutral banner, then an
// identity row: the logo (half over the banner), the name with its line, the store's first About
// sentence and the follow gift, and at the row end the actions (privacy note, Follow, Share). Under
// a divider, the facts as chips and the performance rings. The logo and the banner are decoration
// beside the h1, so their alt text is empty.

/** The first sentence of the store's About text; empty when there is none. */
export function firstSentence(about: string | undefined): string {
  const text = (about ?? '').replace(/\s+/g, ' ').trim();
  const end = /[.!?\u061F\u06D4\u3002](?=\s|$)/.exec(text);
  return end === null ? text : text.slice(0, end.index + 1);
}

export function SellerHead({
  shop,
  ratingsShown,
  hours,
}: {
  readonly shop: SellerShop;
  readonly ratingsShown: boolean;
  /** Absent while they are not known or the Market does not use them. */
  readonly hours?: StoreHours | undefined;
}) {
  const t = useTranslations('seller');
  const tp = useTranslations('product');
  const locale = useLocale();
  const rated = shop.ratings !== undefined && shop.ratings.count > 0;
  const about = firstSentence(shop.about);
  return (
    <header className="shop-head">
      <BannerPicture image={shop.banner} />
      <div className="shop-body">
        <div className="shop-id">
          <SellerLogo logo={shop.logo} image={shop.logoImage} />
          <div className="shop-title">
            <h1>{shop.name}</h1>
            <p className="shop-meta">
              <span>
                <Icon name="pin" />
                {shop.location}
              </span>
              <span>
                <Icon name="clock" />
                {t('selling-since', { year: String(shop.sellingSince) })}
              </span>
            </p>
            <StoreStatus hours={hours} ahead message />
          </div>
          {about === '' ? null : (
            <p className="shop-about-line" dir="auto">
              {about}
            </p>
          )}
          <FollowControl
            sellerId={shop.sellerId}
            storeName={shop.name}
            slug={shop.id}
            variant="page"
            after={<ShareMenu name={shop.name} path={`/s/${shop.id}`} />}
          />
        </div>
        <div className="shop-band">
          <ul className="shop-chips">
            {(shop.certificates ?? []).map((c) => (
              <li key={c.type}>
                <Icon name="check" />
                {tp('certificate-checked', { name: c.name })}
              </li>
            ))}
            {rated ? null : (
              <li className="new">
                <Icon name="info" />
                {t('new-seller')}
              </li>
            )}
            {shop.minimumUnknown ? null : (
              <li>
                <Icon name="receipt" />
                {shop.minimumOrder
                  ? t('minimum', { amount: formatMoney(shop.minimumOrder, locale) })
                  : t('no-minimum')}
              </li>
            )}
          </ul>
          {ratingsShown && rated ? (
            <div className="shop-rings" role="group" aria-label={t('performance')}>
              <Ring label={t('satisfaction')} value={shop.ratings.satisfaction} />
              <Ring label={t('arrived-ok')} value={shop.ratings.onTime} />
              <Ring label={t('as-described')} value={shop.ratings.asDescribed} />
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
