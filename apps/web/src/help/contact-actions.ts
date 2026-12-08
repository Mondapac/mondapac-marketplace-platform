'use server';

import { submitSupportMessage } from '../storefront/source.ts';
import { checkContact, contactValues } from './contact-rules.ts';
import type { ContactFormState } from './contact-topics.ts';

// The contact form's server action (footer pages phase 2). Next.js refuses a server action whose
// Origin is not this host; the form posts without JavaScript too. Nothing typed is logged.

export async function sendContactMessage(
  _previous: ContactFormState,
  form: FormData,
): Promise<ContactFormState> {
  const values = contactValues(form);
  const { input, fields } = checkContact(values);
  if (input === null) return { kind: 'invalid', fields, values };
  const answer = await submitSupportMessage(input);
  if (answer.kind === 'sent') return { kind: 'sent', fields: {}, values: {} };
  if (answer.kind === 'invalid') return { kind: 'invalid', fields: answer.fields, values };
  return { kind: answer.kind, fields: {}, values };
}
