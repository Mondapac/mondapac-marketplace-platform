import type { Id } from '@mondapac/shared-kernel';
import { differenceDays, secondAdminIssue, secondAdminRequired, valueInForce } from './tax-control';

const account = (n: number) => `01990000-0000-7000-8000-00000000000${n}` as Id<'Account'>;
const [SARA, TOM, NEW] = [account(1), account(2), account(3)];

describe('a second admin (ADR-0073 decision 10.2)', () => {
  it('lets one admin decide while it is off', () => {
    expect(secondAdminIssue({ required: false, admins: [] }, SARA, SARA)).toBeNull();
    expect(secondAdminIssue({ required: false, admins: [] }, SARA, null)).toBeNull();
  });

  it('asks for two different admins who both count while it is on', () => {
    const on = { required: true, admins: [SARA, TOM] };
    expect(secondAdminIssue(on, SARA, TOM)).toBeNull();
    expect(secondAdminIssue(on, SARA, SARA)).toBe('tax.second-admin-required');
    expect(secondAdminIssue(on, SARA, null)).toBe('tax.second-admin-no-step');
    // An admin made a moment ago passes in neither place.
    expect(secondAdminIssue(on, NEW, SARA)).toBe('tax.second-admin-waiting');
    expect(secondAdminIssue(on, SARA, NEW)).toBe('tax.second-admin-waiting');
    expect(secondAdminIssue({ required: true, admins: [] }, SARA, TOM)).toBe(
      'tax.second-admin-waiting',
    );
  });

  it('is off without a row, and on for any stored value but "off"', () => {
    expect(secondAdminRequired(null)).toBe(false);
    expect(secondAdminRequired('off')).toBe(false);
    for (const odd of ['on', '', 'OFF', 'no']) expect(secondAdminRequired(odd)).toBe(true);
  });
});

describe('the days to settle a difference (decision 6.2)', () => {
  it('are 14 without a row, and 0 for a value that is not allowed', () => {
    expect(differenceDays(null)).toBe(14);
    expect(differenceDays('30')).toBe(30);
    for (const odd of ['31', '-1', '14.5', 'soon', '']) expect(differenceDays(odd)).toBe(0);
    expect(valueInForce('tax-difference-days', '400')).toBe('0');
  });
});
