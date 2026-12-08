import { CONTACT_LIMITS, isContactTopic, type ContactFormState } from './contact-topics.ts';

// The contact form's checks on the storefront server, the same as the API's: a browser may skip
// the form's own checks, and a refusal the site can explain is better than a 400.

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/u;
const ORDER_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9-]*$/u;

export interface ContactInput {
  readonly name: string;
  readonly email: string;
  readonly orderReference: string | null;
  readonly topic: string;
  readonly message: string;
}

const text = (form: FormData, key: string): string => {
  const value = form.get(key);
  return typeof value === 'string' ? value : '';
};

/** The typed values, trimmed and cut to their limits (what the form shows again). */
export function contactValues(form: FormData): Record<string, string> {
  return {
    name: text(form, 'name').trim().slice(0, CONTACT_LIMITS.name),
    email: text(form, 'email').trim().slice(0, CONTACT_LIMITS.email),
    orderReference: text(form, 'orderReference').trim().slice(0, CONTACT_LIMITS.orderReference),
    topic: text(form, 'topic'),
    message: text(form, 'message').trim().slice(0, CONTACT_LIMITS.message),
  };
}

export function checkContact(values: Readonly<Record<string, string>>): {
  readonly input: ContactInput | null;
  readonly fields: ContactFormState['fields'];
} {
  const fields: Record<string, 'required' | 'format' | 'length'> = {};
  const name = values['name'] ?? '';
  const email = values['email'] ?? '';
  const orderReference = values['orderReference'] ?? '';
  const topic = values['topic'] ?? '';
  const message = values['message'] ?? '';
  if (name === '') fields['name'] = 'required';
  if (email === '') fields['email'] = 'required';
  else if (!EMAIL.test(email)) fields['email'] = 'format';
  if (orderReference !== '' && !ORDER_REFERENCE.test(orderReference)) {
    fields['orderReference'] = 'format';
  }
  if (!isContactTopic(topic)) fields['topic'] = 'required';
  if (message === '') fields['message'] = 'required';
  else if (message.length < 10) fields['message'] = 'length';
  if (Object.keys(fields).length > 0) return { input: null, fields };
  return {
    input: {
      name,
      email,
      orderReference: orderReference === '' ? null : orderReference,
      topic,
      message,
    },
    fields,
  };
}
