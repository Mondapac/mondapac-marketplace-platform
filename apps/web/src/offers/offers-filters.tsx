import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { FilterChips, type Chip } from '../catalog/filter-chips.tsx';
import { isolate } from '../i18n/bidi.ts';
import { Icon } from '../icons/icon.tsx';
import type { OffersChoice, OffersFacets } from '../storefront/offers.ts';
import { offersHref, withOffersChoice, type OffersFilter } from './offers-filter.ts';

// The filters of the Offers page: chips by category and by the area of the store, each with the
// products under it, and the store the list is narrowed to (a store's page links here) as a chip to
// take off. Every choice is in the address, on page 1. A group with one choice only is left out.

export function OffersFilters({
  filter,
  facets,
  storeName,
}: {
  readonly filter: OffersFilter;
  readonly facets: OffersFacets;
  readonly storeName?: string | undefined;
}) {
  const t = useTranslations('offers');
  const tc = useTranslations('catalog');
  const locale = useLocale();
  const chipsOf = (key: 'category' | 'area', choices: readonly OffersChoice[]): Chip[] => {
    const current = filter[key];
    if (choices.length < 2 && current === undefined) return [];
    return [
      {
        label: tc('all'),
        href: offersHref(withOffersChoice(filter, key, undefined)),
        current: current === undefined,
      },
      ...choices.map(({ value, name, count }) => ({
        label: name,
        href: offersHref(withOffersChoice(filter, key, value)),
        current: current === value,
        count: tc('chip-count', { count }),
        countLabel: tc('products-total', { count }),
      })),
    ];
  };
  const groups = [
    { key: 'category', label: t('by-category'), chips: chipsOf('category', facets.categories) },
    { key: 'area', label: t('by-area'), chips: chipsOf('area', facets.areas) },
  ].filter(({ chips }) => chips.length > 0);
  if (groups.length === 0 && filter.store === undefined) return null;
  const store = storeName === undefined ? t('one-store') : isolate(storeName, locale);
  return (
    <div className="offers-filters">
      {filter.store === undefined ? null : (
        <div className="act" role="group" aria-label={tc('active-filters')}>
          <Link
            href={offersHref(withOffersChoice(filter, 'store', undefined))}
            scroll={false}
            aria-label={tc('remove-filter', { name: store })}
          >
            {store}
            <Icon name="close" />
          </Link>
        </div>
      )}
      {groups.map(({ key, label, chips }) => (
        <div key={key} className="offers-group">
          <p aria-hidden="true">{label}</p>
          <FilterChips
            label={label}
            chips={chips}
            more={tc('show-more-subcategories')}
            less={tc('show-less-subcategories')}
          />
        </div>
      ))}
    </div>
  );
}
