'use client';

import { useTranslations } from 'next-intl';
import { unstable_isUnrecognizedActionError as isUnrecognizedAction } from 'next/navigation';
import { useActionState, useId, useState, useTransition, type FormEvent } from 'react';
import { useSupportEmail } from '../shell/support-email.tsx';
import { sendContactMessage } from './contact-actions.ts';
import { contactValues } from './contact-rules.ts';
import {
  CONTACT_LIMITS,
  CONTACT_TOPICS,
  IDLE_CONTACT_FORM,
  type ContactFormState,
} from './contact-topics.ts';

const KNOWN_ERRORS = new Set([
  'name-required',
  'email-required',
  'email-format',
  'orderReference-format',
  'topic-required',
  'message-required',
  'message-length',
]);

// The "Send us a message" form of /help/contact (footer pages phase 2). A plain form posting to a
// server action: it sends and shows its answer without JavaScript too. With JavaScript the submit is
// handled here, because a rejected action (no network, or a tab from before a release) would else reach
// the error page, which replaces the form and the typed message. The order number, topic
// and opening words come from the "Help with order" box through the address.

export function ContactForm({
  orderReference,
  topic,
  opening,
}: {
  readonly orderReference: string;
  readonly topic: string;
  /** The words a "Help with order" reason starts the message with. */
  readonly opening: string;
}) {
  const t = useTranslations('help-contact');
  // The answer of a send without JavaScript; with it, `answer` holds the last one.
  const [posted, action] = useActionState<ContactFormState, FormData>(
    sendContactMessage,
    IDLE_CONTACT_FORM,
  );
  const [answer, setAnswer] = useState<ContactFormState | null>(null);
  const [pending, startTransition] = useTransition();
  const state = answer ?? posted;
  // The fields are not reset after this, so what was typed stays whatever the answer is.
  const send = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    startTransition(async () => {
      let next: ContactFormState;
      try {
        next = await sendContactMessage(state, form);
      } catch (error) {
        const kind = isUnrecognizedAction(error) ? 'outdated' : 'failed';
        next = { kind, fields: {}, values: contactValues(form) };
      }
      startTransition(() => setAnswer(next));
    });
  };
  const supportEmail = useSupportEmail();
  const id = useId();
  if (state.kind === 'sent') {
    return (
      <section className="contact-form" aria-labelledby={`${id}-title`}>
        <h2 id={`${id}-title`}>{t('form-title')}</h2>
        <p role="status" className="contact-sent">
          {t('sent')}
        </p>
      </section>
    );
  }
  const value = (key: string, fallback = '') => state.values[key] ?? fallback;
  const error = (key: string) => {
    const kind = state.fields[key];
    if (kind === undefined) return undefined;
    const named = `${key}-${kind}`;
    return KNOWN_ERRORS.has(named) ? t(`error.${named}`) : t('error.other');
  };
  const field = (key: string) => ({
    id: `${id}-${key}`,
    name: key,
    'aria-invalid': error(key) === undefined ? undefined : true,
    'aria-describedby': error(key) === undefined ? undefined : `${id}-${key}-err`,
  });
  const help = (key: string) =>
    error(key) === undefined ? null : (
      <span className="err" id={`${id}-${key}-err`}>
        {error(key)}
      </span>
    );
  const cls = (key: string) => (error(key) === undefined ? 'ac-fld' : 'ac-fld bad');
  return (
    <section className="contact-form" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t('form-title')}</h2>
      <form action={action} onSubmit={send} noValidate>
        <div className={cls('name')}>
          <label htmlFor={`${id}-name`}>{t('field-name')}</label>
          <input
            {...field('name')}
            autoComplete="name"
            maxLength={CONTACT_LIMITS.name}
            required
            defaultValue={value('name')}
          />
          {help('name')}
        </div>
        <div className={cls('email')}>
          <label htmlFor={`${id}-email`}>{t('field-email')}</label>
          <input
            {...field('email')}
            type="email"
            autoComplete="email"
            dir="ltr"
            maxLength={CONTACT_LIMITS.email}
            required
            defaultValue={value('email')}
          />
          {help('email')}
        </div>
        <div className={cls('orderReference')}>
          <label htmlFor={`${id}-orderReference`}>{t('field-orderReference')}</label>
          <input
            {...field('orderReference')}
            dir="ltr"
            maxLength={CONTACT_LIMITS.orderReference}
            defaultValue={value('orderReference', orderReference)}
          />
          {help('orderReference') ?? <small>{t('order-hint')}</small>}
        </div>
        <div className={cls('topic')}>
          <label htmlFor={`${id}-topic`}>{t('field-topic')}</label>
          <select {...field('topic')} required defaultValue={value('topic', topic)}>
            <option value="" disabled>
              {t('topic-choose')}
            </option>
            {CONTACT_TOPICS.map((entry) => (
              <option key={entry} value={entry}>
                {t(`topic.${entry}`)}
              </option>
            ))}
          </select>
          {help('topic')}
        </div>
        <div className={cls('message')}>
          <label htmlFor={`${id}-message`}>{t('field-message')}</label>
          <textarea
            {...field('message')}
            dir="auto"
            rows={6}
            maxLength={CONTACT_LIMITS.message}
            required
            defaultValue={value('message', opening)}
          />
          {help('message')}
        </div>
        {/* Beside the button, where the reader just pressed; gone while sending, so a repeat is read out again. */}
        {!pending && ['failed', 'outdated', 'throttled'].includes(state.kind) ? (
          <p role="alert" className="contact-alert">
            {state.kind === 'throttled' ? t('throttled') : t(state.kind, { email: supportEmail })}
          </p>
        ) : null}
        <div className="actions">
          <button className="btn" type="submit" disabled={pending}>
            {pending ? t('sending') : t('send')}
          </button>
        </div>
      </form>
    </section>
  );
}
