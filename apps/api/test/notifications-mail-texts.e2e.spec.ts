import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { CountMailTexts } from '../src/modules/notifications/application/use-cases/count-mail-texts.use-case';
import { ExportMailTexts } from '../src/modules/notifications/application/use-cases/export-mail-texts.use-case';
import { DiscardMailTextDraft } from '../src/modules/notifications/application/use-cases/discard-mail-text-draft.use-case';
import { ListMailTexts } from '../src/modules/notifications/application/use-cases/list-mail-texts.use-case';
import { PreviewMailText } from '../src/modules/notifications/application/use-cases/preview-mail-text.use-case';
import { PublishMailText } from '../src/modules/notifications/application/use-cases/publish-mail-text.use-case';
import { ReturnMailTexts } from '../src/modules/notifications/application/use-cases/return-mail-texts.use-case';
import { SaveMailTextDraft } from '../src/modules/notifications/application/use-cases/save-mail-text-draft.use-case';
import { TestMailTexts } from '../src/modules/notifications/application/use-cases/test-mail-texts.use-case';
import { FindMailText } from '../src/modules/notifications/application/use-cases/find-mail-text.use-case';
import { ViewMailTextHistory } from '../src/modules/notifications/application/use-cases/view-mail-text-history.use-case';
import { ViewMailText } from '../src/modules/notifications/application/use-cases/view-mail-text.use-case';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The admin routes of the emails' texts over HTTP (email texts plan PR 1.1 and 1.5): the real guards and controller;
// the use cases are stubs. They run in mail-text-editing.spec.ts.

