'use client';

import { useTranslations } from 'next-intl';
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useCouponTitle } from '../../cart/coupon-list.tsx';
import { useStore } from '../../shell/store-context.tsx';
import { addCode, type AddAnswer, type MyCoupon, type MyRewards } from './rewards-api.ts';
import { useChooseCoupon } from './use-coupon.ts';
import { useRewardWords } from './use-reward-words.ts';

/** The coupons shown before "See all": on a phone, and on a wider page. */
const SHOWN_PHONE = 3;
const SHOWN = 6;

/** A value of more letters than this is written smaller ("A$12.50"). */
const LONG = 6;

type Words = ReturnType<typeof useRewardWords>;

/** When a coupon ends or what became of it, on its ticket. */
function Badge({
  coupon,
  words: { t, dayOf, daysOf },
  now,
}: {
  readonly coupon: MyCoupon;
  readonly words: Words;
  readonly now: number;
}) {
  const { state, endsAt } = coupon;
  if (state === 'held') return <span className="rw-badge">{t('held')}</span>;
  if (state === 'used') return <span className="rw-badge">{t('used')}</span>;
  if (state === 'ended') {
    // One whose promotion ran out ends before its day.
    const day = endsAt !== null && Date.parse(endsAt) <= now ? dayOf(endsAt) : null;
    return <span className="rw-badge">{day === null ? t('ended') : t('ended-day', { day })}</span>;
  }
  const day = endsAt === null ? null : dayOf(endsAt);
  if (day === null) return null;
  const days = daysOf(endsAt, now);
  return days === null ? (
    <span className="rw-badge">{t('ends', { day })}</span>
  ) : (
    <span className="rw-badge soon">{t('ends-in', { days })}</span>
  );
}

