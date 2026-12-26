import {
  FixedClock,
  SequenceIdGenerator,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { Temporal } from '@mondapac/shared-kernel';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { WaitingEmail } from '../domain/area-waiting';
import { HmacAreaWaitingSecrets } from './area-waiting-adapters';

const [au, zz] = ['AU', 'ZZ'].map((code) => testMarketContext(code!, PLATFORM_TENANT_ID)) as [
  ReturnType<typeof testMarketContext>,
  ReturnType<typeof testMarketContext>,
];
const ids = new SequenceIdGenerator(new FixedClock(Temporal.Instant.from('2026-12-26T01:00:00Z')));
const secrets = new HmacAreaWaitingSecrets(new Uint8Array(32).fill(1));
const others = new HmacAreaWaitingSecrets(new Uint8Array(32).fill(2));
const EMAIL = 'amina@example.com' as WaitingEmail;

describe('the secrets of the waiting list', () => {
  it('makes a token that opens its own entry only, in its own Market, under its own secret', () => {
    const [one, two] = [ids.next<'AreaWaitingEntry'>(), ids.next<'AreaWaitingEntry'>()];
    const token = secrets.tokenOf(au, one);
    expect(secrets.entryOf(au, token)).toBe(one);
    expect(secrets.tokenOf(au, one)).toBe(token);
    expect(secrets.entryOf(zz, token)).toBeNull();
    expect(others.entryOf(au, token)).toBeNull();
    expect(secrets.entryOf(au, token.replace(one, two))).toBeNull();
  });

  it.each([
    undefined,
    null,
    7,
    '',
    ['w1.x.y'],
    'w1..',
    `w1.${'-'.repeat(36)}.${'A'.repeat(43)}`,
    `w1.${ids.next()}.${'A'.repeat(43)}`,
    `w1.${ids.next()}.${'A'.repeat(10_000)}`,
  ])('opens nothing for %j', (token) => {
    expect(secrets.entryOf(au, token)).toBeNull();
  });

  it('finds an address by a hash that differs by Market and by secret', () => {
    const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
    const index = hex(secrets.emailIndexOf(au, EMAIL));
    expect(index).toHaveLength(64);
    expect(hex(secrets.emailIndexOf(au, EMAIL))).toBe(index);
    expect(hex(secrets.emailIndexOf(zz, EMAIL))).not.toBe(index);
    expect(hex(others.emailIndexOf(au, EMAIL))).not.toBe(index);
  });

  it('takes a secret of 32 bytes only', () => {
    expect(() => new HmacAreaWaitingSecrets(new Uint8Array(16))).toThrow(TypeError);
  });
});
