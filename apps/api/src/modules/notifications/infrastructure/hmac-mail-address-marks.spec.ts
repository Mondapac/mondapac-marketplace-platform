import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { HmacMailAddressMarks } from './hmac-mail-address-marks';

const KEYS = { 1: 'a'.repeat(43), 2: 'b'.repeat(43) };
const au = testMarketContext('AU', 'default');
const zz = testMarketContext('ZZ', 'default');
const hex = (mark: { mark: Uint8Array } | null) => Buffer.from(mark!.mark).toString('hex');

it('marks an address the same however it is typed, and apart for each Market and key', () => {
  const marks = new HmacMailAddressMarks({ keys: KEYS, currentVersion: 2 });
  const one = marks.current(au, 'Some.One@Example.test');
  expect(one?.keyVersion).toBe(2);
  expect(hex(one)).toMatch(/^[0-9a-f]{64}$/);
  expect(hex(marks.current(au, ' some.one@example.TEST '))).toBe(hex(one));
  expect(hex(marks.current(zz, 'some.one@example.test'))).not.toBe(hex(one));
  expect(hex(marks.current(au, 'someone@example.test'))).not.toBe(hex(one));
  const all = marks.all(au, 'some.one@example.test');
  expect(all.map(({ keyVersion }) => keyVersion)).toEqual([1, 2]);
  expect(new Set(all.map(hex)).size).toBe(2);
});

it('has no marks without a key', () => {
  const none = new HmacMailAddressMarks(null);
  expect(none.current(au, 'a@example.test')).toBeNull();
  expect(none.all(au, 'a@example.test')).toEqual([]);
});
