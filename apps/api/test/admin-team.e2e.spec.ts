import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { AcceptAdminInvitation } from '../src/modules/identity/application/use-cases/accept-admin-invitation.use-case';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import { SendInvitationMail } from '../src/modules/identity/application/use-cases/send-invitation-mail.use-case';
import { StartAdminInvitationAcceptance } from '../src/modules/identity/application/use-cases/start-admin-invitation-acceptance.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { decodeBase32Secret } from '../src/modules/identity/domain/otpauth';
import { openSession } from '../src/modules/identity/domain/session';
import { TOTP } from '../src/modules/identity/domain/totp';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { hotp } from '../src/modules/identity/infrastructure/second-factor/totp';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import {
  IDENTITY_MARKET_POLICY,
  type IdentityMarketPolicy,
} from '../src/modules/identity/application/ports/identity-market-policy';
import { MarketConfigIdentityPolicy } from '../src/modules/identity/infrastructure/market-config-identity-policy';
import { STEP_UP_CONSUMER_SOURCE, STEP_UP_SOURCE } from '../src/platform/authz';
import { CLOCK } from '../src/platform/clock/clock.module';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { FakeStepUp } from './support/step-up-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import type { LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The admin team routes over HTTP (identity design 3.1, 3.4, 3.6, 5.3 to 5.5; slices 8a-2 and
// 8b): the real guards, controller and use cases, with identity's database ports and the mail
// transport as in-memory fakes and a fixed clock. Admin sessions are seeded into the fake store
// (slice 7b's tests cover how one opens); the invitee's acceptance runs through the use cases.

/** A reviewed write's answer (Admin Inbox › System requests). */
type Reviewed = { code: string; request: unknown; review: unknown };

const START = Temporal.Instant.from('2026-10-08T10:00:00Z');
const PASSWORD = 'correct horse battery staple';
const CLIENT = { origin: '203.0.113.7', address: '203.0.113.7' };
const INVITEE = 'New.Admin@Example.com';
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };

const id = <T extends string>(text: string): Id<T> => {
  const parsed = parseId(text);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const n12 = (n: number) => String(n).padStart(12, '0');
const accountId = (n: number) => id<'Account'>(`01990000-0000-7000-8000-${n12(0xa000 + n)}`);
const ROOT = accountId(1);
const ROOT2 = accountId(2);
const VIEWER = accountId(3);
const CUSTOMER = accountId(4);
const MISSING = '01990000-0000-7000-8000-00000000ffff';

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
let clock: FixedClock;
let stepUp: FakeStepUp;
let deliveries = 0;

/** The answer of `GET profile/sessions` (profile package 4). */
type OwnSessionsBody = { items: { current: boolean; device: string | null }[] };
describe('admin team routes over HTTP (integration, slices 8a-2 and 8b)', () => {
  let app: NestExpressApplication;
  const apps = new SharedTestApps();
  let logLines: LogLine[];
  const http = () => request(app.getHttpServer());

  /**
   * The admin two-step code of the team changes (#491) is allowed by default here, as the seller
   * team routes do in their suite; `realStepUp` keeps identity's own guard and consumer, which
   * the "admin two-step code" tests below exercise.
   */
  async function boot(
    options: {
      readonly withoutInvitationLifetime?: boolean;
      readonly realStepUp?: boolean;
    } = {},
  ) {
    ({ app, logLines } = await apps.get(JSON.stringify(options), {
      env: { LOG_LEVEL: 'info' },
      panelOrigins: true,
      override: (builder) => {
        const clocked = fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(current(() => clock));
        const built =
          options.realStepUp === true
            ? clocked
            : clocked
                .overrideProvider(STEP_UP_SOURCE)
                .useValue({ check: () => Promise.resolve(ok(undefined)) })
                .overrideProvider(STEP_UP_CONSUMER_SOURCE)
                .useValue(current(() => stepUp));
        return options.withoutInvitationLifetime === true
          ? built
              .overrideProvider(IDENTITY_MARKET_POLICY)
              .useFactory({ factory: withoutInvitationLifetime, inject: [MarketRegistry] })
          : built;
      },
    }));
  }

  /** The real policy of a Market that configures no admin invitation lifetime. */
  function withoutInvitationLifetime(markets: MarketRegistry): IdentityMarketPolicy {
    const base = new MarketConfigIdentityPolicy(markets);
    return Object.assign(Object.create(base) as IdentityMarketPolicy, {
      invitationLifetimeMinutes: () => null,
    });
  }

  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);
  const systemOf = (code: string) => testCallContext(marketOf(code), 'system', 'admin-team-0001');
  const anonymousOf = (code: string) =>
    testCallContext(marketOf(code), 'anonymous', 'admin-team-0002');
  const delivery = (subscriber: string) => ({
    eventId: `0199eeee-0000-7000-8000-${n12(++deliveries)}` as Id<'event'>,
    subscriber,
    attempt: 1,
  });
  const roleOf = (seedCode: string) =>
    [...fakes.roles.values()].find((r) => r.scope === 'platform' && r.seedCode === seedCode)!.id;
  const roleIdOf = (account: Id<'Account'>) =>
    [...fakes.assignments.values()].find((a) => a.accountId === account)?.roleId;

  /** Seeds the roles (through the job's use case) and the accounts of the Market. */
  async function seeded(code: string) {
    await app.get(SeedRoles).execute(systemOf(code), {});
    const marketId = code as AccountState['marketId'];
    const account = (n: number, idOf: Id<'Account'>, population: AccountState['population']) =>
      fakes.seedAccount({
        id: idOf,
        marketId,
        population,
        email: { typed: `a${n}@example.com`, normalized: `a${n}@example.com` },
        displayName: population === 'customer' ? null : `Account ${n}`,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf(PASSWORD), changedAt: START },
      });
    const admin = (n: number, idOf: Id<'Account'>, seedCode: string) => {
      account(n, idOf, 'admin');
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(`01990000-0000-7000-8000-${n12(0xe100 + n)}`),
        marketId,
        accountId: idOf,
        roleId: roleOf(seedCode),
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    };
    admin(1, ROOT, 'platform-administrator');
    admin(2, ROOT2, 'platform-administrator');
    admin(3, VIEWER, 'viewer');
    account(4, CUSTOMER, 'customer');
  }

  /** An admin session of `account`, stored as a sign-in would; answers its headers. */
  function sessionOf(code: string, account: Id<'Account'>, n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(`01990000-0000-7000-8000-${n12(0xf100 + n)}`),
        marketId: code as AccountState['marketId'],
        accountId: account,
        population: 'admin',
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  const post = (code: string, path: string, body: unknown, headers: Record<string, string>) =>
    http()
      .post(`/identity/admin/${path}`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers })
      .send(body as object);

  /** Runs the invitation mail of the last issued invitation; answers the token it carried. */
  async function mailed(code: string): Promise<string> {
    const event = fakes.events.filter((e) => e.type === 'identity.invitation-issued.v1').at(-1)!;
    const sent = await app.get(SendInvitationMail).execute(systemOf(code), {
      delivery: delivery('identity.invitation-mail'),
      invitationId: (event.payload as { invitationId: Id }).invitationId,
      aggregateVersion: event.aggregateVersion,
    });
    expect(sent).toMatchObject({ ok: true, value: { code: 'invitation-mail.sent' } });
    return /#(mi1_[A-Za-z0-9_-]{43})/.exec(fakes.mails.at(-1)!.text)![1]!;
  }

  /** The invitee's acceptance through the use cases. */
  async function accept(code: string, token: string) {
    const ready = await app.get(StartAdminInvitationAcceptance).execute(anonymousOf(code), {
      token,
      displayName: 'Invited Admin',
      password: PASSWORD,
      client: CLIENT,
    });
    if (!ready.ok) return ready;
    const secret = ready.value.secret;
    return app.get(AcceptAdminInvitation).execute(anonymousOf(code), {
      token,
      displayName: 'Invited Admin',
      password: PASSWORD,
      secret,
      tag: ready.value.tag,
      expiresAt: ready.value.expiresAt.toString(),
      code: hotp(
        decodeBase32Secret(secret)!,
        Math.floor(clock.now().epochMilliseconds / 1000 / TOTP.periodSeconds),
      ),
      client: CLIENT,
    });
  }

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    stepUp = new FakeStepUp();
  });
  afterAll(() => apps.close());

  it('logs each outcome with the correlation id, never the invitee address', async () => {
    await boot();
    await seeded('AU');
    const root = sessionOf('AU', ROOT, 1);

    const issued = await post(
      'AU',
      'invitations',
      { email: INVITEE, roleId: roleOf('viewer') },
      root,
    );

    expect(issued.status).toBe(201);
    expect(logLines.find((l) => l.msg === 'identity.admin-invite')).toMatchObject({
      outcome: 'invitation.issued',
      marketId: 'AU',
      correlationId: issued.headers['x-correlation-id'] as string,
    });
    expect(JSON.stringify(logLines).toLowerCase()).not.toContain(INVITEE.toLowerCase());
    expect(JSON.stringify(fakes.audits).toLowerCase()).not.toContain(INVITEE.toLowerCase());
  });

  describe.each(TEST_MARKETS)(
    'the admin two-step code of the team changes in market %s (#491; ops test, 29 Nov 2026)',
    (code) => {
      const sessionIdOf = (n: number) =>
        id<'Session'>(`01990000-0000-7000-8000-${n12(0xf100 + n)}`);
      const prove = (n: number, actionKey: string) =>
        fakes.stepUpProofs.set(`${code}|${sessionIdOf(n)}|${actionKey}`, clock.now());
      const send = (
        method: 'post' | 'put' | 'delete',
        path: string,
        body: unknown,
        headers: Record<string, string>,
      ) =>
        http()
          [method](`/identity/admin/${path}`)
          .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers })
          .send(body as object);

      function activeFactor(account: Id<'Account'>) {
        fakes.factors.set(account, {
          id: id<'SecondFactor'>('01990000-0000-7000-8000-00000000f3aa'),
          marketId: code as AccountState['marketId'],
          accountId: account,
          state: 'active',
          secretCiphertext: 'sealed',
          pendingSecretCiphertext: null,
          lastAcceptedStep: 1,
          activatedAt: START,
          lockedAt: null,
          createdAt: START,
          recoveryCodes: Array.from({ length: 10 }, (_, i) => ({
            position: i + 1,
            codeHash: new Uint8Array(32).fill(i + 1),
            usedAt: null,
          })),
          version: 1,
        });
      }

      /** What a refused change must leave as it was. */
      function snapshot() {
        return {
          viewerRole: roleIdOf(VIEWER),
          viewerStatus: fakes.accounts.get(VIEWER)!.status,
          viewerFactor: fakes.factors.has(VIEWER),
          invitations: fakes.invitations.size,
          roles: [...fakes.roles.values()].map((r) => `${r.id}:${r.version}`).sort(),
        };
      }

      // Every guarded route; the guard refuses before the body or the path id is read.
      const ROUTES = [
        ['invite', 'post', 'invitations', 'identity.admin-team.invite'],
        ['change role', 'post', `accounts/${VIEWER}/role`, 'identity.admin-team.change-role'],
        ['enable', 'post', `accounts/${VIEWER}/enable`, 'identity.admin-team.enable'],
        [
          'reset the second factor',
          'post',
          `accounts/${VIEWER}/second-factor/reset`,
          'identity.admin-team.reset-second-factor',
        ],
        ['create a role', 'post', 'roles', 'identity.platform-roles.change'],
        ['edit a role', 'put', 'roles/:role', 'identity.platform-roles.change'],
        ['delete a role', 'delete', 'roles/:role', 'identity.platform-roles.change'],
      ] as const;
      const pathOf = (path: string) => path.replace(':role', roleOf('viewer'));

      it.each(ROUTES)(
        '%s: 403 second-factor.required with the action key and nothing written',
        async (_n, method, path, actionKey) => {
          await boot({ realStepUp: true });
          await seeded(code);
          activeFactor(ROOT);
          fakes.factors.set(VIEWER, { ...fakes.factors.get(ROOT)!, accountId: VIEWER });
          const root = sessionOf(code, ROOT, 1);
          // A proof of another action does not count.
          prove(
            1,
            actionKey === 'identity.admin-team.invite'
              ? 'identity.admin-team.enable'
              : 'identity.admin-team.invite',
          );
          fakes.events.length = 0;
          fakes.audits.length = 0;
          const before = snapshot();

          const refused = await send(method, pathOf(path), {}, root);

          expect([refused.status, refused.body]).toEqual([
            403,
            { statusCode: 403, code: 'second-factor.required', details: { actionKey } },
          ]);
          expect(snapshot()).toEqual(before);
          expect(fakes.events).toEqual([]);
          expect(fakes.audits).toEqual([]);
        },
      );

      it.each(ROUTES)(
        '%s: an admin without an active factor is sent to set one up',
        async (_n, method, path, actionKey) => {
          await boot({ realStepUp: true });
          await seeded(code);
          const root = sessionOf(code, ROOT, 1);

          const refused = await send(method, pathOf(path), {}, root);

          expect([refused.status, refused.body]).toEqual([
            403,
            { statusCode: 403, code: 'second-factor.enrolment-required', details: { actionKey } },
          ]);
        },
      );

      it('a fresh proof lets one change through and is spent by it; the next asks again', async () => {
        await boot({ realStepUp: true });
        await seeded(code);
        activeFactor(ROOT);
        const root = sessionOf(code, ROOT, 1);
        const body = { roleId: roleOf('operations-support') };

        prove(1, 'identity.admin-team.change-role');
        const changed = await send('post', `accounts/${VIEWER}/role`, body, root);
        expect([changed.status, (changed.body as { code: string }).code]).toEqual([
          200,
          'role.assigned',
        ]);
        expect(roleIdOf(VIEWER)).toBe(roleOf('operations-support'));
        expect(
          fakes.stepUpProofs.has(`${code}|${sessionIdOf(1)}|identity.admin-team.change-role`),
        ).toBe(false);

        const again = await send(
          'post',
          `accounts/${VIEWER}/role`,
          { roleId: roleOf('viewer') },
          root,
        );
        expect([again.status, (again.body as { code: string }).code]).toEqual([
          403,
          'second-factor.required',
        ]);
        expect(roleIdOf(VIEWER)).toBe(roleOf('operations-support'));
      });

      it('a fresh proof lets an invitation and a role creation through, once each', async () => {
        await boot({ realStepUp: true });
        await seeded(code);
        activeFactor(ROOT);
        const root = sessionOf(code, ROOT, 1);

        prove(1, 'identity.admin-team.invite');
        const invited = await send(
          'post',
          'invitations',
          { email: INVITEE, roleId: roleOf('viewer') },
          root,
        );
        expect(invited.status).toBe(201);
        const second = await send(
          'post',
          'invitations',
          { email: `x.${INVITEE}`, roleId: roleOf('viewer') },
          root,
        );
        expect((second.body as { code: string }).code).toBe('second-factor.required');

        prove(1, 'identity.platform-roles.change');
        const created = await send(
          'post',
          'roles',
          { name: 'Fresh code', permissionKeys: [] },
          root,
        );
        expect([created.status, (created.body as { code: string }).code]).toEqual([
          201,
          'role.created',
        ]);
        const again = await send(
          'post',
          'roles',
          { name: 'Fresh code 2', permissionKeys: [] },
          root,
        );
        expect((again.body as { code: string }).code).toBe('second-factor.required');
      });

      it('a disable, a re-send and a revoke ask for no code and spend none', async () => {
        await boot({ realStepUp: true });
        await seeded(code);
        activeFactor(ROOT);
        const root = sessionOf(code, ROOT, 1);
        prove(1, 'identity.admin-team.invite');
        const invited = await send(
          'post',
          'invitations',
          { email: INVITEE, roleId: roleOf('viewer') },
          root,
        );
        const invitationId = (invited.body as { invitationId: string }).invitationId;

        const disabled = await send('post', `accounts/${VIEWER}/disable`, {}, root);
        const resent = await send('post', `invitations/${invitationId}/resend`, {}, root);
        const revoked = await send('post', `invitations/${invitationId}/revoke`, {}, root);

        expect([disabled.status, resent.status, revoked.status]).toEqual([200, 200, 200]);
        expect(fakes.accounts.get(VIEWER)!.status).toBe('disabled');
        expect(fakes.stepUpProofs.size).toBe(0);
      });
    },
  );

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('a reviewed invitation needs a note and answers its review; never the address in its values', async () => {
      await boot();
      await seeded(code);
      fakes.review.review('people', 'high');
      const root = sessionOf(code, ROOT, 1);
      const body = { email: INVITEE, roleId: roleOf('viewer') };

      // The fakes keep no rollback: the refused try uses another address (test/db/people-review
      // shows its unit keeps nothing).
      const unnoted = await post(code, 'invitations', { ...body, email: `x.${INVITEE}` }, root);
      expect([unnoted.status, (unnoted.body as { code: string }).code]).toEqual([
        400,
        'validation.failed',
      ]);
      const badNote = await post(code, 'invitations', { ...body, note: ['x'] }, root);
      expect([badNote.status, (badNote.body as { code: string }).code]).toEqual([
        400,
        'validation.failed',
      ]);
      const issued = await post(code, 'invitations', { ...body, note: 'Joins support' }, root);
      expect([issued.status, issued.body]).toEqual([
        201,
        {
          code: 'invitation.issued',
          invitationId: expect.any(String) as string,
          request: { id: expect.any(String) as string, number: 1 },
        },
      ]);
      const invitationId = (issued.body as { invitationId: string }).invitationId;
      expect(fakes.review.opened).toEqual([
        {
          area: 'people',
          subjectKind: 'identity.admin-invitation',
          subjectRef: invitationId,
          before: { exists: false },
          after: { exists: true, roleId: roleOf('viewer') },
          note: 'Joins support',
          risk: 'high',
        },
      ]);
      expect(JSON.stringify(fakes.review.opened).toLowerCase()).not.toContain(
        INVITEE.toLowerCase(),
      );
    });

    it("a sensitive role's invitation waits for approval: 202, nothing mailed, 409 while it waits (owner decision of 18 Nov 2026)", async () => {
      await boot();
      await seeded(code);
      fakes.review.review('people', 'high');
      const root = sessionOf(code, ROOT, 1);
      const administrator = roleOf('platform-administrator');

      const roles = await http()
        .get('/identity/admin/roles')
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...root });
      const flags = new Map(
        (roles.body as { items: { roleId: string; sensitive: boolean }[] }).items.map((item) => [
          item.roleId,
          item.sensitive,
        ]),
      );
      expect([flags.get(administrator), flags.get(roleOf('viewer'))]).toEqual([true, false]);

      const proposed = await post(
        code,
        'invitations',
        { email: INVITEE, roleId: administrator, note: 'A second Platform Administrator' },
        root,
      );
      expect([proposed.status, proposed.body]).toEqual([
        202,
        {
          code: 'invitation.proposed',
          invitationId: expect.any(String) as string,
          request: { id: expect.any(String) as string, number: 1 },
        },
      ]);
      const invitationId = (proposed.body as { invitationId: string }).invitationId;
      expect(fakes.review.opened).toEqual([]);
      expect(fakes.review.proposed).toEqual([
        {
          area: 'people',
          subjectKind: 'identity.admin-invitation-sensitive',
          subjectRef: invitationId,
          before: { roleId: administrator, roleVersion: 1 },
          after: { action: 'invite', roleId: administrator },
          note: 'A second Platform Administrator',
          risk: 'high',
        },
      ]);
      // Nothing is sent, so no link exists: no issue event, no mail.
      expect(fakes.events.filter((e) => e.type === 'identity.invitation-issued.v1')).toEqual([]);
      expect(fakes.mails).toEqual([]);
      expect(logLines.find((l) => l.msg === 'identity.admin-invite')).toMatchObject({
        outcome: 'invitation.proposed',
        correlationId: proposed.headers['x-correlation-id'] as string,
      });

      // One pending or waiting invitation per address: 409, nothing filed.
      const again = await post(
        code,
        'invitations',
        { email: INVITEE, roleId: administrator, note: 'Again' },
        sessionOf(code, ROOT2, 2),
      );
      expect([again.status, (again.body as { code: string }).code]).toEqual([
        409,
        'invitation.already-pending',
      ]);
      expect(fakes.review.proposed).toHaveLength(1);

      // The team list shows it waiting, and it cannot be re-sent before the approval.
      const team = await http()
        .get('/identity/admin/team')
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...root });
      const row = (
        team.body as {
          items: {
            invitationId?: string;
            status: string;
            actions: { resend?: { allowed: boolean } };
          }[];
        }
      ).items.find((item) => item.invitationId === invitationId);
      expect(row).toMatchObject({
        status: 'awaiting-approval',
        actions: { resend: { allowed: false } },
      });
      const resend = await post(code, `invitations/${invitationId}/resend`, {}, root);
      expect([resend.status, (resend.body as { code: string }).code]).toEqual([
        409,
        'invitation.rejected',
      ]);
      expect(fakes.mails).toEqual([]);

      const written = JSON.stringify([fakes.review.proposed, fakes.audits, logLines]);
      expect(written.toLowerCase()).not.toContain(INVITEE.toLowerCase());
    });

    it('invites an admin with a role; the acceptance gives that role, assigned by the inviter', async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);

      const issued = await post(
        code,
        'invitations',
        { email: INVITEE, roleId: roleOf('viewer') },
        root,
      );
      expect(issued.status).toBe(201);
      expect(issued.body).toEqual({
        code: 'invitation.issued',
        invitationId: expect.any(String) as string,
        request: null,
      });
      const token = await mailed(code);

      await expect(accept(code, token)).resolves.toMatchObject({ ok: true });
      const invitee = [...fakes.accounts.values()].find(
        (a) => a.email.normalized === INVITEE.toLowerCase(),
      )!;
      expect(invitee.population).toBe('admin');
      expect([...fakes.assignments.values()].find((a) => a.accountId === invitee.id)).toMatchObject(
        { roleId: roleOf('viewer'), assignedByAccountId: ROOT },
      );
      expect(fakes.audits.filter((a) => a.action === 'identity.invitation.issued')).toEqual([
        expect.objectContaining({ actor: 'authenticated', marketId: code }),
      ]);
    });

    it('refuses the acceptance once the inviter is disabled (Hassan 14.2)', async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);
      const root2 = sessionOf(code, ROOT2, 2);

      await post(code, 'invitations', { email: INVITEE, roleId: roleOf('viewer') }, root2);
      const token = await mailed(code);
      const disabled = await post(code, `accounts/${ROOT2}/disable`, {}, root);
      expect(disabled.status).toBe(200);

      await expect(accept(code, token)).resolves.toEqual({
        ok: false,
        error: { code: 'invitation.rejected' },
      });
      expect([...fakes.accounts.values()].filter((a) => a.population === 'admin')).toHaveLength(3);
    });

    it("changes an admin's role, and refuses one's own", async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);

      const changed = await post(
        code,
        `accounts/${VIEWER}/role`,
        { roleId: roleOf('operations-support') },
        root,
      );
      expect(changed.status).toBe(200);
      expect(changed.body).toEqual({
        code: 'role.assigned',
        accountId: VIEWER,
        roleId: roleOf('operations-support'),
        request: null,
      });
      expect(roleIdOf(VIEWER)).toBe(roleOf('operations-support'));

      const self = await post(code, `accounts/${ROOT}/role`, { roleId: roleOf('viewer') }, root);
      expect(self.status).toBe(403);
      expect(self.body).toEqual({ statusCode: 403, code: 'member.self' });
      const malformed = await post(code, `accounts/${VIEWER}/role`, { roleId: 'x' }, root);
      expect(malformed.status).toBe(400);
      expect(malformed.body).toMatchObject({ code: 'validation.failed' });
    });

    it('lets any admin, even a viewer, change only its own display name', async () => {
      await boot();
      await seeded(code);
      const viewer = sessionOf(code, VIEWER, 3);
      const put = (body: unknown, headers: Record<string, string>) =>
        http()
          .put('/identity/admin/profile/display-name')
          .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers })
          .send(body as object);

      const renamed = await put({ displayName: ' Viewer Vee ' }, viewer);
      expect(renamed.status).toBe(200);
      expect(renamed.body).toEqual({ code: 'display-name-changed', changed: true });
      expect(fakes.accounts.get(VIEWER)!.displayName).toBe('Viewer Vee');
      expect(fakes.accounts.get(ROOT)!.displayName).toBe('Account 1');
      // The body names no account: an extra field is refused, never used.
      const sneaky = await put({ displayName: 'Vee', accountId: ROOT }, viewer);
      expect(sneaky.status).toBe(400);
      expect(sneaky.body).toMatchObject({ code: 'validation.failed' });
      expect(fakes.accounts.get(ROOT)!.displayName).toBe('Account 1');
      const noCsrf = await put({ displayName: 'Vee' }, { cookie: viewer.cookie });
      expect(noCsrf.body).toEqual({ statusCode: 403, code: 'request.csrf' });
      const noSession = await put({ displayName: 'Vee' }, {});
      expect(noSession.status).toBe(401);
      const session = await http()
        .get('/identity/admin/session')
        .set({ 'x-market-id': code, cookie: viewer.cookie });
      expect(session.body).toMatchObject({
        displayName: 'Viewer Vee',
        lastSignInAt: null,
        // The Market's own zone, the panel's fallback for local days (ADR-0005).
        marketTimezone: code === 'AU' ? 'Australia/Brisbane' : 'Asia/Tokyo',
      });
    });

    it('lists only its own devices and signs out of the others, keeping this one', async () => {
      await boot();
      await seeded(code);
      const here = sessionOf(code, VIEWER, 3);
      const elsewhere = sessionOf(code, VIEWER, 4);
      const root = sessionOf(code, ROOT, 1);
      const list = (headers: Record<string, string>) =>
        http()
          .get('/identity/admin/profile/sessions')
          .set({ 'x-market-id': code, cookie: headers.cookie ?? '' });

      const listed = await list(here);
      expect(listed.status).toBe(200);
      expect(listed.headers['cache-control']).toBe('no-store');
      expect((listed.body as OwnSessionsBody).items).toHaveLength(2);
      expect((listed.body as OwnSessionsBody).items[0]).toMatchObject({
        current: true,
        device: null,
      });
      expect(JSON.stringify(listed.body)).not.toMatch(/01990000-0000-7000-8000-/);

      const signOut = (headers: Record<string, string>) =>
        http()
          .post('/identity/admin/profile/sessions/sign-out-others')
          .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers })
          .send({});
      const noCsrf = await signOut({ cookie: here.cookie });
      expect(noCsrf.body).toEqual({ statusCode: 403, code: 'request.csrf' });
      const done = await signOut(here);
      expect(done.status).toBe(200);
      expect(done.body).toEqual({ code: 'other-sessions-signed-out', revokedSessions: 1 });

      expect(((await list(here)).body as OwnSessionsBody).items).toHaveLength(1);
      expect((await list(elsewhere)).status).toBe(401);
      // Another admin's session is untouched.
      expect((await list(root)).status).toBe(200);
    });

    it('disables an admin: its session stops working at once; enables it again', async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);
      const viewer = sessionOf(code, VIEWER, 3);
      const before = await http()
        .get('/identity/admin/session')
        .set({ 'x-market-id': code, cookie: viewer.cookie });
      expect(before.status).toBe(200);

      const disabled = await post(code, `accounts/${VIEWER}/disable`, {}, root);
      expect(disabled.status).toBe(200);
      expect(disabled.body).toEqual({ code: 'account.disabled', accountId: VIEWER, request: null });
      const after = await http()
        .get('/identity/admin/session')
        .set({ 'x-market-id': code, cookie: viewer.cookie });
      expect(after.status).toBe(401);

      const again = await post(code, `accounts/${VIEWER}/disable`, {}, root);
      expect(again.status).toBe(409);
      expect(again.body).toEqual({ statusCode: 409, code: 'account.already-disabled' });
      const enabled = await post(code, `accounts/${VIEWER}/enable`, {}, root);
      expect(enabled.status).toBe(200);
      expect(enabled.body).toEqual({ code: 'account.enabled', accountId: VIEWER, request: null });
    });

    it('takes a note and answers the review request where people is reviewed (System requests)', async () => {
      await boot();
      await seeded(code);
      fakes.review.review('people', 'high');
      const root = sessionOf(code, ROOT, 1);

      const team = await http()
        .get('/identity/admin/team')
        .set({ 'x-market-id': code, cookie: root.cookie });
      expect((team.body as Reviewed).review).toEqual({ reviewed: true, risk: 'high' });

      const badNote = await post(
        code,
        `accounts/${VIEWER}/role`,
        { roleId: roleOf('operations-support'), note: 7 },
        root,
      );
      expect([badNote.status, (badNote.body as Reviewed).code]).toEqual([400, 'validation.failed']);
      const changed = await post(
        code,
        `accounts/${VIEWER}/role`,
        { roleId: roleOf('operations-support'), note: 'Covers support' },
        root,
      );
      expect(changed.status).toBe(200);
      expect((changed.body as Reviewed).request).toEqual({
        id: expect.any(String) as string,
        number: 1,
      });
      // Without a note the change is refused (its unit keeps nothing: test/db/people-review).
      const noNote = await post(
        code,
        `accounts/${VIEWER}/role`,
        { roleId: roleOf('viewer') },
        root,
      );
      expect([noNote.status, (noNote.body as Reviewed).code]).toEqual([400, 'validation.failed']);

      // A disable is a stop: no note needed, never a request.
      const disabled = await post(code, `accounts/${VIEWER}/disable`, {}, root);
      expect([disabled.status, (disabled.body as Reviewed).request]).toEqual([200, null]);
      const unknownField = await post(code, `accounts/${VIEWER}/enable`, { reason: 'x' }, root);
      expect([unknownField.status, (unknownField.body as Reviewed).code]).toEqual([
        400,
        'validation.failed',
      ]);
      const enabled = await post(code, `accounts/${VIEWER}/enable`, { note: 'Back' }, root);
      expect(enabled.status).toBe(200);
      expect(enabled.body).toEqual({
        code: 'account.enabled',
        accountId: VIEWER,
        request: { id: expect.any(String) as string, number: 2 },
      });
      expect(fakes.review.opened.map((change) => [change.subjectKind, change.note])).toEqual([
        ['identity.admin-roles', 'Covers support'],
        ['identity.admin-status', 'Back'],
      ]);
    });

    it('disables a customer, and answers 404 for an admin id on the customer route', async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);

      const disabled = await post(code, `customers/${CUSTOMER}/disable`, {}, root);
      expect(disabled.status).toBe(200);
      expect(fakes.accounts.get(CUSTOMER)!.status).toBe('disabled');
      const wrongKind = await post(code, `customers/${VIEWER}/disable`, {}, root);
      expect(wrongKind.status).toBe(404);
      expect(wrongKind.body).toEqual({ statusCode: 404, code: 'account.unknown' });
    });

    it("resets another admin's second factor; 409 when it has none", async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);
      fakes.factors.set(VIEWER, {
        id: id<'SecondFactor'>('01990000-0000-7000-8000-00000000f301'),
        marketId: code as AccountState['marketId'],
        accountId: VIEWER,
        state: 'pending',
        secretCiphertext: 'sealed',
        pendingSecretCiphertext: null,
        lastAcceptedStep: null,
        activatedAt: null,
        lockedAt: null,
        createdAt: START,
        recoveryCodes: [],
        version: 1,
      });

      const reset = await post(code, `accounts/${VIEWER}/second-factor/reset`, {}, root);
      expect(reset.status).toBe(200);
      expect(reset.body).toEqual({ code: 'second-factor.reset', accountId: VIEWER });
      expect(fakes.factors.has(VIEWER)).toBe(false);
      const none = await post(code, `accounts/${VIEWER}/second-factor/reset`, {}, root);
      expect(none.status).toBe(409);
      expect(none.body).toEqual({ statusCode: 409, code: 'second-factor.none' });
    });

    it('resends and revokes an invitation; a malformed or missing id is the same 404', async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);
      const issued = await post(
        code,
        'invitations',
        { email: INVITEE, roleId: roleOf('viewer') },
        root,
      );
      const invitationId = (issued.body as { invitationId: string }).invitationId;

      const resent = await post(code, `invitations/${invitationId}/resend`, {}, root);
      expect(resent.status).toBe(200);
      expect(resent.body).toEqual({ code: 'invitation.reissued', invitationId });
      const revoked = await post(code, `invitations/${invitationId}/revoke`, {}, root);
      expect(revoked.status).toBe(200);
      expect(revoked.body).toEqual({ code: 'invitation.revoked', invitationId });

      const missing = await post(code, `invitations/${MISSING}/revoke`, {}, root);
      const malformed = await post(code, 'invitations/not-an-id/revoke', {}, root);
      for (const answer of [missing, malformed]) {
        expect(answer.status).toBe(404);
        expect(answer.body).toEqual({ statusCode: 404, code: 'invitation.unknown' });
      }
      const account = await post(code, `accounts/${MISSING}/disable`, {}, root);
      expect(account.body).toEqual({ statusCode: 404, code: 'account.unknown' });
    });

    it('answers 429 with Retry-After once the invitation and its re-sends used up the address mail counter', async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);
      const issued = await post(
        code,
        'invitations',
        { email: INVITEE, roleId: roleOf('viewer') },
        root,
      );
      const invitationId = (issued.body as { invitationId: string }).invitationId;
      const limit = app.get(MarketRegistry).get(marketOf(code).marketId).identity.mailThrottles
        .account.limit;
      // The invitation itself counted the first mail; the re-sends count the rest.
      for (let n = 1; n < limit; n += 1) {
        const resent = await post(code, `invitations/${invitationId}/resend`, {}, root);
        expect(resent.status).toBe(200);
      }

      const refused = await post(code, `invitations/${invitationId}/resend`, {}, root);

      expect(refused.status).toBe(429);
      expect(refused.body).toEqual({
        statusCode: 429,
        code: 'request.throttled',
        details: { retryAfterSeconds: expect.any(Number) as number },
      });
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      // Revoking and inviting the same address again shares the counter (Hassan, low 1).
      await post(code, `invitations/${invitationId}/revoke`, {}, root);
      const again = await post(
        code,
        'invitations',
        { email: INVITEE, roleId: roleOf('viewer') },
        root,
      );
      expect([again.status, (again.body as { code: string }).code]).toEqual([
        429,
        'request.throttled',
      ]);
    });

    it('refuses without the CSRF token, without a session, and without the permission', async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);
      const viewer = sessionOf(code, VIEWER, 3);

      const noCsrf = await post(code, `accounts/${VIEWER}/disable`, {}, { cookie: root.cookie });
      expect(noCsrf.status).toBe(403);
      expect(noCsrf.body).toEqual({ statusCode: 403, code: 'request.csrf' });
      const anonymous = await post(code, `accounts/${VIEWER}/disable`, {}, {});
      expect(anonymous.status).toBe(401);
      const denied = await post(code, `accounts/${ROOT2}/disable`, {}, viewer);
      expect(denied.status).toBe(403);
      expect(denied.body).toEqual({ statusCode: 403, code: 'access.denied' });
      const extra = await post(code, `accounts/${VIEWER}/disable`, { reason: 'x' }, root);
      expect(extra.status).toBe(400);
      expect(fakes.accounts.get(VIEWER)!.status).toBe('active');
      expect(fakes.accounts.get(ROOT2)!.status).toBe('active');
    });

    /** Each route with a body and a path its refusals are checked on (Sajad 2). */
    const ROUTES: readonly [string, () => string, () => object][] = [
      ['assign role', () => `accounts/${VIEWER}/role`, () => ({ roleId: roleOf('viewer') })],
      ['invite', () => 'invitations', () => ({ email: INVITEE, roleId: roleOf('viewer') })],
      ['resend', () => `invitations/${MISSING}/resend`, () => ({})],
      ['revoke', () => `invitations/${MISSING}/revoke`, () => ({})],
      ['disable admin', () => `accounts/${ROOT2}/disable`, () => ({})],
      ['enable admin', () => `accounts/${ROOT2}/enable`, () => ({})],
      ['disable customer', () => `customers/${CUSTOMER}/disable`, () => ({})],
      ['enable customer', () => `customers/${CUSTOMER}/enable`, () => ({})],
      ['reset factor', () => `accounts/${ROOT2}/second-factor/reset`, () => ({})],
    ];

    it.each(ROUTES)(
      '%s: 403 request.csrf without the token, 401 without a session, 403 without the permission',
      async (_, path, body) => {
        await boot();
        await seeded(code);
        const root = sessionOf(code, ROOT, 1);
        // VIEWER holds only view keys: none of these routes' permissions.
        const viewer = sessionOf(code, VIEWER, 3);

        const noCsrf = await post(code, path(), body(), { cookie: root.cookie });
        expect([noCsrf.status, noCsrf.body]).toEqual([
          403,
          { statusCode: 403, code: 'request.csrf' },
        ]);
        const anonymous = await post(code, path(), body(), {});
        expect(anonymous.status).toBe(401);
        const denied = await post(code, path(), body(), viewer);
        expect([denied.status, denied.body]).toEqual([
          403,
          { statusCode: 403, code: 'access.denied' },
        ]);
        expect(fakes.events).toEqual([]);
        expect(fakes.audits.filter((a) => a.actor === 'authenticated')).toEqual([]);
      },
    );

    it('enables a customer over HTTP; enabling an active one is 409', async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);

      const active = await post(code, `customers/${CUSTOMER}/enable`, {}, root);
      expect([active.status, active.body]).toEqual([
        409,
        { statusCode: 409, code: 'account.already-active' },
      ]);
      await post(code, `customers/${CUSTOMER}/disable`, {}, root);
      const enabled = await post(code, `customers/${CUSTOMER}/enable`, {}, root);
      expect([enabled.status, enabled.body]).toEqual([
        200,
        { code: 'account.enabled', accountId: CUSTOMER },
      ]);
      expect(fakes.accounts.get(CUSTOMER)!.status).toBe('active');
    });

    it('answers role.unchanged 200 and the 404 and 409 refusals over HTTP', async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);

      const unchanged = await post(
        code,
        `accounts/${VIEWER}/role`,
        { roleId: roleOf('viewer') },
        root,
      );
      expect([unchanged.status, unchanged.body]).toEqual([
        200,
        { code: 'role.unchanged', accountId: VIEWER, roleId: roleOf('viewer'), request: null },
      ]);
      const unknownRole = await post(code, `accounts/${VIEWER}/role`, { roleId: MISSING }, root);
      expect([unknownRole.status, unknownRole.body]).toEqual([
        404,
        { statusCode: 404, code: 'role.unknown' },
      ]);
      const exists = await post(
        code,
        'invitations',
        { email: 'A3@example.com', roleId: roleOf('viewer') },
        root,
      );
      expect([exists.status, exists.body]).toEqual([
        409,
        { statusCode: 409, code: 'account.exists' },
      ]);
      await post(code, 'invitations', { email: INVITEE, roleId: roleOf('viewer') }, root);
      const pending = await post(
        code,
        'invitations',
        { email: INVITEE, roleId: roleOf('viewer') },
        root,
      );
      expect([pending.status, pending.body]).toEqual([
        409,
        { statusCode: 409, code: 'invitation.already-pending' },
      ]);
      const revoked = [...fakes.invitations.values()].at(-1)!.id;
      await post(code, `invitations/${revoked}/revoke`, {}, root);
      const decided = await post(code, `invitations/${revoked}/revoke`, {}, root);
      expect([decided.status, decided.body]).toEqual([
        409,
        { statusCode: 409, code: 'invitation.rejected' },
      ]);
    });

    it('refuses a malformed invite body with 400 and the field, never echoing the address', async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);

      const badEmail = await post(
        code,
        'invitations',
        { email: 'not-an-address', roleId: roleOf('viewer') },
        root,
      );
      expect([badEmail.status, badEmail.body]).toEqual([
        400,
        {
          statusCode: 400,
          code: 'validation.failed',
          details: { fields: [{ path: 'email', code: 'format' }] },
        },
      ]);
      const badRole = await post(code, 'invitations', { email: INVITEE, roleId: 'x' }, root);
      expect([badRole.status, badRole.body]).toEqual([
        400,
        {
          statusCode: 400,
          code: 'validation.failed',
          details: { fields: [{ path: 'roleId', code: 'format' }] },
        },
      ]);
      expect(JSON.stringify([badEmail.body, badRole.body])).not.toContain('not-an-address');
      expect(fakes.invitations.size).toBe(0);
    });

    it('answers 503 access.unavailable to invite in a Market without an admin invitation lifetime', async () => {
      await boot({ withoutInvitationLifetime: true });
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);

      const answer = await post(
        code,
        'invitations',
        { email: INVITEE, roleId: roleOf('viewer') },
        root,
      );
      expect([answer.status, answer.body]).toEqual([
        503,
        { statusCode: 503, code: 'access.unavailable' },
      ]);
      expect(fakes.invitations.size).toBe(0);
    });

    it("refuses the acceptance when the inviter is demoted, or the role became a seller's (14.2, I-6)", async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);
      const root2 = sessionOf(code, ROOT2, 2);

      await post(code, 'invitations', { email: INVITEE, roleId: roleOf('viewer') }, root2);
      const demotedToken = await mailed(code);
      await post(code, `accounts/${ROOT2}/role`, { roleId: roleOf('viewer') }, root);
      await expect(accept(code, demotedToken)).resolves.toEqual({
        ok: false,
        error: { code: 'invitation.rejected' },
      });

      await post(
        code,
        'invitations',
        { email: 'other@example.com', roleId: roleOf('viewer') },
        root,
      );
      const sellerToken = await mailed(code);
      const invitation = [...fakes.invitations.values()].find(
        (i) => i.state === 'pending' && i.invitedByAccountId === ROOT,
      )!;
      const sellerRole = [...fakes.roles.values()].find(
        (r) => r.marketId === code && r.scope === 'seller' && r.seedCode === 'store-manager',
      )!;
      fakes.invitations.set(invitation.id, { ...invitation, roleId: sellerRole.id });
      await expect(accept(code, sellerToken)).resolves.toEqual({
        ok: false,
        error: { code: 'invitation.rejected' },
      });
      expect([...fakes.accounts.values()].filter((a) => a.population === 'admin')).toHaveLength(3);
    });

    it('records the acceptance with an inviter as granted by it, never as founding', async () => {
      await boot();
      await seeded(code);
      const root = sessionOf(code, ROOT, 1);

      await post(code, 'invitations', { email: INVITEE, roleId: roleOf('viewer') }, root);
      const token = await mailed(code);
      await expect(accept(code, token)).resolves.toMatchObject({ ok: true });

      expect(fakes.audits.find((a) => a.action === 'identity.account-role.assigned')).toMatchObject(
        {
          actor: 'anonymous',
          after: expect.objectContaining({
            founding: false,
            roleId: roleOf('viewer'),
            scope: 'platform',
          }) as object,
        },
      );
    });

    it('answers 404 for an account, a role or an invitation of the other Market (Hassan L2)', async () => {
      await boot();
      await seeded(code);
      const other = code === 'AU' ? 'ZZ' : 'AU';
      await app.get(SeedRoles).execute(systemOf(other), {});
      const root = sessionOf(code, ROOT, 1);
      const elsewhere = accountId(50);
      fakes.seedAccount({
        ...fakes.accounts.get(VIEWER)!,
        id: elsewhere,
        marketId: other as AccountState['marketId'],
        email: { typed: 'elsewhere@example.com', normalized: 'elsewhere@example.com' },
      });
      const otherRole = [...fakes.roles.values()].find(
        (r) =>
          r.marketId === other && r.scope === 'platform' && r.seedCode === 'operations-support',
      )!.id;
      const otherInvitation = id<'Invitation'>('01990000-0000-7000-8000-00000000f4ee');
      fakes.invitations.set(otherInvitation, {
        id: otherInvitation,
        marketId: other as AccountState['marketId'],
        kind: 'admin',
        email: { typed: 'x@example.com', normalized: 'x@example.com' },
        displayName: null,
        roleId: otherRole,
        sellerId: null,
        invitedByAccountId: ROOT,
        tokenHash: null,
        expiresAt: null,
        heldForApproval: false,
        state: 'pending',
        decidedAt: null,
        acceptedAccountId: null,
        createdAt: START,
        version: 1,
      });

      const account = await post(code, `accounts/${elsewhere}/disable`, {}, root);
      expect([account.status, account.body]).toEqual([
        404,
        { statusCode: 404, code: 'account.unknown' },
      ]);
      const role = await post(code, `accounts/${VIEWER}/role`, { roleId: otherRole }, root);
      expect([role.status, role.body]).toEqual([404, { statusCode: 404, code: 'role.unknown' }]);
      const invitation = await post(code, `invitations/${otherInvitation}/revoke`, {}, root);
      expect([invitation.status, invitation.body]).toEqual([
        404,
        { statusCode: 404, code: 'invitation.unknown' },
      ]);
      expect(fakes.accounts.get(elsewhere)!.status).toBe('active');
      expect(fakes.invitations.get(otherInvitation)!.state).toBe('pending');
    });
  });
});
