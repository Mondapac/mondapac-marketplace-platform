'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { useLinkToken } from '../account/link-token.ts';
import { Icon } from '../icons/icon.tsx';
import { stepAreaWaiting } from './actions.ts';
import type { AreaWaitingLinkAnswer, AreaWaitingStep } from './area-waiting-api.ts';

/**
 * The page a waiting-list mail opens (seller sign-up journey PR 1.4), with the token in the fragment.
 * Opening it changes nothing, because mail scanners open links: the buttons confirm the address or take
 * it off the list.
 */
export function AreaWaitingLink({
  step = stepAreaWaiting,
}: {
  readonly step?: (step: AreaWaitingStep, token: string) => Promise<AreaWaitingLinkAnswer>;
}) {
  const t = useTranslations('sell.waiting.link');
  const link = useLinkToken();
  const token = link.state === 'present' ? link.token : null;
  const [answer, setAnswer] = useState<AreaWaitingLinkAnswer | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);
  const pressed = useRef(false);

  const go = (name: AreaWaitingStep, value: string) => {
    startTransition(async () => {
      setFailed(false);
      const next = await step(name, value).catch((): AreaWaitingLinkAnswer => ({ kind: 'failed' }));
      // A button that failed keeps the page as it is and says so; a link that was never read has none.
      if (next.kind === 'failed') setFailed(true);
      else setAnswer(next);
    });
  };
  useEffect(() => {
    if (token !== null) go('link', token);
    // Read once, when the token is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  // What a button changed moves the keyboard to its heading, so a screen reader hears it.
  useEffect(() => {
    if (pressed.current) heading.current?.focus({ preventScroll: true });
  }, [answer]);

  const press = (name: AreaWaitingStep) => {
    if (token === null || pending) return;
    pressed.current = true;
    go(name, token);
  };
  const button = (name: AreaWaitingStep, label: string, busy: string, ghost = false) => (
    <div>
      <button
        type="button"
        className={ghost ? 'btn ghost' : 'btn'}
        aria-disabled={pending}
        onClick={() => press(name)}
      >
        {pending ? busy : label}
      </button>
    </div>
  );
  const page = (title: string, body: ReactNode, action: ReactNode) => (
    <div className="ac">
      <section className="ac-card ac-auth">
        <div className="ac-dc">
          <h1 className="ac-ah" ref={heading} tabIndex={-1}>
            {title}
          </h1>
          {body}
          {failed && answer !== null ? (
            <p className="ac-note ac-warn" role="alert">
              <Icon name="info" />
              <span>{t('failed')}</span>
            </p>
          ) : null}
          {action}
        </div>
      </section>
    </div>
  );
  const sellPage = (
    <div>
      <Link className="btn ghost" href="/sell">
        {t('sell-page')}
      </Link>
    </div>
  );

  if (link.state === 'missing') {
    return page(t('missing-title'), <p>{t('missing-body')}</p>, sellPage);
  }
  if (answer === null) {
    return failed
      ? page(
          t('failed-title'),
          <p role="alert">{t('failed')}</p>,
          button('link', t('retry'), t('checking')),
        )
      : page(t('name'), <p role="status">{t('checking')}</p>, null);
  }
  switch (answer.kind) {
    case 'waiting':
      return page(
        t('confirm-title'),
        <p>{t('confirm-body', { postcode: answer.postcode })}</p>,
        button('confirm', t('confirm'), t('confirming')),
      );
    case 'on-list':
      return page(
        t('on-title'),
        <p>{t('on-body', { postcode: answer.postcode })}</p>,
        button('leave', t('leave'), t('leaving'), true),
      );
    case 'left':
      return page(t('left-title'), <p>{t('left-body')}</p>, sellPage);
    default:
      return page(t('gone-title'), <p>{t('gone-body')}</p>, sellPage);
  }
}
