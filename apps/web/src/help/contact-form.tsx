'use client';

import { useTranslations } from 'next-intl';
import { useActionState, useId } from 'react';
import { useSupportEmail } from '../shell/support-email.tsx';
import { sendContactMessage } from './contact-actions.ts';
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
// server action: it sends and shows its answer without JavaScript too. The order number, topic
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
  const [state, action, pending] = useActionState<ContactFormState, FormData>(
    sendContactMessage,
    IDLE_CONTACT_FORM,
  );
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
      {state.kind === 'failed' || state.kind === 'throttled' ? (
        <p role="alert" className="contact-alert">
          {state.kind === 'failed' ? t('failed', { email: supportEmail }) : t('throttled')}
        </p>
      ) : null}
      <form action={action} noValidate>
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
        <div className="actions">
          <button className="btn" type="submit" disabled={pending}>
            {pending ? t('sending') : t('send')}
          </button>
        </div>
      </form>
    </section>
  );
}
