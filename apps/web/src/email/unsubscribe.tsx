'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useActionState, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Icon } from '../icons/icon.tsx';
import { unsubscribeByLink } from './unsubscribe-actions.ts';
import type { LinkAnswer } from './unsubscribe-source.ts';

const SETTINGS = '/account/settings';

/**
 * The page a marketing mail's unsubscribe link opens: one button, no sign-in. Opening the page
 * stops nothing, because mail scanners open links; the button does. A plain form posting to a
 * server action, so it works without JavaScript. `link` is what the API said of the link; when it
 * could not say, the button is still offered.
 */
export function Unsubscribe({
  token,
  link,
}: {
  readonly token: string;
  readonly link: LinkAnswer;
}) {
  const t = useTranslations('unsubscribe');
  const [answer, action, pending] = useActionState<LinkAnswer | null, FormData>(
    unsubscribeByLink,
    null,
  );
  const heading = useRef<HTMLHeadingElement>(null);
  const over = answer === 'ok' || answer === 'invalid';
  // The answer moves the keyboard to its heading, so a screen reader hears what changed.
  useLayoutEffect(() => {
    if (over) heading.current?.focus({ preventScroll: true });
  }, [over]);

  const settings = (
    <div>
      <Link className="btn ghost" href={SETTINGS}>
        {t('settings')}
      </Link>
    </div>
  );
  if (answer === 'ok') {
    return (
      <Frame>
        <h1 className="ac-ah" ref={heading} tabIndex={-1}>
          {t('done-title')}
        </h1>
        <div className="ac-note">
          <Icon name="check" />
          <span>{t('done-body')}</span>
        </div>
        <p>{t('settings-hint')}</p>
        {settings}
      </Frame>
    );
  }
  if (answer === 'invalid' || link === 'invalid') {
    return (
      <Frame>
        <h1 className="ac-ah" ref={heading} tabIndex={-1}>
          {t('invalid-title')}
        </h1>
        <p>{t('invalid-body')}</p>
        {settings}
      </Frame>
    );
  }
  return (
    <Frame>
      <h1 className="ac-ah">{t('title')}</h1>
      <p>{t('body')}</p>
      <form className="ac-f" action={action}>
        <input type="hidden" name="token" value={token} />
        {answer === 'failed' ? (
          <p className="ac-note ac-warn" role="alert">
            <Icon name="info" />
            <span>{t('failed')}</span>
          </p>
        ) : link === 'failed' ? (
          <p className="ac-note">
            <Icon name="info" />
            <span>{t('unread')}</span>
          </p>
        ) : null}
        <div>
          <button className="btn" type="submit" disabled={pending}>
            {pending ? t('pending') : t('submit')}
          </button>
        </div>
      </form>
    </Frame>
  );
}

function Frame({ children }: { readonly children: ReactNode }) {
  return (
    <div className="ac">
      <section className="ac-card ac-auth">
        <div className="ac-dc">{children}</div>
      </section>
    </div>
  );
}
