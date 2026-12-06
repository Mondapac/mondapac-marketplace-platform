'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { SellerLogo } from '../product/seller-logo.tsx';
import { useStore } from '../shell/store-context.tsx';
import { storeImageSrc } from '../storefront/real-sellers.ts';
import {
  readFollowedStores,
  readStoreCover,
  type FollowedStore,
  type StoreCover,
} from './follow-api.ts';
import { Shelf } from './shelf.tsx';

/** The most cards the "Stores you follow" row shows; See all opens My stores. */
export const MOST_STORES = 8;

/** The stores the row shows: the public ones of the first page, newest follow first. */
export function storesToShow(items: readonly FollowedStore[]): readonly FollowedStore[] {
  return items.filter((row) => row.slug !== null && row.name !== null).slice(0, MOST_STORES);
}

type Phase =
  | { readonly kind: 'loading' }
  | { readonly kind: 'hidden' }
  | { readonly kind: 'ready'; readonly stores: readonly FollowedStore[] };

/**
 * "Stores you follow" on the account home (PR 2 of the "You" hub): one card per followed store
 * that is public now, sideways, with the store's banner (else the brand colours), its logo, name
 * and area; the card opens the store. The area and banner come from each store's public read; a
 * read that fails leaves the card with the colours and no area. Hidden while the buyer follows no
 * public store, without the live API, or when the list cannot be read (My stores says why). The
 * "N new this week" chip waits for its backend (FE-20261206-followed-store-new-products-count).
 */
export function YouStores() {
  const t = useTranslations('account.you.stores');
  const { live, customer } = useStore();
  const signedIn = customer !== null;
  const [phase, setPhase] = useState<Phase>(
    live && signedIn ? { kind: 'loading' } : { kind: 'hidden' },
  );
  const [covers, setCovers] = useState<Readonly<Record<string, StoreCover>>>({});

  useEffect(() => {
    if (!live || !signedIn) {
      setPhase({ kind: 'hidden' });
      return;
    }
    let gone = false;
    void (async () => {
      const read = await readFollowedStores(null);
      if (gone) return;
      const stores = read.kind === 'ok' ? storesToShow(read.value.items) : [];
      setPhase(stores.length === 0 ? { kind: 'hidden' } : { kind: 'ready', stores });
      await Promise.all(
        stores.map(async (row) => {
          if (row.slug === null) return;
          const cover = await readStoreCover(row.slug);
          if (!gone && cover.kind === 'ok')
            setCovers((current) => ({ ...current, [row.sellerId]: cover.value }));
        }),
      );
    })();
    return () => {
      gone = true;
    };
  }, [live, signedIn]);

  if (phase.kind === 'hidden') return null;
  return (
    <Shelf id="you-stores" title={t('title')} seeAll={{ href: '/account/stores', label: t('all') }}>
      {phase.kind === 'loading'
        ? [0, 1, 2].map((n) => (
            <li className="you-card you-sc you-skel" key={n} aria-hidden="true" />
          ))
        : phase.stores.map((row) => (
            <StoreCard key={row.sellerId} row={row} cover={covers[row.sellerId]} />
          ))}
      {phase.kind === 'loading' ? (
        <li className="sr-only" role="status">
          {t('loading')}
        </li>
      ) : null}
    </Shelf>
  );
}

function StoreCard({
  row,
  cover,
}: {
  readonly row: FollowedStore;
  readonly cover: StoreCover | undefined;
}) {
  const areas = useTranslations('areas');
  if (row.slug === null || row.name === null) return null;
  const logo =
    row.logoId === null
      ? undefined
      : { src: storeImageSrc(row.slug, row.logoId, 'small'), width: 64, height: 64 };
  const area = cover !== undefined && areas.has(cover.areaCode) ? areas(cover.areaCode) : null;
  return (
    <li className="you-card you-sc">
      <Link href={`/s/${row.slug}`}>
        <span className="you-sc-cover" aria-hidden="true">
          {cover?.bannerId ? (
            <img
              src={storeImageSrc(row.slug, cover.bannerId, 'small')}
              alt=""
              loading="lazy"
              decoding="async"
              onError={(event) => {
                // A banner that does not load leaves the brand colours, not a broken picture.
                event.currentTarget.hidden = true;
              }}
            />
          ) : null}
        </span>
        <span className="you-sc-logo">
          <SellerLogo logo={undefined} image={logo} />
        </span>
        <b>{row.name}</b>
        {area === null ? null : <span className="you-meta">{area}</span>}
      </Link>
    </li>
  );
}