const START = Temporal.Instant.from('2026-12-24T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const ADMIN = id<'Account'>(0xa001);
const TEXTS = '/notifications/admin/mail-texts';
const SHIPPED = 'notifications.order-shipped';
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('email texts over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  const apps = new SharedTestApps();
  const clock = new FixedClock(START);
  let next: unknown;
  let calls: { name: string; input: unknown; actor: string }[];
  const marketId = code as AccountState['marketId'];
  const stub = (name: string) => ({
    execute: (context: { actor: { kind: string } }, input: unknown) => {
      calls.push({ name, input, actor: context.actor.kind });
      return Promise.resolve(next);
    },
  });
  const USE_CASES = [
    ['list', ListMailTexts],
    ['counts', CountMailTexts],
    ['export', ExportMailTexts],
    ['view', ViewMailText],
    ['find', FindMailText],
    ['history', ViewMailTextHistory],
    ['save', SaveMailTextDraft],
    ['discard', DiscardMailTextDraft],
    ['publish', PublishMailText],
    ['return', ReturnMailTexts],
    ['preview', PreviewMailText],
    ['test', TestMailTexts],
  ] as const;

  let session: Record<string, string>;
  beforeEach(async () => {
    fakes.reset();
    calls = [];
    ({ app } = await apps.get('stubbed', {
      panelOrigins: true,
      override: (builder) =>
        USE_CASES.reduce(
          (b, [name, type]) => b.overrideProvider(type as never).useValue(stub(name)),
          fakes
            .override(builder)
            .overrideProvider(CLOCK)
            .useValue(current(() => clock)),
        ),
    }));
    fakes.seedAccount({
      id: ADMIN,
      marketId,
      population: 'admin',
      email: { typed: 'admin@Example.com', normalized: 'admin@example.com' },
      displayName: 'admin',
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
      testMarketContext(code, PLATFORM_TENANT_ID),
      openSession({
        id: id<'Session'>(0xf102),
        marketId,
        accountId: ADMIN,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    session = {
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  });
  afterAll(() => apps.close());

  const call = (
    method: 'get' | 'put' | 'post',
    path: string,
    payload?: object,
    headers = session,
  ) => {
    const req = request(app!.getHttpServer())
      [method](path)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
    return payload === undefined ? req : req.send(payload);
  };

  const one = `${TEXTS}/${SHIPPED}`;
  const text = { texts: { subject: 'On its way' }, removed: [], added: [] };
  const draft = {
    version: 3,
    text,
    isBaseChanged: false,
    problems: [],
    warnings: [],
    publishSubject: 'mail-text:3:ab',
  };
  const mail = { name: 'Order shipped', recipient: 'customer', topic: 'orders', family: 'order' };

  it('answers the list, one email and its history, never cached', async () => {
    const row = {
      sentWhen: 'when it is shipped',
      subject: 'On its way',
      version: 3,
      editability: 'editable',
      isEdited: true,
      hasDraft: false,
      attention: ['translation-outdated'],
      outdatedLanguages: ['fa'],
      changedByName: 'Ada',
    };
    const page = { page: 1, pageSize: 25, paging: 'pages', total: 1, hasNext: false };
    const editors = [{ id: ADMIN, name: 'Ada' }];
    next = ok({
      ...page,
      isEditingOn: true,
      isTranslationStateKnown: true,
      editors,
      items: [
        {
          ...row,
          id: SHIPPED,
          mailId: SHIPPED,
          stateId: null,
          mail,
          words: 'not in the answer',
          isTranslated: true,
          changedAt: START,
          changedBy: ADMIN,
        },
      ],
    });
    const listed = await call('get', `${TEXTS}?view=edited&page=1`);
    expect([listed.status, listed.headers['cache-control']]).toEqual([200, 'no-store']);
    expect(listed.body).toEqual({
      ...page,
      isEditingOn: true,
      isTranslationStateKnown: true,
      editors,
      items: [
        { ...row, id: SHIPPED, mail: SHIPPED, state: null, ...mail, changedAt: START.toString() },
      ],
    });

    next = ok({ all: 92, edited: 1 });
    const counted = await call('get', `${TEXTS}/counts?q=order`);
    expect(counted.body).toEqual({ counts: { all: 92, edited: 1 } });

    const subject = { id: 'subject', type: 'subject', name: 'Subject', text: 'Sent', lock: null };
    next = ok({
      mailId: SHIPPED,
      stateId: 'late',
      mail: { ...mail, sentWhen: 'always', states: [{ id: 'late', sentWhen: 'when late' }] },
      editability: 'editable',
      isEditingOn: false,
      parts: [{ ...subject, isRemovable: false, takesParagraphAfter: false }],
      samples: { orderUrl: 'https://example.test' },
      limits: { subject: 100, part: 600 },
      version: 3,
      revision: 1,
      published: text,
      attention: { reason: 'misfit', problems: [{ code: 'mail.unknown' }] },
      draft: {
        ...draft,
        problems: [{ code: 'part.length', part: 'subject' }],
        isBaseChanged: true,
      },
      lastChanged: null,
    });
    const viewed = await call('get', `${one}?state=late`);
    expect(calls.at(-1)!.input).toEqual({ mailId: SHIPPED, stateId: 'late' });
    expect(viewed.body).toMatchObject({
      sentWhen: 'when late',
      parts: [{ ...subject, slotsAllowed: [], slotsRequired: [], value: null, gap: null }],
      attention: { reason: 'misfit', problems: [{ code: 'mail.unknown', part: null }] },
      draft: { isBaseChanged: true, problems: [{ code: 'part.length', part: 'subject' }] },
    });

    const change = { part: 'subject', name: 'Subject', before: 'Sent', after: null };
    const item = { revision: 6, action: 'published', changeKind: 'small-fix', note: null };
    next = ok({
      items: [{ ...item, at: START, byDisplayName: 'Ada', changes: [change] }],
      next: 6,
    });
    const past = await call('get', `${one}/history?before=7`);
    expect(past.body).toEqual({
      items: [{ ...item, at: START.toString(), byDisplayName: 'Ada', changes: [change] }],
      next: 6,
    });
    expect(calls.at(-1)!.input).toEqual({ mailId: SHIPPED, stateId: null, before: 7 });
    await call('get', `${one}/history?before=-1`);
    expect(calls.at(-1)!.input).toMatchObject({ before: 'invalid' });

    next = ok({ mailId: SHIPPED, stateId: null });
    const found = await call('get', `${TEXTS}/by-text/${ADMIN}`);
    expect(found.body).toEqual({ mail: SHIPPED, state: null });
    expect(calls.at(-1)).toMatchObject({ name: 'find', input: { textId: ADMIN } });
  });

  it('sends the list as a file, and a refusal as JSON', async () => {
    const chunks = (async function* () {
      yield await Promise.resolve('Email ID\r\n');
    })();
    next = ok({
      filename: 'emails-2026-12-24.csv',
      contentType: 'text/csv; charset=utf-8',
      chunks,
    });
    const file = await call('get', `${TEXTS}/export?ids=${SHIPPED}`);
    expect([file.status, file.text]).toEqual([200, 'Email ID\r\n']);
    expect(file.headers).toMatchObject({
      'cache-control': 'no-store',
      'content-disposition': 'attachment; filename="emails-2026-12-24.csv"',
      'x-content-type-options': 'nosniff',
    });
    expect(calls.at(-1)).toMatchObject({ name: 'export', input: { ids: SHIPPED } });
    next = err({ code: 'batch.too-large', max: 200 });
    const refused = await call('get', `${TEXTS}/export`);
    expect(refused.status).toBe(413);
    expect(refused.body).toMatchObject({ details: { max: 200 } });
  });

  it('passes every change of a draft to its use case', async () => {
    next = ok(draft);
    const at = { state: null, expectedVersion: 2 };
    const input = { mailId: SHIPPED, stateId: null, expectedVersion: 2 };
    const saved = await call('put', `${one}/draft`, { ...at, text });
    expect([saved.status, saved.body]).toEqual([200, draft]);
    expect(calls.at(-1)!.input).toEqual({ ...input, source: { from: 'written', text } });
    expect((await call('post', `${one}/draft/reset`, at)).status).toBe(200);
    expect(calls.at(-1)!.input).toEqual({ ...input, source: { from: 'default' } });
    await call('post', `${one}/draft/restore`, { ...at, revision: 4 });
    expect(calls.at(-1)!.input).toEqual({ ...input, source: { from: 'history', revision: 4 } });
    next = ok({ version: 3 });
    const discarded = await call('post', `${one}/draft/discard`, at);
    expect(discarded.body).toEqual({ version: 3 });
    expect(calls.at(-1)).toMatchObject({ name: 'discard', input });
  });

  it('publishes, and returns every email at once', async () => {
    next = ok({ version: 4, revision: 1, requestNumber: 12 });
    const change = { expectedVersion: 3, changeKind: 'small-fix', note: 'Typo' };
    const published = await call('post', `${one}/publish`, { state: null, ...change });
    expect([published.status, published.body]).toEqual([
      200,
      { version: 4, revision: 1, requestNumber: 12 },
    ]);
    expect(calls.at(-1)!.input).toEqual({ mailId: SHIPPED, stateId: null, ...change });
    next = ok({ mails: 2 });
    const returned = await call('post', `${TEXTS}/return-all`, {});
    expect([returned.status, returned.body, calls.at(-1)!.name]).toEqual([
      200,
      { mails: 2 },
      'return',
    ]);
  });

  it('shows a preview as data, never as a page', async () => {
    const view = {
      from: 'written',
      languages: ['en', 'fa'],
      language: 'en',
      senderName: 'Mondapac',
      subject: 'On its way',
      previewLine: 'Soon',
      text: 'Plain',
      html: '<html></html>',
      problems: [{ code: 'content.address', part: 'heading' }],
      warnings: [],
    };
    next = ok(view);
    const shown = await call('post', `${one}/preview`, { state: null, source: 'written', text });
    expect([shown.status, shown.body]).toEqual([200, view]);
    expect(shown.headers['content-type']).toMatch(/^application\/json/u);
    expect(shown.headers['cache-control']).toBe('no-store');
    expect(calls.at(-1)).toMatchObject({
      name: 'preview',
      input: { mailId: SHIPPED, stateId: null, source: 'written', text, language: null },
    });
    next = err({ code: 'notifications.mail-text-not-ready' });
    expect((await call('post', `${one}/preview`, { source: 'saved' })).status).toBe(409);
  });

  it('sends tests, and takes no address', async () => {
    const problems = [{ code: 'content.address', part: 'heading' }];
    next = ok({
      mails: [{ mailId: SHIPPED, stateId: null, from: 'draft', outcome: 'problems', problems }],
      retryAt: START,
    });
    const mails = [{ mail: SHIPPED, state: null }];
    const answer = await call('post', `${TEXTS}/test`, { mails });
    expect([answer.status, answer.body]).toEqual([
      200,
      {
        mails: [{ mail: SHIPPED, state: null, from: 'draft', outcome: 'problems', problems }],
        retryAt: START.toString(),
      },
    ]);
    expect(calls.at(-1)).toMatchObject({ name: 'test', input: { mails } });
    expect((await call('post', `${TEXTS}/test`, { mails, to: 'x@example.test' })).status).toBe(400);
    next = err({ code: 'notifications.mail-text-test-no-address' });
    expect((await call('post', `${TEXTS}/test`, { mails })).status).toBe(409);
  });

  it('refuses a change without the CSRF token, a stray field and a caller without a session', async () => {
    const { cookie } = session;
    const version = { state: null, expectedVersion: 0 };
    const bodies: [method: 'put' | 'post', path: string, body: object][] = [
      ['put', `${one}/draft`, { ...version, text }],
      ['post', `${one}/draft/reset`, version],
      ['post', `${one}/draft/restore`, { ...version, revision: 1 }],
      ['post', `${one}/draft/discard`, version],
      ['post', `${one}/publish`, { ...version, changeKind: 'small-fix' }],
      ['post', `${TEXTS}/return-all`, {}],
      ['post', `${one}/preview`, { source: 'saved' }],
      ['post', `${TEXTS}/test`, { mails: [{ mail: SHIPPED }] }],
    ];
    for (const [method, path, body] of bodies) {
      expect((await call(method, path, body, { cookie: cookie! })).status).toBe(403);
      expect((await call(method, path, { ...body, actor: 'me' })).status).toBe(400);
    }
    expect(calls).toEqual([]);
    next = err({ code: 'access.unauthenticated' });
    expect((await call('get', TEXTS, undefined, {})).status).toBe(401);
    expect(calls.at(-1)!.actor).toBe('anonymous');
  });

  it('says what is wrong with a text, when to try again and what a code is for', async () => {
    const publish = () =>
      call('post', `${one}/publish`, { state: null, expectedVersion: 1, changeKind: 'small-fix' });
    const problems = [{ code: 'content.address', part: 'heading' }];
    next = err({ code: 'notifications.mail-text-problems', problems });
    expect((await publish()).body).toMatchObject({ statusCode: 422, details: { problems } });
    next = err({ code: 'notifications.mail-text-limit', retryAt: START });
    expect((await publish()).body).toMatchObject({
      statusCode: 429,
      details: { retryAt: START.toString() },
    });
    const actionKey = 'notifications.mail-text.publish';
    next = err({ code: 'second-factor.required', actionKey });
    expect((await publish()).body).toMatchObject({ statusCode: 403, details: { actionKey } });
    next = err({
      code: 'notifications.conflict',
      lastChanged: { at: START, byDisplayName: 'Ada', byKind: 'member' },
    });
    expect((await publish()).body).toMatchObject({
      statusCode: 409,
      details: { lastChanged: { byDisplayName: 'Ada' } },
    });
    next = err({ code: 'notifications.mail-text-not-found' });
    expect((await call('get', `${TEXTS}/gone`)).status).toBe(404);
  });
});
