'use client';

import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import type { SellerAreaAnswer } from '../storefront/types.ts';
import { sellerAreaFor } from './actions.ts';
import { AreaWaitingForm } from './area-waiting-form.tsx';

/** The sign-up card's id: a yes links to it (on a phone the card is under this check). */
export const SELL_FORM_ID = 'sell-sign-up';

type Shown =
  | { readonly kind: 'idle' | 'checking' }
  | { readonly kind: 'required'; readonly attempt: number }
  | { readonly kind: SellerAreaAnswer['kind']; readonly postcode: string };

/**
 * Scrolls to the card and focuses its first field, or the title it shows now. Not left to the
 * link: following a fragment to an element that takes no focus drops the focus on the page.
 */
function goToSignUp(event: MouseEvent<HTMLAnchorElement>) {
  const card = document.getElementById(SELL_FORM_ID);
  const target = card?.querySelector<HTMLElement>('[name="name"], h2[tabindex]');
  if (!card || !target) return;
  event.preventDefault();
  card.scrollIntoView();
  target.focus({ preventScroll: true });
}

/**
 * "Is Mondapac open in your area?" on the sell page (seller sign-up journey PR 1.3). It only spares
 * a seller the surprise at the address step: every answer leaves the sign-up form as it is. Typing
 * again takes the old answer away, and an answer that comes after it is dropped. Under a "not yet" the
 * seller can leave an address, to be mailed when the area opens (PR 1.4).
 */
export function SellerAreaCheck({
  postcodeInput = 'text',
  check = sellerAreaFor,
}: {
  readonly postcodeInput?: 'numeric' | 'text' | undefined;
  readonly check?: (postcode: string) => Promise<SellerAreaAnswer>;
}) {
  const t = useTranslations('sell.area');
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const answer = useRef<HTMLDivElement>(null);
  const asked = useRef(0);
  const [postcode, setPostcode] = useState('');
  const [shown, setShown] = useState<Shown>({ kind: 'idle' });

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (shown.kind === 'checking') return;
    const value = postcode.trim();
    if (value === '') {
      setShown({ kind: 'required', attempt: ++asked.current });
      input.current?.focus();
      return;
    }
    const ticket = ++asked.current;
    setShown({ kind: 'checking' });
    void check(value)
      .catch((): SellerAreaAnswer => ({ kind: 'failed' }))
      .then(({ kind }) => {
        if (asked.current !== ticket) return;
        setShown({ kind, postcode: value });
        if (kind === 'unknown') input.current?.focus();
      });
  };

  const error = shown.kind === 'required' || shown.kind === 'unknown' ? t(shown.kind) : undefined;
  return (
    <div className="sg-area">
      <form className="sg-area-f" noValidate onSubmit={onSubmit} aria-labelledby={`${id}-title`}>
        <h2 id={`${id}-title`}>{t('title')}</h2>
        <div className={error ? 'ac-fld bad' : 'ac-fld'}>
          <label htmlFor={id}>{t('postcode')}</label>
          <div className="sg-area-row">
            <input
              ref={input}
              id={id}
              name="postcode"
              type="text"
              inputMode={postcodeInput}
              autoComplete="postal-code"
              maxLength={16}
              value={postcode}
              onChange={(event) => {
                asked.current += 1;
                setPostcode(event.target.value);
                setShown({ kind: 'idle' });
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={`${id}-help`}
            />
            <button className="btn ghost" type="submit" aria-disabled={shown.kind === 'checking'}>
              {shown.kind === 'checking' ? t('checking') : t('check')}
            </button>
          </div>
          {/* An alert of its own, new on each attempt: the focus may already be in the field. */}
          <small
            key={error === undefined ? 'hint' : shown.kind === 'required' ? shown.attempt : 'error'}
            id={`${id}-help`}
            className={error ? 'err' : undefined}
            role={error ? 'alert' : undefined}
          >
            {error ?? t('hint')}
          </small>
        </div>
        <div className="sg-area-st" role="status" ref={answer} tabIndex={-1}>
          {shown.kind === 'open' ? (
            <p className="yes">
              {t('open', { postcode: shown.postcode })}{' '}
              <a className="sg-tap" href={`#${SELL_FORM_ID}`} onClick={goToSignUp}>
                {t('go')}
              </a>
            </p>
          ) : shown.kind === 'not-yet' ? (
            <p>{t('not-yet', { postcode: shown.postcode })}</p>
          ) : shown.kind === 'throttled' || shown.kind === 'failed' ? (
            <p>{t(shown.kind)}</p>
          ) : null}
        </div>
      </form>
      {shown.kind === 'not-yet' ? (
        <AreaWaitingForm
          key={shown.postcode}
          postcode={shown.postcode}
          onOpen={() => {
            setShown({ kind: 'open', postcode: shown.postcode });
            answer.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </div>
  );
}
