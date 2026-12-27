'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from 'react';
import { AcField } from '../account/fields.tsx';
import { joinAreaWaiting } from './actions.ts';
import type { AreaWaitingAnswer } from './area-waiting-api.ts';

const privacyLink = (chunks: ReactNode) => <Link href="/privacy">{chunks}</Link>;

/**
 * "Hear when we open" under a "not yet" of the postcode check (seller sign-up journey PR 1.4). The text
 * above the button is what the person agrees to by pressing it (area-waiting-consent.ts). The answer
 * is the same whether or not the address is on the list already.
 */
export function AreaWaitingForm({
  postcode,
  join = joinAreaWaiting,
}: {
  readonly postcode: string;
  readonly join?: (input: { email: string; postcode: string }) => Promise<AreaWaitingAnswer>;
}) {
  const t = useTranslations('sell.waiting');
  const id = useId();
  const [email, setEmail] = useState('');
  const [answer, setAnswer] = useState<AreaWaitingAnswer | null>(null);
  const [pending, startTransition] = useTransition();
  const form = useRef<HTMLFormElement>(null);
  const done = useRef<HTMLHeadingElement>(null);

  const kind = answer?.kind;
  useEffect(() => {
    if (kind === 'sent' || kind === 'open') done.current?.focus({ preventScroll: true });
    if (kind === 'invalid') form.current?.querySelector('input')?.focus();
  }, [kind, answer]);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    if (email.trim() === '') {
      setAnswer({ kind: 'invalid', email: 'required' });
      return;
    }
    startTransition(async () => {
      setAnswer(
        await join({ email: email.trim(), postcode }).catch((): AreaWaitingAnswer => ({
          kind: 'failed',
        })),
      );
    });
  };

  if (kind === 'sent' || kind === 'open') {
    return (
      <div className="sg-area-f sg-wait">
        <h3 ref={done} tabIndex={-1}>
          {kind === 'sent' ? t('sent-title') : t('title', { postcode })}
        </h3>
        <p>{kind === 'sent' ? t('sent', { email: email.trim() }) : t('opened', { postcode })}</p>
      </div>
    );
  }
  return (
    <form
      ref={form}
      className="sg-area-f sg-wait"
      method="post"
      noValidate
      onSubmit={onSubmit}
      aria-labelledby={`${id}-title`}
    >
      <h3 id={`${id}-title`}>{t('title', { postcode })}</h3>
      <AcField
        label={t('email')}
        name="waiting-email"
        type="email"
        autoComplete="email"
        maxLength={254}
        value={email}
        onText={(value) => {
          setEmail(value);
          if (answer !== null) setAnswer(null);
        }}
        error={answer?.kind === 'invalid' ? t(answer.email) : undefined}
      />
      <p className="sg-wait-say">{t.rich('consent', { privacy: privacyLink })}</p>
      {kind === 'throttled' || kind === 'failed' ? <p role="alert">{t(kind)}</p> : null}
      <button className="btn ghost" type="submit" aria-disabled={pending}>
        {pending ? t('pending') : t('submit')}
      </button>
    </form>
  );
}
