// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { UnrecognizedActionError } from 'next/dist/client/components/unrecognized-action-error';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { parseStorefrontApiConfig, type StorefrontApiConfig } from '../src/storefront/config.ts';
import { checkContact, contactValues } from '../src/help/contact-rules.ts';
import { ORDER_HELP_REASONS } from '../src/help/contact-topics.ts';
import { callSupportMessage } from '../src/help/support-message-api.ts';
import { sendContactMessage } from '../src/help/contact-actions.ts';
import { SupportEmailProvider } from '../src/shell/support-email.tsx';
import { OrderHelp } from '../src/help/order-help.tsx';

// Footer pages phase 2: the "Help with order" box, the contact form's checks and its call to
// notifications `POST notifications/support-messages`.

vi.mock('next-intl/server', () => ({
  getTranslations: (namespace: string) =>
    Promise.resolve(createTranslator({ locale: 'en', messages, namespace: namespace as 'store' })),
  getLocale: () => Promise.resolve('en'),
}));
vi.mock('../src/help/contact-actions.ts', () => ({ sendContactMessage: vi.fn() }));

afterEach(cleanup);

const form = (entries: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
};
const GOOD = {
  name: ' Sara ',
  email: 'sara@example.com',
  orderReference: 'MP-7K3D-9QXA',
  topic: 'order-problem',
  message: 'One jar arrived broken.',
};

describe('the "Help with order" box', () => {
  it('names the order and opens the contact form on each reason with its topic', async () => {
    render(await OrderHelp({ reference: 'MP-7K3D-9QXA' }));
    const box = screen.getByRole('region', { name: /Help with order MP-7K3D-9QXA/ });
    const links = within(box).getAllByRole('link');
    expect(links).toHaveLength(5);
    ORDER_HELP_REASONS.forEach(({ reason, topic }, i) => {
      const url = new URL(links[i]!.getAttribute('href')!, 'https://shop.example');
      expect(url.pathname).toBe('/help/contact');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        order: 'MP-7K3D-9QXA',
        topic,
        reason,
      });
    });
    expect(links[0]!.textContent).toBe('Something is missing or damaged');
  });
});

describe('the contact form', () => {
  it('renders a plain form with every field, filled from the address', async () => {
    const { ContactForm } = await import('../src/help/contact-form.tsx');
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ContactForm orderReference="MP-7K3D-9QXA" topic="delivery" opening="My order is late. " />
      </NextIntlClientProvider>,
    );
    expect(screen.getByLabelText('Name')).toHaveProperty('name', 'name');
    expect(screen.getByLabelText('Order number (optional)')).toHaveProperty(
      'value',
      'MP-7K3D-9QXA',
    );
    expect(screen.getByLabelText('Topic')).toHaveProperty('value', 'delivery');
    expect(screen.getByLabelText('Message')).toHaveProperty('value', 'My order is late. ');
    expect(screen.getByRole('button', { name: 'Send message' })).toHaveProperty('type', 'submit');
  });

  it.each([
    ['panel@shop.example', 'panel@shop.example'],
    [null, 'support@mondapac.com.au'],
  ])('names the support address when sending fails (admin address %s)', async (admin, shown) => {
    vi.mocked(sendContactMessage).mockResolvedValue({ kind: 'failed', fields: {}, values: {} });
    const { ContactForm } = await import('../src/help/contact-form.tsx');
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <SupportEmailProvider email={admin}>
          <ContactForm orderReference="" topic="" opening="" />
        </SupportEmailProvider>
      </NextIntlClientProvider>,
    );
    fireEvent.submit(screen.getByRole('button', { name: 'Send message' }).closest('form')!);
    expect((await screen.findByRole('alert')).textContent).toBe(
      `Your message wasn't sent. Try again in a moment, or email ${shown}.`,
    );
  });
});

describe('contact form checks', () => {
  it('trims the values and accepts a good form', () => {
    const { input, fields } = checkContact(contactValues(form(GOOD)));
    expect(fields).toEqual({});
    expect(input).toEqual({ ...GOOD, name: 'Sara' });
  });

  it('names each bad field', () => {
    const { input, fields } = checkContact(
      contactValues(
        form({ name: '', email: 'nope', orderReference: 'MP 1', topic: 'x', message: 'short' }),
      ),
    );
    expect(input).toBeNull();
    expect(fields).toEqual({
      name: 'required',
      email: 'format',
      orderReference: 'format',
      topic: 'required',
      message: 'length',
    });
  });

  it('takes an empty order number as none', () => {
    expect(checkContact(contactValues(form({ ...GOOD, orderReference: ' ' }))).input).toMatchObject(
      { orderReference: null },
    );
  });
});

