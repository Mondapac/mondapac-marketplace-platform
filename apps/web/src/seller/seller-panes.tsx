import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { OpeningHoursBox } from '../store-hours/store-hours-view.tsx';
import type { StoreHours } from '../store-hours/store-hours.ts';
import type { SellerCertificate, SellerShop } from '../storefront/types.ts';

// The About and Certificates tabs of the seller page. No seller contact details: orders, delivery
// problems and refunds go through Mondapac. A certificate shows only its type and what the type means:
// which certificate, from whom and until when stays between the seller and the platform.

function Note({ children }: { readonly children: string }) {
  return (
    <p className="shop-note">
      <Icon name="info" />
      <span>{children}</span>
    </p>
  );
}

function Facts({
  rows,
}: {
  readonly rows: readonly (readonly [string, string | undefined, boolean?])[];
}) {
  return (
    <dl className="shop-facts">
      {rows
        .flatMap(([term, value, numeric]) =>
          // A fact the seller read does not know yet is left out.
          value === undefined ? [] : [[term, value, numeric] as const],
        )
        .map(([term, value, numeric]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd className={numeric ? 'num' : undefined}>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

export function AboutPane({
  shop,
  hours,
}: {
  readonly shop: SellerShop;
  readonly hours?: StoreHours | undefined;
}) {
  const t = useTranslations('seller');
  const locale = useLocale();
  return (
    <div className="shop-boxes">
      {shop.about === undefined ? null : (
        <section className="shop-box">
          <h2>{t('about', { name: shop.name })}</h2>
          <p className="shop-text shop-about" dir="auto">
            {shop.about}
          </p>
        </section>
      )}
      <section className="shop-box">
        <h2>{t('details')}</h2>
        <Facts
          rows={[
            [t('business'), shop.businessCheck],
            [t('location-label'), shop.location],
            [t('since-label'), String(shop.sellingSince)],
            [
              t('minimum-label'),
              shop.minimumUnknown
                ? undefined
                : shop.minimumOrder
                  ? formatMoney(shop.minimumOrder, locale)
                  : t('no-minimum'),
              shop.minimumOrder !== undefined,
            ],
            [t('delivers-to'), shop.deliversTo],
          ]}
        />
        <Note>{t('through-mondapac')}</Note>
      </section>
      <OpeningHoursBox hours={hours} />
    </div>
  );
}

export function CertificatesPane({
  shop,
  certificates,
}: {
  readonly shop: SellerShop;
  readonly certificates: readonly SellerCertificate[];
}) {
  const t = useTranslations('seller');
  if (certificates.length === 0)
    return (
      <section className="shop-box">
        <h2>{t('certificates')}</h2>
        <p className="shop-text">{t('no-certificates', { name: shop.name })}</p>
        <Note>{t('no-certificates-note')}</Note>
      </section>
    );
  return (
    <div className="shop-boxes">
      <div className="shop-certs">
        {certificates.map((c) => (
          <section key={c.type} className="shop-box">
            <h2>{t('certificate', { name: c.name })}</h2>
            <span className="shop-ok">
              <Icon name="check" />
              {t('in-date')}
            </span>
            {c.description === undefined ? null : (
              // The type may have no text in the page's language yet, so the text sets its own way.
              <p className="shop-text" dir="auto">
                {c.description}
              </p>
            )}
          </section>
        ))}
      </div>
      <section className="shop-box">
        <h2>{t('how-we-check')}</h2>
        <p className="shop-text">{t('how-we-check-body')}</p>
        <Note>{t('no-rulings')}</Note>
      </section>
    </div>
  );
}
