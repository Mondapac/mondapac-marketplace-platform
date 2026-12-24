import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { DeleteConversation } from '../src/modules/assistant/application/use-cases/delete-conversation.use-case';
import { ListConversations } from '../src/modules/assistant/application/use-cases/list-conversations.use-case';
import { SendGuestMessage } from '../src/modules/assistant/application/use-cases/send-guest-message.use-case';
import { SubmitFeedback } from '../src/modules/assistant/application/use-cases/submit-feedback.use-case';
import { SubmitGuestFeedback } from '../src/modules/assistant/application/use-cases/submit-guest-feedback.use-case';
import { SendMessage } from '../src/modules/assistant/application/use-cases/send-message.use-case';
import { ViewConversation } from '../src/modules/assistant/application/use-cases/view-conversation.use-case';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { TEST_MARKETS } from './support/test-config';

// The buyer assistant's conversation route over HTTP: the real guards and controller; the two use
// cases are stubs, so this proves who reaches which use case (customer from the session, guest
// from the assistant cookie, never from the body), CSRF for a customer, the closed body, the
// status of each refusal with Retry-After, the event-stream frame and the guest cookie. The use
// cases have their own spec (conversation-use-cases.spec.ts).

const START = Temporal.Instant.from('2026-10-19T21:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ACCOUNT = id<'Account'>(0xc001);
const CONVERSATION = '0199aaaa-0000-7000-8000-000000000001';
const PATH = `/assistant/conversations/${CONVERSATION}/messages`;
const TOKEN = 'a'.repeat(43);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

/** The frames of an event stream, as [event, data] pairs. */
function framesOf(text: string): [string, unknown][] {
  return text
    .split('\n\n')
    .filter((frame) => frame.length > 0)
    .map((frame) => {
      const [eventLine, dataLine, ...rest] = frame.split('\n');
      expect(rest).toEqual([]);
      return [eventLine!.replace(/^event: /, ''), JSON.parse(dataLine!.replace(/^data: /, ''))];
    });
}

describe.each(TEST_MARKETS)('the assistant conversation over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  const apps = new SharedTestApps();
  let clock: FixedClock;
  let next: unknown;
  let calls: { name: string; actor: string; input: Record<string, unknown> }[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const stub = (name: string) => ({
    execute: (context: { actor: { kind: string } }, input: Record<string, unknown>) => {
      calls.push({ name, actor: context.actor.kind, input });
      return Promise.resolve(next);
    },
  });

  async function boot() {
    ({ app } = await apps.get('stubbed', {
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(current(() => clock))
          .overrideProvider(SendMessage)
          .useValue(stub('account'))
          .overrideProvider(SendGuestMessage)
          .useValue(stub('guest'))
          .overrideProvider(SubmitFeedback)
          .useValue(stub('feedback-account'))
          .overrideProvider(SubmitGuestFeedback)
          .useValue(stub('feedback-guest'))
          .overrideProvider(ListConversations)
          .useValue(stub('list'))
          .overrideProvider(ViewConversation)
          .useValue(stub('view'))
          .overrideProvider(DeleteConversation)
          .useValue(stub('delete')),
    }));
  }

  function customerSession() {
    fakes.seedAccount({
      id: ACCOUNT,
      marketId,
      population: 'customer',
      email: { typed: 'Shopper@Example.com', normalized: 'shopper@example.com' },
      displayName: null,
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      { marketId, tenantId: 'default' } as never,
      openSession({
        id: id<'Session'>(0xf201),
        marketId,
        accountId: ACCOUNT,
        population: 'customer',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-customer-${code}=${issued.token}`,
      csrf: csrfTokenFor(issued.token),
    };
  }

  const reply = (guestToken: string | null) =>
    ok({
      conversationId: CONVERSATION,
      cards: [
        {
          kind: 'product',
          offerId: id<'Offer'>(0xd001),
          productId: id<'Product'>(0xd002),
          sellerId: id<'Seller'>(0xd003),
          name: 'Dates',
          shortText: 'Medjool',
          price: money(1250n, currency),
          regularPrice: null,
          taxInclusive: true,
        },
        { kind: 'support', email: 'help@example.com' },
      ],
      sentences: ['Here are some dates.', 'Anything else?'],
      notices: ['see-cards'],
      guestToken,
    });
  const setCookies = (res: request.Response): string[] =>
    (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = reply(null);
  });
  afterAll(() => apps.close());

  it('answers a guest over an event stream and sets the assistant cookie for a new token', async () => {
    await boot();
    next = reply(TOKEN);

    const res = await http()
      .post(PATH)
      .set({ 'x-market-id': code })
      .send({ text: 'dates?', visitor: 'visitor-0123456789' });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/event-stream; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(framesOf(res.text)).toEqual([
      ['conversation', { id: CONVERSATION }],
      [
        'card',
        {
          kind: 'product',
          offerId: id<'Offer'>(0xd001),
          productId: id<'Product'>(0xd002),
          sellerId: id<'Seller'>(0xd003),
          name: 'Dates',
          shortText: 'Medjool',
          price: { amount: '1250', currency },
          regularPrice: null,
          taxInclusive: true,
        },
      ],
      ['card', { kind: 'support', email: 'help@example.com' }],
      ['text', { text: 'Here are some dates.' }],
      ['text', { text: 'Anything else?' }],
      ['notice', { code: 'see-cards' }],
      ['done', {}],
    ]);
    expect(setCookies(res)).toEqual([
      `__Host-assistant-guest-${code}=${TOKEN}; Max-Age=2592000; Path=/; Secure; HttpOnly; SameSite=Lax`,
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      name: 'guest',
      actor: 'anonymous',
      input: {
        conversationId: CONVERSATION,
        text: 'dates?',
        visitor: 'visitor-0123456789',
        token: null,
      },
    });
    expect(typeof calls[0]!.input['origin']).toBe('string');
  });

  it('streams the cart cards with every Money as a string of minor units (S1-B1)', async () => {
    await boot();
    const OFFER = id<'Offer'>(0xd101);
    const LINE = id<'CartLine'>(0xd102);
    const VARIANT = id<'Variant'>(0xd103);
    const SELLER = id<'Seller'>(0xd104);
    next = ok({
      conversationId: CONVERSATION,
      cards: [
        {
          kind: 'cart-action',
          action: 'add',
          offerId: OFFER,
          productId: null,
          sellerId: SELLER,
          sellerName: 'Fresh Farm',
          name: 'Ghee',
          lineId: null,
          currentQuantity: null,
          quantity: 2,
          limited: false,
          cartFull: false,
          units: [
            {
              variantId: VARIANT,
              label: '500 g',
              price: money(1250n, currency),
              taxInclusive: true,
              maxQuantity: 5,
              lineId: LINE,
              inCart: 1,
              addable: 4,
            },
            {
              variantId: id<'Variant'>(0xd105),
              label: null,
              price: null,
              taxInclusive: null,
              maxQuantity: null,
              lineId: null,
              inCart: 0,
              addable: 0,
            },
          ],
          cartMode: 'single-store',
          otherStore: null,
        },
        {
          kind: 'cart',
          lineCount: 2,
          total: null,
          groups: [
            {
              sellerId: SELLER,
              sellerName: 'Fresh Farm',
              subtotal: money(2500n, currency),
              minimumOrder: { state: 'met', minimum: money(2000n, currency) },
              lines: [
                {
                  lineId: LINE,
                  offerId: OFFER,
                  variantId: VARIANT,
                  productId: null,
                  name: 'Ghee',
                  variantLabel: '500 g',
                  quantity: 2,
                  state: 'buyable',
                  unitPrice: money(1250n, currency),
                  maxQuantity: 5,
                },
              ],
            },
            {
              sellerId: null,
              sellerName: null,
              subtotal: null,
              minimumOrder: { state: 'check-unavailable', minimum: null },
              lines: [],
            },
          ],
        },
      ],
      sentences: ['You can confirm on the card.'],
      notices: [],
      guestToken: null,
    });

    const res = await http().post(PATH).set({ 'x-market-id': code }).send({ text: 'add ghee' });

    expect(res.status).toBe(200);
    const cards = framesOf(res.text)
      .filter(([name]) => name === 'card')
      .map(([, data]) => data as Record<string, unknown>);
    expect(cards[0]).toMatchObject({
      kind: 'cart-action',
      units: [
        { price: { amount: '1250', currency }, addable: 4 },
        { price: null, addable: 0 },
      ],
      otherStore: null,
    });
    expect(cards[1]).toMatchObject({
      kind: 'cart',
      total: null,
      groups: [
        {
          subtotal: { amount: '2500', currency },
          minimumOrder: { state: 'met', minimum: { amount: '2000', currency } },
          lines: [{ unitPrice: { amount: '1250', currency }, maxQuantity: 5 }],
        },
        { subtotal: null, minimumOrder: { minimum: null } },
      ],
    });
  });

  it("passes the guest's own cookie of this Market, and a malformed one as not a token", async () => {
    await boot();
    const other = code === 'AU' ? 'ZZ' : 'AU';
    await http()
      .post(PATH)
      .set({ 'x-market-id': code, cookie: `__Host-assistant-guest-${code}=${TOKEN}` })
      .send({ text: 'hi' });
    await http()
      .post(PATH)
      .set({ 'x-market-id': code, cookie: `__Host-assistant-guest-${other}=${TOKEN}` })
      .send({ text: 'hi' });
    await http()
      .post(PATH)
      .set({
        'x-market-id': code,
        cookie: `__Host-assistant-guest-${code}=${TOKEN}; __Host-assistant-guest-${code}=${TOKEN}`,
      })
      .send({ text: 'hi' });

    expect(calls.map((call) => call.input['token'])).toEqual([TOKEN, null, '!']);
  });

  it('serves a signed-in customer from the session, never a guest token, with CSRF', async () => {
    await boot();
    const session = customerSession();
    const headers = {
      'x-market-id': code,
      cookie: `${session.cookie}; __Host-assistant-guest-${code}=${TOKEN}`,
    };

    const noToken = await http().post(PATH).set(headers).send({ text: 'hi' });
    const sent = await http()
      .post(PATH)
      .set({ ...headers, 'x-csrf-token': session.csrf })
      .send({ text: 'hi' });

    expect(noToken.status).toBe(403);
    expect(sent.status).toBe(200);
    expect(setCookies(sent)).toEqual([]);
    expect(calls).toEqual([
      {
        name: 'account',
        actor: 'authenticated',
        input: { conversationId: CONVERSATION, text: 'hi', visitor: undefined, preview: undefined },
      },
    ]);
  });

  it('passes the internal preview header to the use case as sent, never from the body', async () => {
    await boot();
    await http()
      .post(PATH)
      .set({ 'x-market-id': code, 'x-assistant-preview': 'ap1.token' })
      .send({ text: 'hi' });
    const inBody = await http()
      .post(PATH)
      .set({ 'x-market-id': code })
      .send({ text: 'hi', preview: 'ap1.token' });
    expect(inBody.status).toBe(400);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.input['preview']).toBe('ap1.token');
  });

  it('refuses a body with unknown fields or of another type before any use case', async () => {
    await boot();
    const extra = await http()
      .post(PATH)
      .set({ 'x-market-id': code })
      .send({ text: 'hi', accountId: ACCOUNT, marketId: 'ZZ' });
    const form = await http()
      .post(PATH)
      .set({ 'x-market-id': code, 'content-type': 'application/x-www-form-urlencoded' })
      .send('text=hi');

    expect(extra.status).toBe(400);
    expect(form.status).toBe(415);
    expect(calls).toEqual([]);
  });

  it.each([
    ['validation.failed', 400],
    ['assistant.off', 403],
    ['assistant.sign-in-required', 403],
    ['assistant.conversation-not-found', 404],
    ['assistant.conversation-full', 409],
    ['assistant.paused', 503],
    ['assistant.unavailable', 503],
  ])('answers %s as plain JSON with status %i', async (failure, status) => {
    await boot();
    next = err(
      failure === 'validation.failed'
        ? { code: failure, fields: [{ path: 'text', issue: 'too-long' }] }
        : { code: failure },
    );

    const res = await http().post(PATH).set({ 'x-market-id': code }).send({ text: 'hi' });

    expect(res.status).toBe(status);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect((res.body as { code: string }).code).toBe(failure);
    expect(setCookies(res)).toEqual([]);
  });

  it('answers a throttled message with 429 and Retry-After', async () => {
    await boot();
    next = err({ code: 'request.throttled', retryAfterSeconds: 120 });

    const res = await http().post(PATH).set({ 'x-market-id': code }).send({ text: 'hi' });

    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('120');
  });

  describe("a signed-in buyer's history", () => {
    const LIST = '/assistant/conversations';
    const ONE = `/assistant/conversations/${CONVERSATION}`;
    const item = {
      id: CONVERSATION,
      title: 'Do you have dates?',
      turns: 2,
      full: false,
      startedAt: START,
      lastMessageAt: START.add({ hours: 1 }),
    };

    it('refuses a guest with assistant.sign-in-required before any use case', async () => {
      await boot();
      const headers = { 'x-market-id': code, cookie: `__Host-assistant-guest-${code}=${TOKEN}` };

      const listed = await http().get(LIST).set(headers);
      const viewed = await http().get(ONE).set(headers);
      const deleted = await http().delete(ONE).set(headers);

      for (const res of [listed, viewed, deleted]) {
        expect(res.status).toBe(403);
        expect((res.body as { code: string }).code).toBe('assistant.sign-in-required');
      }
      expect(calls).toEqual([]);
    });

    it('lists from the session with the query, never cached', async () => {
      await boot();
      const session = customerSession();
      next = ok({ items: [item], nextCursor: 'abc' });

      const res = await http()
        .get(`${LIST}?cursor=abc&limit=5&accountId=${id<'Account'>(0xbad).toString()}`)
        .set({ 'x-market-id': code, cookie: session.cookie });

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        items: [
          {
            ...item,
            startedAt: '2026-10-19T21:00:00Z',
            lastMessageAt: '2026-10-19T22:00:00Z',
          },
        ],
        nextCursor: 'abc',
      });
      expect(calls).toEqual([
        { name: 'list', actor: 'authenticated', input: { cursor: 'abc', limit: '5' } },
      ]);
    });

    it('answers one conversation with its messages and card refs', async () => {
      await boot();
      const session = customerSession();
      next = ok({
        ...item,
        messages: [
          { position: 1, role: 'buyer', text: 'Do you have dates?', cards: [], at: START },
          {
            position: 2,
            role: 'assistant',
            text: 'Here are some.',
            cards: [{ kind: 'product', offerId: id<'Offer'>(0xd001) }, { kind: 'support' }],
            at: START,
          },
        ],
      });

      const res = await http().get(ONE).set({ 'x-market-id': code, cookie: session.cookie });

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect((res.body as { messages: unknown[] }).messages).toEqual([
        {
          position: 1,
          role: 'buyer',
          text: 'Do you have dates?',
          cards: [],
          at: '2026-10-19T21:00:00Z',
        },
        {
          position: 2,
          role: 'assistant',
          text: 'Here are some.',
          cards: [{ kind: 'product', offerId: id<'Offer'>(0xd001) }, { kind: 'support' }],
          at: '2026-10-19T21:00:00Z',
        },
      ]);
      expect(calls).toEqual([
        { name: 'view', actor: 'authenticated', input: { conversationId: CONVERSATION } },
      ]);
    });

    it.each([
      ['assistant.conversation-not-found', 404],
      ['assistant.off', 403],
    ])('answers %s with status %i', async (failure, status) => {
      await boot();
      const session = customerSession();
      next = err({ code: failure });

      const res = await http().get(ONE).set({ 'x-market-id': code, cookie: session.cookie });

      expect(res.status).toBe(status);
      expect((res.body as { code: string }).code).toBe(failure);
    });

    it('answers a bad query with 400 and its fields, a deleted id with 404', async () => {
      await boot();
      const session = customerSession();
      const headers = { 'x-market-id': code, cookie: session.cookie };
      next = err({ code: 'validation.failed', fields: [{ path: 'limit', code: 'range' }] });
      const bad = await http().get(`${LIST}?limit=0`).set(headers);
      next = err({ code: 'assistant.conversation-not-found' });
      const gone = await http()
        .delete(ONE)
        .set({ ...headers, 'x-csrf-token': session.csrf });

      expect(bad.status).toBe(400);
      expect(bad.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'limit', code: 'range' }] },
      });
      expect(gone.status).toBe(404);
      expect((gone.body as { code: string }).code).toBe('assistant.conversation-not-found');
    });

    it('deletes with the CSRF token only, answering 204', async () => {
      await boot();
      const session = customerSession();
      next = ok({ deleted: true });
      const headers = { 'x-market-id': code, cookie: session.cookie };

      const noToken = await http().delete(ONE).set(headers);
      const deleted = await http()
        .delete(ONE)
        .set({ ...headers, 'x-csrf-token': session.csrf });

      expect(noToken.status).toBe(403);
      expect(deleted.status).toBe(204);
      expect(deleted.text).toBe('');
      expect(calls).toEqual([
        { name: 'delete', actor: 'authenticated', input: { conversationId: CONVERSATION } },
      ]);
    });
  });

  describe('feedback', () => {
    const FEEDBACK = `/assistant/conversations/${CONVERSATION}/messages/2/feedback`;

    it('passes a guest thumbs with its cookie token, the ids from the path, and answers no-store JSON', async () => {
      await boot();
      next = ok({ rating: 'down', reason: 'wrong' });

      const res = await http()
        .post(FEEDBACK)
        .set({ 'x-market-id': code, cookie: `__Host-assistant-guest-${code}=${TOKEN}` })
        .send({ rating: 'down', reason: 'wrong' });

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({ rating: 'down', reason: 'wrong' });
      expect(setCookies(res)).toEqual([]);
      expect(calls).toEqual([
        {
          name: 'feedback-guest',
          actor: 'anonymous',
          input: {
            conversationId: CONVERSATION,
            messageId: '2',
            rating: 'down',
            reason: 'wrong',
            token: TOKEN,
          },
        },
      ]);
    });

    it('serves a signed-in customer from the session with CSRF, never from the body', async () => {
      await boot();
      next = ok({ rating: 'up', reason: null });
      const session = customerSession();
      const headers = { 'x-market-id': code, cookie: session.cookie };

      expect((await http().post(FEEDBACK).set(headers).send({ rating: 'up' })).status).toBe(403);
      const sent = await http()
        .post(FEEDBACK)
        .set({ ...headers, 'x-csrf-token': session.csrf })
        .send({ rating: 'up' });

      expect(sent.status).toBe(200);
      expect(calls).toEqual([
        {
          name: 'feedback-account',
          actor: 'authenticated',
          input: {
            conversationId: CONVERSATION,
            messageId: '2',
            rating: 'up',
            reason: undefined,
          },
        },
      ]);
    });

    it('refuses unknown fields, an account id in the body, and a non-JSON body', async () => {
      await boot();
      const extra = await http()
        .post(FEEDBACK)
        .set({ 'x-market-id': code })
        .send({ rating: 'up', accountId: ACCOUNT });
      const form = await http()
        .post(FEEDBACK)
        .set({ 'x-market-id': code, 'content-type': 'application/x-www-form-urlencoded' })
        .send('rating=up');
      expect(extra.status).toBe(400);
      expect(form.status).toBe(415);
      expect(calls).toEqual([]);
    });

    it.each([
      ['validation.failed', 400],
      ['assistant.off', 403],
      ['assistant.conversation-not-found', 404],
      ['assistant.message-not-found', 404],
    ])('answers %s as plain JSON with status %i', async (failure, status) => {
      await boot();
      next = err(
        failure === 'validation.failed'
          ? { code: failure, fields: [{ path: 'rating', code: 'format' }] }
          : { code: failure },
      );
      const res = await http().post(FEEDBACK).set({ 'x-market-id': code }).send({ rating: 'up' });
      expect(res.status).toBe(status);
      expect((res.body as { code: string }).code).toBe(failure);
    });
  });
});
