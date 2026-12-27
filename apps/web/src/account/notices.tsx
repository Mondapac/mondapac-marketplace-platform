'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { readMyReviews } from '../reviews/reviews-api.ts';
import { useStore } from '../shell/store-context.tsx';
import { AccountEmpty, AccountFrame, useDay } from './account-area.tsx';
import { useAccount } from './account-state.tsx';
import {
  markNoticesRead,
  readNotices,
  readUnreadNotices,
  type BuyerNotice,
  type NoticeKind,
} from './notices-api.ts';

// The buyer's notices (reviews v2 phase 5): what happened to their own reviews, on the account's
// Notifications page, and the unread count beside its menu entry. Opening the page marks them read.

// ---- the unread count, shared by the rail, the drawer and the phone menu ----------------------

let unread = 0;
let readAt = 0;
let reading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

function setUnread(count: number): void {
  unread = count;
  tell();
}

/** Reads the count once a minute at most, for every menu together. */
function refreshUnread(): void {
  const now = Date.now();
  if (reading !== null || now - readAt < 60_000) return;
  readAt = now;
  reading = readUnreadNotices()
    .then((result) => setUnread(result.kind === 'ok' ? result.value : 0))
    .finally(() => {
      reading = null;
    });
}

/** Forgets the count (sign-out; tests). */
export function forgetUnreadNotices(): void {
  unread = 0;
  readAt = 0;
  tell();
}

/** The signed-in buyer's unread notices; 0 signed out, in sample mode or when it cannot be read. */
export function useUnreadNotices(): number {
  const { live, customer } = useStore();
  const count = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => unread,
    () => 0,
  );
  useEffect(() => {
    if (live && customer !== null) refreshUnread();
    // Signed out: the next buyer of this browser starts from a fresh read.
    else if (customer === null && readAt !== 0) forgetUnreadNotices();
  }, [live, customer]);
  return live && customer !== null ? count : 0;
}

/** The count beside a menu entry, with words for a screen reader; nothing at 0. */
export function UnreadCount({ count }: { readonly count: number }) {
  const t = useTranslations('notices');
  if (count <= 0) return null;
  return (
    <span className="ac-count">
      <span aria-hidden="true">{count > 99 ? '99+' : count}</span>
      <span className="sr-only">{t('unread', { count })}</span>
    </span>
  );
}

// ---- the page ---------------------------------------------------------------------------------

const KIND_KEY: Readonly<Record<NoticeKind, string>> = {
  'customer.review-published': 'published',
  'customer.review-held': 'held',
  'customer.review-held-disputed': 'held-disputed',
  'customer.review-hidden': 'hidden',
  'customer.review-removed': 'removed',
  'customer.review-restored': 'restored',
  'customer.review-replied': 'replied',
  'customer.review-helpful': 'helpful',
};

const TONE: Readonly<Record<NoticeKind, string>> = {
  'customer.review-published': 'ok',
  'customer.review-held': 'wait',
  'customer.review-held-disputed': 'wait',
  'customer.review-hidden': 'no',
  'customer.review-removed': 'no',
  'customer.review-restored': 'ok',
  'customer.review-replied': 'go',
  'customer.review-helpful': 'ok',
};

type PageState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | {
      readonly kind: 'ready';
      readonly items: readonly BuyerNotice[];
      readonly next: string | null;
    };

/** The product names the account holds, by product id, through the buyer's own reviews. */
function useProductNames(live: boolean): ReadonlyMap<string, string> {
  const { orders } = useAccount();
  const [offers, setOffers] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!live) return;
    let current = true;
    void readMyReviews().then((result) => {
      if (!current || result.kind !== 'ok') return;
      setOffers(
        new Map(
          result.value.reviews.map((review) => [
            review.productId.toLowerCase(),
            review.offerId.toLowerCase(),
          ]),
        ),
      );
    });
    return () => {
      current = false;
    };
  }, [live]);
  return useMemo(() => {
    const byOffer = new Map<string, string>();
    for (const order of orders)
      for (const part of order.parts)
        for (const line of part.lines) {
          // A sell unit's key is "<offer id>:<variant id>".
          const offer = line.offerId.split(':')[0];
          if (offer !== undefined) byOffer.set(offer.toLowerCase(), line.name);
        }
    const names = new Map<string, string>();
    for (const [product, offer] of offers) {
      const name = byOffer.get(offer);
      if (name !== undefined) names.set(product, name);
    }
    return names;
  }, [orders, offers]);
}

