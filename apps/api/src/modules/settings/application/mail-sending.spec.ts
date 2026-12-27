import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { LiveMailSendingSwitch } from '../../../platform/mail/live-mail-sending-switch';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { MAIL_SENDING_CODE } from '../domain/definitions';
import {
  changeMailSending,
  FollowedMailSendingSwitch,
  viewMailSending,
  type MailSendingDependencies,
} from './mail-sending';
import type { MarketSettingRepository } from './ports/market-setting.repository';

// The switch that sends email through Amazon SES (Connections PR 9): never on by itself, and on only
// while the server's set-up, the key and its good test are there.

const AU = testMarketContext('AU', 'default');
const ZZ = testMarketContext('ZZ', 'default');
const VALUE = '01990000-0000-7000-8000-000000000001' as Id<'ConnectionValue'>;
const admin = testCallContext(
  AU,
  testAuthenticatedActor(AU, {
    population: 'admin',
    accountId: '01990000-0000-7000-8000-0000000000ad' as Id<'Account'>,
    sessionId: '01990000-0000-7000-8000-000000000061' as Id<'Session'>,
    sellerId: null,
  }),
);
const unitOfWork = { run: (_market, work) => work() } as UnitOfWork;

describe('Settings › Email sending', () => {
  let server: boolean;
  let source: 'none' | 'panel';
  let outcome: string | null;
  let stored: string | null;
  let written: unknown[];
  beforeEach(() => {
    server = true;
    source = 'panel';
    outcome = 'working';
    stored = null;
    written = [];
  });
  const row = () =>
    stored === null
      ? null
      : {
          ...{ code: MAIL_SENDING_CODE, value: stored, version: 1 },
          updatedAt: Temporal.Instant.from('2026-12-25T00:00:00Z'),
          updatedBy: '01990000-0000-7000-8000-0000000000ad' as Id<'Account'>,
        };
  const settings = {
    find: () => Promise.resolve(row()),
    findMany: () => Promise.resolve(row() === null ? [] : [row()]),
    list: () => Promise.resolve(row() === null ? [] : [row()]),
  } as unknown as MarketSettingRepository;
  const deps = (): MailSendingDependencies => ({
    settings: {
      unitOfWork,
      settings,
      names: { namesOf: () => Promise.resolve(new Map()) },
      review: { areaPolicy: () => Promise.resolve({ enabled: false, risk: 'low' }) },
    } as never,
    store: {
      find: () => Promise.resolve({ currentValueId: VALUE }) as never,
      checks: () => Promise.resolve(outcome === null ? [] : [{ valueId: VALUE, outcome }]) as never,
    },
    live: { stateOf: () => ({ source }) as never, refresh: () => Promise.resolve() },
    isServerReady: server,
    followed: () => {
      written.push('followed');
      return Promise.resolve();
    },
  });
  const turn = (value: string) =>
    changeMailSending(deps(), admin, {
      changes: [{ code: MAIL_SENDING_CODE, value, expectedVersion: 0 }],
    });

  it.each<[string, () => void]>([
    ['server', () => (server = false)],
    ['key', () => (source = 'none')],
    ['key-not-working', () => (outcome = null)],
    ['key-not-working', () => (outcome = 'refused')],
    ['key-not-working', () => (outcome = 'no-answer')],
  ])('does not go on while %s is missing', async (missing, change) => {
    change();
    expect(await turn('on')).toEqual({
      ok: false,
      error: { code: 'settings.mail-sending-not-ready', missing },
    });
    const shown = await viewMailSending(deps(), admin);
    expect(shown).toMatchObject(ok({ missing, setting: { value: 'off' } }));
    expect(written).toEqual([]);
  });

  it('is published to the mail adapter per Market, and stays as it was when it cannot be read', async () => {
    const live = new LiveMailSendingSwitch();
    let broken = false;
    const warn = jest.fn();
    const followed = new FollowedMailSendingSwitch(
      {
        unitOfWork,
        settings: {
          find: (market: typeof AU) =>
            broken
              ? Promise.reject(new Error('postgres://secret'))
              : Promise.resolve(market.marketId === 'AU' ? row() : null),
        } as never,
      },
      live,
      { all: () => [AU, ZZ] },
      { warn },
    );
    expect(live.isOn(AU.marketId)).toBe(false);
    stored = 'on';
    await followed.follow(AU);
    await followed.follow(ZZ);
    expect([live.isOn(AU.marketId), live.isOn(ZZ.marketId)]).toEqual([true, false]);
    broken = true;
    await followed.follow(AU);
    expect(live.isOn(AU.marketId)).toBe(true);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
    broken = false;
    stored = 'off';
    await followed.follow(AU);
    expect(live.isOn(AU.marketId)).toBe(false);
  });
});
