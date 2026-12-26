'use client';

import { Button, SearchField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import { SELLER_LIST_PATH } from '../sellers/types.ts';
import { POSTCODE_MAX } from '../sellers/seller-map-filters.ts';
import { ROW_LINK } from './side-cards.tsx';
import type { OpenOutcome, PostcodeAt } from './use-seller-map.ts';

interface Store {
  readonly sellerId: string;
  readonly storeName: string | null;
}
interface StoreList {
  readonly items: readonly Store[];
  readonly total: number | null;
}
const STORES = 6;
const MIN_NAME = 2;
/** A postcode has a digit; "kabul bread" is a store. */
const looksLikePostcode = (text: string): boolean =>
  /\d/.test(text) && /^[\p{L}\d][\p{L}\d -]{1,9}$/u.test(text);

type Answer =
  | { readonly kind: 'stores'; readonly stores: readonly Store[]; readonly more: boolean }
  | { readonly kind: 'message'; readonly text: string; readonly store?: Store };

/**
 * "Find a postcode or store": a postcode opens on the map; a name lists the stores it matches, and
 * the chosen one's postcode opens. What is typed is sent in a body, never in an address.
 */
export function FindBox({
  csrfToken,
  postcodeLabel,
  onOpen,
}: {
  readonly csrfToken: string;
  readonly postcodeLabel: string;
  readonly onOpen: (at: PostcodeAt) => Promise<OpenOutcome>;
}) {
  const t = useTranslations('analytics.seller-map.find');
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const call = useRef(0);
  const listId = useId();

  useEffect(() => {
    if (answer === null) return undefined;
    const outside = (event: PointerEvent) => {
      if (box.current?.contains(event.target as Node) === false) setAnswer(null);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [answer]);

  const say = (message: string, store?: Store) =>
    setAnswer({ kind: 'message', text: message, ...(store === undefined ? {} : { store }) });

  const openAt = async (at: PostcodeAt, store?: Store): Promise<OpenOutcome> => {
    const outcome = await onOpen(at);
    if (outcome === 'opened' || outcome === 'stale') setAnswer(null);
    else if (outcome === 'not-found') say(t('postcode-not-found', { label: postcodeLabel }));
    else if (outcome === 'no-match') say(t('no-match'));
    else if (outcome === 'not-on-map') say(t('store-not-on-map'), store);
    else say(outcome === 'denied' ? t('denied') : t('failed'));
    return outcome;
  };

  /** False when no store has the name. */
  const findStores = async (name: string): Promise<boolean> => {
    const result = await callApi<StoreList>(
      'POST',
      SELLER_LIST_PATH,
      {
        view: 'all',
        q: name,
        sort: 'name',
        direction: 'asc',
        paging: 'prev-next',
        page: 1,
        pageSize: 25,
      },
      csrfToken,
    );
    if (!result.ok) {
      say(result.failure.code === 'search.too-broad' ? t('too-broad') : t('failed'));
      return true;
    }
    const { items } = result.body;
    if (items.length === 0) return false;
    setAnswer({ kind: 'stores', stores: items.slice(0, STORES), more: items.length > STORES });
    return true;
  };

  const choose = async (store: Store) => {
    setBusy(true);
    await openAt({ sellerId: store.sellerId }, store);
    setBusy(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const typed = text.trim();
    if (typed.length < MIN_NAME) {
      say(t('too-short'));
      return;
    }
    const mine = (call.current += 1);
    setBusy(true);
    if (!looksLikePostcode(typed)) {
      if (!(await findStores(typed))) say(t('store-not-found'));
    } else {
      const outcome = await openAt({ postcode: typed });
      // "Shop 786" can be a store too; its answer replaces "not found" only when there is one.
      if (outcome === 'not-found' || outcome === 'no-match') await findStores(typed);
    }
    if (mine === call.current) setBusy(false);
  };

  return (
    <div
      ref={box}
      className="relative w-full sm:w-84 xl:w-96"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || answer === null) return;
        event.stopPropagation();
        setAnswer(null);
        box.current?.querySelector('input')?.focus();
      }}
    >
      <form onSubmit={(event) => void submit(event)} className="flex gap-2">
        <SearchField
          label={t('label', { label: postcodeLabel.toLowerCase() })}
          placeholder={t('label', { label: postcodeLabel.toLowerCase() })}
          value={text}
          maxLength={Math.max(100, POSTCODE_MAX)}
          className="min-w-0 flex-1"
          onChange={(event) => {
            setText(event.target.value);
            setAnswer(null);
          }}
        />
        <Button type="submit" variant="secondary" loading={busy}>
          {t('submit')}
        </Button>
      </form>
      <div role="status">
        {answer === null ? null : (
          <div
            id={listId}
            className="absolute inset-x-0 top-full z-20 mt-1 rounded-md border border-line bg-surface p-3 text-sm shadow-(--mp-shadow-elevation-floating)"
          >
            {answer.kind === 'message' ? (
              <p>
                {answer.text}
                {answer.store === undefined ? null : (
                  <>
                    {' '}
                    <a className={ROW_LINK} href={`/sellers/${answer.store.sellerId}`}>
                      {t('open-store', { name: answer.store.storeName ?? t('no-name') })}
                    </a>
                  </>
                )}
              </p>
            ) : (
              <>
                <p className="mb-1 text-fg-muted">{t('choose')}</p>
                <ul>
                  {answer.stores.map((store) => (
                    <li key={store.sellerId}>
                      <button
                        type="button"
                        disabled={busy}
                        className="min-h-9 w-full break-words max-lg:min-h-11 rounded-md px-2 py-1.5 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-focus"
                        onClick={() => void choose(store)}
                      >
                        {store.storeName ?? t('no-name')}
                      </button>
                    </li>
                  ))}
                </ul>
                {answer.more ? <p className="mt-1 text-xs text-fg-muted">{t('more')}</p> : null}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
