import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  testActingAsActor,
  FixedClock,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { WALLET_LIMIT_REPOSITORY } from '../src/modules/wallet/application/ports/wallet-limit.repository';
import {
  WALLET_LIMIT_DEFINITIONS,
  type WalletLimitSetting,
} from '../src/modules/wallet/domain/wallet-limits';
import { AUTHENTICATOR, type Authenticator } from '../src/platform/authz/authenticator';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { MemoryLimits } from './support/dated-limits-fake';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The wallet's numbers over HTTP (commission, payouts and money settings PR 6): the real guards, gate,
// roles, two-step proofs and use cases over a table in memory. Who may read and change, what a code
// opens, the bodies, the status of each refusal, `no-store`, and that no Market sees another's change.

const START = Temporal.Instant.from('2026-12-26T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 360_000, absoluteLifetimeSeconds: 720_000 };
const PATH = '/wallet/admin/limits';
const REASON = 'Agreed with the finance team.';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
/** Two settled Platform Administrators, an admin who only looks and one with no right here. */
const PEOPLE = { sara: 1, omar: 2, viewer: 3, nokey: 4, shopper: 5 } as const;
type Person = keyof typeof PEOPLE;
const VIEW_ROLE = id<'Role'>(0xb1);
const NO_KEY_ROLE = id<'Role'>(0xb2);

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
const clock = new FixedClock(START);
const stored = Object.assign(new MemoryLimits<WalletLimitSetting>(), {
  announce: () => Promise.resolve(false),
  unannounced: () => Promise.resolve([]),
});
let app: NestExpressApplication;

beforeAll(async () => {
  ({ app } = await createTestApp({
    panelOrigins: true,
    override: (builder) =>
      fakes
        .override(builder)
        .overrideProvider(CLOCK)
        .useValue(clock)
        .overrideProvider(WALLET_LIMIT_REPOSITORY)
        .useValue(stored),
  }));
});
afterAll(async () => {
  await app?.close();
});

describe.each(TEST_MARKETS)("the wallet's numbers over HTTP in market %s", (code) => {
  const marketId = code as AccountState['marketId'];
  const market = testMarketContext(code, PLATFORM_TENANT_ID);

  beforeEach(async () => {
    fakes.reset();
    clock.set(START);
    stored.rows.length = 0;
    stored.failure = null;
    await app.get(SeedRoles).execute(testCallContext(market, 'system', 'limits-seed-1'), {});
    for (const [roleId, name, permissionKeys] of [
      [VIEW_ROLE, 'Looks only', ['wallet.settings.view']],
      [NO_KEY_ROLE, 'No wallet', ['identity.admin-account.view']],
    ] as const) {
      fakes.seedRole({
        id: roleId,
        marketId,
        scope: 'platform',
        kind: 'custom',
        seedCode: null,
        seedVersion: null,
        sellerId: null,
        name,
        permissionKeys,
        version: 1,
        createdAt: START,
      });
    }
    const administrator = [...fakes.roles.values()].find(
      (role) => role.marketId === code && role.scope === 'platform' && role.kind === 'system',
    )!.id;
    const roleOf = { sara: administrator, omar: administrator, viewer: VIEW_ROLE } as const;
    for (const [name, n] of Object.entries(PEOPLE)) {
      const accountId = id<'Account'>(n);
      fakes.seedAccount({
        id: accountId,
        marketId,
        population: name === 'shopper' ? 'customer' : 'admin',
        email: { typed: `${name}@example.com`, normalized: `${name}@example.com` },
        displayName: name,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
      if (name === 'shopper') continue;
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(0x100 + n),
        marketId,
        accountId,
        roleId: roleOf[name as keyof typeof roleOf] ?? NO_KEY_ROLE,
        assignedByAccountId: null,
        assignedAt: START.subtract({ hours: 200 }),
        version: 1,
      });
      fakes.factors.set(accountId, {
        id: id<'SecondFactor'>(0x200 + n),
        marketId,
        accountId,
        state: 'active',
        secretCiphertext: 'sealed',
        pendingSecretCiphertext: null,
        lastAcceptedStep: null,
        activatedAt: START.subtract({ hours: 200 }),
        lockedAt: null,
        createdAt: START.subtract({ hours: 200 }),
        recoveryCodes: Array.from({ length: 10 }, (_, index) => ({
          position: index + 1,
          codeHash: new Uint8Array(32).fill(index + 1),
          usedAt: null,
        })),
        version: 1,
      });
    }
  });

  const sessionId = (person: Person) => id<'Session'>(0x300 + PEOPLE[person]);

  /** Signs the person in; the headers of their requests. */
  function signIn(person: Person): Record<string, string> {
    const issued = tokens.issue();
    const population = person === 'shopper' ? 'customer' : 'admin';
    void fakes.sessionRepository.add(
      market,
      openSession({
        id: sessionId(person),
        marketId,
        accountId: id<'Account'>(PEOPLE[person]),
        population,
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-${population}-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
      ...(population === 'admin' ? panelHeaders(code, 'admin') : {}),
      'x-market-id': code,
    };
  }

  /** The two-step code of the person was accepted for this action and this subject. */
  const prove = (person: Person, action: string, subject: string) => {
    const key = `${code}|${sessionId(person)}|wallet.limit.${action}`;
    fakes.stepUpProofs.set(key, clock.now());
    fakes.stepUpSubjects.set(key, subject);
  };
  const get = (headers: Record<string, string>, path = '') =>
    request(app.getHttpServer()).get(`${PATH}${path}`).set(headers);
  const post = (headers: Record<string, string>, path: string, body: object) =>
    request(app.getHttpServer()).post(`${PATH}${path}`).set(headers).send(body);

  const definition = (setting: WalletLimitSetting) =>
    WALLET_LIMIT_DEFINITIONS.find((one) => one.setting === setting)!;
  const limitOf = async (headers: Record<string, string>, setting: WalletLimitSetting) => {
    const answer = await get(headers);
    return (
      answer.body as { limits: { setting: string; amount: string; pending: unknown }[] }
    ).limits.find((one) => one.setting === setting)!;
  };
  /** Asks for the largest amount of a setting, with its code. */
  const raise = async (headers: Record<string, string>, setting: WalletLimitSetting) => {
    const amount = definition(setting).max.toString();
    prove('sara', 'change', `${setting}:${amount}:file`);
    const answer = await post(headers, '', { setting, amount, followsId: null, reason: REASON });
    expect(answer.status).toBe(204);
    return stored.rows.at(-1)!.version;
  };

  it('answers every number with its bounds, and never from a cache', async () => {
    const answer = await get(signIn('viewer'));
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    const { currency, limits } = answer.body as { currency: string; limits: object[] };
    expect(currency).toBe(code === 'AU' ? 'AUD' : 'JPY');
    expect(limits).toMatchObject(
      WALLET_LIMIT_DEFINITIONS.map(({ setting, unit, min, max }) => ({
        setting,
        unit,
        min: min.toString(),
        max: max.toString(),
        amount: expect.stringMatching(/^[0-9]+$/) as string,
        since: null,
        followsId: null,
        pending: null,
      })),
    );
  });

  it('takes a raise from the request over the approval to its cancel, and shows it all', async () => {
    const [sara, omar] = [signIn('sara'), signIn('omar')];
    const before = (await limitOf(sara, 'admin-issue-cap')).amount;
    const { id: change, amount } = await raise(sara, 'admin-issue-cap');
    expect((await limitOf(sara, 'admin-issue-cap')).pending).toMatchObject({
      id: change,
      amount: amount.toString(),
      requestedBy: 'sara',
      startsAt: null,
      blockedBy: 'limit.second-admin-required',
    });
    expect(await limitOf(omar, 'admin-issue-cap')).toMatchObject({
      amount: before,
      pending: { blockedBy: null },
    });

    prove('omar', 'approve', change);
    const approved = await post(omar, `/${change}/approve`, {});
    expect([approved.status, approved.headers['cache-control']]).toEqual([204, 'no-store']);
    prove('sara', 'cancel', change);
    const cancelled = await post(sara, `/${change}/cancel`, { reason: REASON });
    expect([cancelled.status, cancelled.headers['cache-control']]).toEqual([204, 'no-store']);

    const history = await get(signIn('viewer'), '/history');
    expect([history.status, history.headers['cache-control']]).toEqual([200, 'no-store']);
    expect(history.body).toMatchObject({
      changes: [
        {
          id: change,
          before,
          amount: amount.toString(),
          reason: REASON,
          startsAt: START.add({ hours: 72 }).toString(),
          cancelledAt: START.toString(),
          cancelReason: REASON,
        },
      ],
    });
  });

  it('opens one change with one code, given for exactly that change', async () => {
    const sara = signIn('sara');
    const setting = 'expiring-soon-days';
    const input = { setting, amount: '5', followsId: null, reason: REASON };
    const refused = {
      statusCode: 403,
      code: 'second-factor.required',
      details: { actionKey: 'wallet.limit.change' },
    };
    expect((await post(sara, '', input)).body).toEqual(refused);
    prove('sara', 'change', `${setting}:6:file`);
    expect((await post(sara, '', input)).body).toEqual(refused);
    prove('sara', 'change', `${setting}:5:file`);
    expect((await post(sara, '', input)).status).toBe(204);
    const followsId = stored.rows[0]!.version.id;
    expect((await post(sara, '', { ...input, amount: '6', followsId })).body).toEqual(refused);
    expect(stored.rows).toHaveLength(1);
  });

  it('asks for a code of its own to approve and to cancel', async () => {
    const [sara, omar] = [signIn('sara'), signIn('omar')];
    const { id: change } = await raise(sara, 'admin-daily-cap');
    for (const [action, body] of [
      ['approve', {}],
      ['cancel', { reason: REASON }],
    ] as const) {
      const answer = await post(omar, `/${change}/${action}`, body);
      expect([answer.status, answer.body]).toEqual([
        403,
        {
          statusCode: 403,
          code: 'second-factor.required',
          details: { actionKey: `wallet.limit.${action}` },
        },
      ]);
    }
  });

  it('refuses everyone without the right: to look, and to change', async () => {
    const viewer = signIn('viewer');
    const nokey = signIn('nokey');
    const shopper = signIn('shopper');
    const { id: change } = await raise(signIn('sara'), 'admin-daily-cap');
    const writes: readonly [string, object][] = [
      ['', { setting: 'balance-cap', amount: '5', followsId: null, reason: REASON }],
      [`/${change}/approve`, {}],
      [`/${change}/cancel`, { reason: REASON }],
    ];
    for (const path of ['', '/history']) {
      expect((await get(nokey, path)).body).toEqual({ statusCode: 403, code: 'access.denied' });
      expect((await get(shopper, path)).status).toBe(401);
      expect((await get({ 'x-market-id': code }, path)).status).toBe(401);
    }
    for (const [path, body] of writes) {
      for (const headers of [viewer, nokey]) {
        const answer = await post(headers, path, body);
        expect(answer.body).toEqual({ statusCode: 403, code: 'access.denied' });
      }
      expect([401, 403]).toContain((await post(shopper, path, body)).status);
    }
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]!.version.cancelledAt).toBeNull();
  });

  it('refuses an acting-as session on every route', async () => {
    const sara = signIn('sara');
    const { id: change } = await raise(sara, 'balance-cap');
    const authenticator = app.get<Authenticator>(AUTHENTICATOR);
    const real = authenticator.authenticate.bind(authenticator);
    const spy = jest.spyOn(authenticator, 'authenticate').mockImplementation(async (m, c) => {
      const result = await real(m, c);
      return result.ok ? ok(testActingAsActor(m, result.value)) : result;
    });
    try {
      prove('sara', 'cancel', change);
      const answers = [
        await get(sara),
        await get(sara, '/history'),
        await post(sara, '', {}),
        await post(sara, `/${change}/approve`, {}),
        await post(sara, `/${change}/cancel`, { reason: REASON }),
      ];
      expect(answers.map(({ status }) => status)).toEqual([401, 401, 401, 401, 401]);
    } finally {
      spy.mockRestore();
    }
    expect(stored.rows[0]!.version.cancelledAt).toBeNull();
  });

  it('refuses a write without CSRF, with a stray field or not as JSON', async () => {
    const sara = signIn('sara');
    const change = id(0xc0de);
    const bare = Object.fromEntries(
      Object.entries(sara).filter(([header]) => header !== 'x-csrf-token'),
    );
    for (const [path, body] of [
      ['', { setting: 'balance-cap', amount: '5', followsId: null, reason: REASON }],
      [`/${change}/approve`, {}],
      [`/${change}/cancel`, { reason: REASON }],
    ] as const) {
      expect((await post(bare, path, body)).body).toMatchObject({ code: 'request.csrf' });
      const stray = await post(sara, path, { ...body, force: true });
      expect([stray.status, stray.body]).toMatchObject([
        400,
        { details: { fields: [{ path: 'force', code: 'unknown-field' }] } },
      ]);
      const text = await request(app.getHttpServer())
        .post(`${PATH}${path}`)
        .set({ ...sara, 'content-type': 'text/plain' })
        .send('x');
      expect(text.status).toBe(415);
    }
    expect(stored.rows).toHaveLength(0);
  });

  it('does not find a change of another Market', async () => {
    const { id: change } = await raise(signIn('sara'), 'balance-cap');
    // The same row, as if the other Market had written it.
    const [row] = stored.rows.splice(0);
    stored.rows.push({ ...row!, marketId: code === 'AU' ? 'ZZ' : 'AU' });
    const omar = signIn('omar');
    prove('omar', 'cancel', change);
    for (const [path, body] of [
      [`/${change}/cancel`, { reason: REASON }],
      [`/${change}/approve`, {}],
    ] as const) {
      expect((await post(omar, path, body)).body).toEqual({
        statusCode: 404,
        code: 'limit.not-found',
      });
    }
    expect((await get(omar, '/history')).body).toEqual({ changes: [] });
  });

  it('shows no number when they cannot be read', async () => {
    const sara = signIn('sara');
    stored.failure = new Error('down');
    const answer = await get(sara);
    expect(answer.status).toBe(500);
    expect(JSON.stringify(answer.body)).not.toContain('balance-cap');
  });

  it('answers each refusal of a change with its status', async () => {
    const [sara, omar] = [signIn('sara'), signIn('omar')];
    const answered = async (sent: ReturnType<typeof post>) => {
      const answer = await sent;
      const { code: refusal } = answer.body as { code: string };
      expect(answer.body).toEqual({ statusCode: answer.status, code: refusal });
      return [answer.status, refusal];
    };
    const ask = (setting: string, amount: bigint, followsId: string | null = null) =>
      answered(post(sara, '', { setting, amount: amount.toString(), followsId, reason: REASON }));
    const daily = definition('admin-daily-cap').max;

    expect(await ask('minimum-card', 1n)).toEqual([404, 'limit.not-found']);
    expect(await ask('balance-cap', 1n, id(0xdead))).toEqual([409, 'conflict.stale']);
    const balance = await raise(sara, 'balance-cap');
    expect(await ask('balance-cap', 1n)).toEqual([409, 'limit.pending']);

    const { id: change } = await raise(sara, 'admin-issue-cap');
    const approve = (headers: typeof sara) => answered(post(headers, `/${change}/approve`, {}));
    expect(await approve(sara)).toEqual([409, 'limit.second-admin-required']);
    // Omar got the role an hour ago.
    const [assignment] = [...fakes.assignments.values()].filter(
      ({ accountId }) => accountId === id(PEOPLE.omar),
    );
    fakes.seedAssignment({ ...assignment!, assignedAt: START.subtract({ hours: 1 }) });
    expect(await approve(omar)).toEqual([409, 'limit.second-admin-waiting']);
    expect(await ask('admin-daily-cap', daily)).toEqual([409, 'limit.second-admin-missing']);
    const spy = jest
      .spyOn(fakes.assignmentRepository, 'activeHoldersSince')
      .mockRejectedValue(new Error('down'));
    try {
      expect(await ask('admin-daily-cap', daily)).toEqual([503, 'access.unavailable']);
    } finally {
      spy.mockRestore();
    }

    clock.set(START.add({ hours: 72 }));
    expect(await answered(post(sara, `/${balance.id}/cancel`, { reason: REASON }))).toEqual([
      409,
      'limit.started',
    ]);
  });

  it('answers a wrong amount or reason with the field', async () => {
    const sara = signIn('sara');
    const input = { setting: 'balance-cap', amount: '5', followsId: null, reason: REASON };
    for (const [wrong, path, problem] of [
      [{ amount: '200001' }, 'amount', 'range'],
      [{ amount: 5 }, 'amount', 'format'],
      [{ reason: 'short' }, 'reason', 'length'],
      [{ followsId: 'x' }, 'followsId', 'format'],
    ] as const) {
      const answer = await post(sara, '', { ...input, ...wrong });
      expect([answer.status, answer.body]).toMatchObject([
        400,
        { code: 'validation.failed', details: { fields: [{ path, code: problem }] } },
      ]);
    }
  });
});