/** Notifications: what happened to the buyer's reviews, newest first. */
export function AccountNotices() {
  const t = useTranslations('notices');
  const why = useTranslations('reviews.why');
  const { source } = useAccount();
  const live = source.live;
  const day = useDay();
  const names = useProductNames(live);
  const [state, setState] = useState<PageState>(
    live ? { kind: 'loading' } : { kind: 'ready', items: [], next: null },
  );
  const [more, setMore] = useState(false);

  useEffect(() => {
    if (!live) return;
    let current = true;
    void readNotices(null).then((result) => {
      if (!current) return;
      if (result.kind !== 'ok') {
        setState({ kind: 'failed' });
        return;
      }
      setState({ kind: 'ready', items: result.value.items, next: result.value.next });
      // Seen now: the page keeps showing which were new, the menus drop the count.
      if (result.value.items.some((item) => !item.read)) {
        void markNoticesRead().then((marked) => {
          if (marked.kind === 'ok') setUnread(0);
        });
      }
    });
    return () => {
      current = false;
    };
  }, [live]);

  const loadMore = (before: string) => {
    setMore(true);
    void readNotices(before).then((result) => {
      setMore(false);
      if (result.kind !== 'ok') return;
      setState((now) =>
        now.kind === 'ready'
          ? { kind: 'ready', items: [...now.items, ...result.value.items], next: result.value.next }
          : now,
      );
    });
  };

  if (state.kind === 'loading') {
    return (
      <AccountFrame title={t('title')}>
        <p role="status">{t('loading')}</p>
      </AccountFrame>
    );
  }
  if (state.kind === 'failed') {
    return (
      <AccountFrame title={t('title')}>
        <AccountEmpty icon="bag" title={t('failed')}>
          <p>{t('failed-body')}</p>
        </AccountEmpty>
      </AccountFrame>
    );
  }
  if (state.items.length === 0) {
    return (
      <AccountFrame title={t('title')}>
        <AccountEmpty icon="bag" title={t('empty')}>
          <p>{t('empty-body')}</p>
        </AccountEmpty>
      </AccountFrame>
    );
  }
  return (
    <AccountFrame title={t('title')}>
      <section className="ac-card" aria-labelledby="nt-list">
        <h2 id="nt-list" className="sr-only">
          {t('title')}
        </h2>
        <ul className="nt-list">
          {state.items.map((notice) => {
            const key = KIND_KEY[notice.kind];
            const product = names.get(notice.productId.toLowerCase()) ?? t('a-product');
            const removedOrHidden =
              notice.kind === 'customer.review-hidden' || notice.kind === 'customer.review-removed';
            return (
              <li key={notice.id} className={notice.read ? undefined : 'new'}>
                <div className="nt-head">
                  <span className={`ac-badge ${TONE[notice.kind]}`}>{t(`badge.${key}`)}</span>
                  {notice.read ? null : <span className="nt-new">{t('new')}</span>}
                  <small>{day(notice.createdAt.slice(0, 10))}</small>
                </div>
                {/* The sentence is the link to the buyer's reviews, where the review is. */}
                <Link className="nt-text" href="/account/reviews">
                  {t(`text.${key}`, { product, count: notice.count ?? 0 })}
                </Link>
                {removedOrHidden ? (
                  <p className="nt-why">
                    {why(notice.reason ?? 'unknown')}{' '}
                    <Link href="/review-policy">{t('policy')}</Link>
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
        {state.next === null ? null : (
          <button
            className="btn ghost"
            type="button"
            disabled={more}
            onClick={() => loadMore(state.next!)}
          >
            {t('more')}
          </button>
        )}
      </section>
    </AccountFrame>
  );
}