function Ticket({
  coupon,
  words,
  now,
  chosen = false,
  className,
  onUse,
}: {
  readonly coupon: MyCoupon;
  readonly words: Words;
  readonly now: number;
  /** It is the one the next order takes. */
  readonly chosen?: boolean;
  readonly className?: string | undefined;
  readonly onUse?: (coupon: MyCoupon) => void;
}) {
  const { t, valueOf, nameOf, termsOf, codeOf } = words;
  const titleOf = useCouponTitle();
  const id = useId();
  const value = valueOf(coupon);
  const terms = termsOf(coupon);
  const code = codeOf(coupon);
  const isPast = coupon.state === 'used' || coupon.state === 'ended';
  return (
    <li className={['rw-tk', isPast ? 'past' : '', className ?? ''].join(' ').trim()}>
      <p className={value.length > LONG ? 'rw-val long' : 'rw-val'}>
        {coupon.reward.kind === 'free-delivery'
          ? value
          : t.rich('value', {
              value,
              small: (text) => <small>{text}</small>,
            })}
      </p>
      <div className="rw-tb">
        <div id={id}>
          <b>{nameOf(coupon)}</b>
          {terms === '' ? null : <span>{terms}</span>}
          {code === null ? null : <span>{code}</span>}
          {chosen ? <span className="rw-chosen">{t('chosen')}</span> : null}
        </div>
        <div className="rw-tf">
          <Badge coupon={coupon} words={words} now={now} />
          {coupon.state === 'ready' && onUse !== undefined ? (
            <button
              type="button"
              className="lnk"
              aria-label={t('use-named', { coupon: titleOf(coupon) })}
              aria-describedby={id}
              onClick={() => onUse(coupon)}
            >
              {t('use')}
            </button>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/** The code box: what the server says of a code goes under it, and a refused code stays in it. */
function CodeForm({
  onTry,
  onAdded,
}: {
  /** A code is being tried: what was said of the one before no longer stands. */
  readonly onTry: () => void;
  /** Reads the list again; the id is the added coupon's. */
  readonly onAdded: (id: string) => Promise<void>;
}) {
  const { t } = useRewardWords();
  const cart = useTranslations('cart');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();

  const wordsOf = ({ reason }: Extract<AddAnswer, { kind: 'refused' }>): string =>
    reason === 'failed'
      ? t('add-failed')
      : reason === 'no-saving'
        ? t('no-saving')
        : cart(`discount-refused-${reason}`);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (adding) return;
    onTry();
    const text = code.trim();
    if (text === '') {
      setError(t('add-empty'));
      input.current?.focus();
      return;
    }
    setAdding(true);
    setError(null);
    const answer = await addCode(text);
    if (answer.kind === 'added') {
      await onAdded(answer.id);
      setCode('');
    } else {
      setError(wordsOf(answer));
      input.current?.focus();
    }
    setAdding(false);
  };

  return (
    <form className="rw-add" noValidate onSubmit={(event) => void submit(event)}>
      <div>
        <label className="sr-only" htmlFor={id}>
          {t('enter-code')}
        </label>
        <input
          ref={input}
          id={id}
          value={code}
          placeholder={t('enter-code')}
          maxLength={64}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          dir="auto"
          readOnly={adding}
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : `${id}-e`}
          onChange={(event) => {
            setCode(event.target.value);
            setError(null);
          }}
        />
        <button type="submit" className="btn ghost" aria-disabled={adding}>
          {adding ? t('adding') : t('add')}
        </button>
      </div>
      {error === null ? null : (
        <p id={`${id}-e`} className="rw-err" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** The coupons could not be read. The button stays while they are read again, so the focus does too. */
export function CouponsFailed({ retry }: { readonly retry: () => Promise<unknown> }) {
  const { t } = useRewardWords();
  const [retrying, setRetrying] = useState(false);
  const again = async () => {
    setRetrying(true);
    await retry();
    setRetrying(false);
  };
  return (
    <section
      className="ac-card rw-coupons"
      id="coupons"
      aria-labelledby="rw-coupons-h"
      tabIndex={-1}
    >
      <h2 id="rw-coupons-h">{t('coupons-title')}</h2>
      <p className="rw-note" role="status">
        {t(retrying ? 'loading-coupons' : 'coupons-failed')}
      </p>
      <button
        type="button"
        className="lnk"
        aria-disabled={retrying}
        onClick={retrying ? undefined : () => void again()}
      >
        {t('retry')}
      </button>
    </section>
  );
}

/** "Coupons and vouchers": the ready ones first, then what waits in an order, then what is over. */
export function Coupons({
  rewards: { coupons, canAddCode },
  reload,
  now,
  focus,
}: {
  readonly rewards: MyRewards;
  readonly reload: () => Promise<boolean>;
  readonly now: number;
  /** Take the focus when it appears: it took the place of the button the buyer used. */
  readonly focus: boolean;
}) {
  const words = useRewardWords();
  const { t } = words;
  const titleOf = useCouponTitle();
  const choose = useChooseCoupon(words.timeZone);
  const { discount } = useStore();
  const [all, setAll] = useState(false);
  const [past, setPast] = useState(false);
  const [addedId, setAddedId] = useState<string | null>(null);
  // The success line goes with the next try; the added coupon keeps its place on top of the list.
  const [saysAdded, setSaysAdded] = useState(false);
  const id = useId();
  const section = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (focus) section.current?.focus();
  }, [focus]);

  const added = coupons.find((coupon) => coupon.id === addedId);
  const of = (...states: MyCoupon['state'][]) =>
    coupons.filter((coupon) => coupon !== added && states.includes(coupon.state));
  const open = [...(added === undefined ? [] : [added]), ...of('ready'), ...of('held')];
  const over = of('used', 'ended');
  const readyCount = open.filter(({ state }) => state === 'ready').length;
  const listed = all ? open : open.slice(0, SHOWN);
  return (
    <section
      className="ac-card rw-coupons"
      id="coupons"
      aria-labelledby="rw-coupons-h"
      ref={section}
      tabIndex={-1}
    >
      <div className="rw-ch">
        <h2 id="rw-coupons-h">{t('coupons-title')}</h2>
        {canAddCode ? (
          <CodeForm
            onTry={() => setSaysAdded(false)}
            onAdded={async (coupon) => {
              await reload();
              setAddedId(coupon);
              setSaysAdded(true);
            }}
          />
        ) : null}
      </div>
      <p className="rw-added" role="status">
        {!saysAdded
          ? null
          : added === undefined
            ? t('added-unread')
            : t('added', { coupon: titleOf(added) })}
      </p>
      {readyCount > 1 || (discount !== null && readyCount > 0) ? (
        <p className="rw-note">{t('one-per-order')}</p>
      ) : null}
      {open.length === 0 ? (
        <p className="rw-note">{t('none')}</p>
      ) : (
        <ul className="rw-list" id={`${id}-l`}>
          {listed.map((coupon, n) => (
            <Ticket
              key={coupon.id}
              coupon={coupon}
              words={words}
              now={now}
              chosen={coupon.state === 'ready' && discount?.code === coupon.use}
              className={!all && n >= SHOWN_PHONE ? 'wide' : undefined}
              onUse={choose}
            />
          ))}
        </ul>
      )}
      {open.length > SHOWN_PHONE ? (
        <button
          type="button"
          className={open.length > SHOWN ? 'lnk' : 'lnk narrow'}
          aria-expanded={all}
          aria-controls={`${id}-l`}
          onClick={() => setAll(!all)}
        >
          {all ? t('fewer') : t('see-all', { count: open.length })}
        </button>
      ) : null}
      {over.length === 0 ? null : (
        <>
          <button
            type="button"
            className="lnk"
            aria-expanded={past}
            aria-controls={`${id}-p`}
            onClick={() => setPast(!past)}
          >
            {t('see-past', { count: over.length })}
          </button>
          <ul className="rw-list" id={`${id}-p`} hidden={!past}>
            {past
              ? over.map((coupon) => (
                  <Ticket key={coupon.id} coupon={coupon} words={words} now={now} />
                ))
              : null}
          </ul>
        </>
      )}
    </section>
  );
}