describe('the support message call', () => {
  const config = parseStorefrontApiConfig({
    API_BASE_URL: 'http://localhost:3000',
    STOREFRONT_HOSTS: 'http://storefront.localhost:3003=ZZ',
    BFF_CLIENT_ADDRESS_KEY_ID: 'storefront',
    BFF_CLIENT_ADDRESS_SECRET: Buffer.alloc(32, 7).toString('base64'),
  }) as StorefrontApiConfig;
  const target = {
    apiBaseUrl: config.apiBaseUrl,
    clientAddressKey: config.clientAddressKey!,
    host: config.hosts[0]!,
    incoming: new Headers({ 'x-mp-client-address': '203.0.113.9' }),
  };
  const input = { ...GOOD, name: 'Sara' };
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'x-correlation-id': 'c-1' },
    });

  it('posts the form to the route with the storefront origin and maps 202 to sent', async () => {
    const send = vi.fn<typeof fetch>(() => Promise.resolve(json(202, { sent: true })));
    await expect(callSupportMessage({ ...target, fetch: send }, input)).resolves.toEqual({
      kind: 'sent',
    });
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://localhost:3000/notifications/support-messages');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('origin')).toBe('http://storefront.localhost:3003');
    expect(JSON.parse(init.body as string)).toEqual(input);
  });

  it('maps field refusals, the rate limit and anything else, logging no typed value', async () => {
    const log = vi.fn();
    const answer = (status: number, body: unknown) =>
      callSupportMessage(
        { ...target, fetch: () => Promise.resolve(json(status, body)), log },
        input,
      );
    await expect(
      answer(400, {
        code: 'validation.failed',
        details: { fields: [{ path: 'email', code: 'format' }] },
      }),
    ).resolves.toEqual({ kind: 'invalid', fields: { email: 'format' } });
    await expect(answer(429, { code: 'request.throttled' })).resolves.toEqual({
      kind: 'throttled',
    });
    await expect(answer(503, { code: 'notifications.support-unavailable' })).resolves.toEqual({
      kind: 'failed',
    });
    expect(log).toHaveBeenCalledWith({
      msg: 'storefront.support-message.failed',
      status: 503,
      code: 'notifications.support-unavailable',
      marketId: 'ZZ',
      correlationId: 'c-1',
    });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/sara|jar/iu);
  });

  it.each([
    [new UnrecognizedActionError('gone'), /this page was updated after you opened it/],
    [new TypeError('Failed to fetch'), /wasn't sent. Try again in a moment/],
  ])('keeps what was typed when the send itself fails (%s)', async (error, says) => {
    vi.mocked(sendContactMessage).mockRejectedValue(error);
    const { ContactForm } = await import('../src/help/contact-form.tsx');
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ContactForm orderReference="" topic="" opening="" />
      </NextIntlClientProvider>,
    );
    const message = screen.getByLabelText<HTMLTextAreaElement>('Message');
    fireEvent.change(message, { target: { value: 'My order is late.' } });
    fireEvent.submit(message.closest('form')!);
    expect((await screen.findByRole('alert')).textContent).toMatch(says);
    expect(message.isConnected).toBe(true);
    expect(message.value).toBe('My order is late.');
  });

  it('gives back every typed field after a failed send, beside the button', async () => {
    vi.mocked(sendContactMessage).mockResolvedValueOnce({
      kind: 'invalid',
      fields: { email: 'format' },
      values: { name: 'Sara', email: 'bad', topic: 'delivery', message: 'My order is late.' },
    });
    vi.mocked(sendContactMessage).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { ContactForm } = await import('../src/help/contact-form.tsx');
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ContactForm orderReference="" topic="" opening="" />
      </NextIntlClientProvider>,
    );
    const send = screen.getByRole('button', { name: 'Send message' });
    fireEvent.submit(send.closest('form')!);
    await screen.findByText('Enter an email address like name@example.com.');
    const email = screen.getByLabelText<HTMLInputElement>('Email');
    // Untouched since the server gave it: it follows the form's own value.
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Sara');
    fireEvent.change(email, { target: { value: 's@example.com' } });
    fireEvent.submit(send.closest('form')!);
    const alert = await screen.findByRole('alert');
    expect(alert.nextElementSibling?.contains(send)).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Sara');
    expect(email.value).toBe('s@example.com');
  });
});
