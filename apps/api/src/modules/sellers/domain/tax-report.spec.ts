import { Temporal, err, ok } from '@mondapac/shared-kernel';
import { checkTaxReport } from './tax-report';

// 27 December in Brisbane, still the 26th in UTC.
const NOW = Temporal.Instant.from('2026-12-26T20:00:00Z');
const ZONE = 'Australia/Brisbane';
const check = (
  registered: boolean,
  from: string | null,
  current: { readonly registered: boolean; readonly settled: boolean } | null,
) =>
  checkTaxReport(
    { registered, effectiveFrom: from === null ? null : Temporal.PlainDate.from(from) },
    current,
    NOW,
    ZONE,
  );
const no = { registered: false, settled: true };
const yes = { registered: true, settled: true };

describe('what a seller may report about its registration', () => {
  it('takes a changed answer with its day, today in the seller`s zone at the latest', () => {
    expect(check(true, '2026-12-27', no)).toEqual(ok(undefined));
    expect(check(false, '2026-11-01', yes)).toEqual(ok(undefined));
    expect(check(true, null, no)).toEqual(err({ code: 'tax.effective-from-required' }));
    expect(check(true, '2026-12-28', no)).toEqual(err({ code: 'tax.effective-from-future' }));
    expect(check(true, '1969-12-31', no)).toEqual(err({ code: 'tax.effective-from-range' }));
  });

  it('takes a first answer, which has a day only when it is a yes', () => {
    expect(check(false, null, null)).toEqual(ok(undefined));
    expect(check(false, '2026-11-01', null)).toEqual(
      err({ code: 'tax.effective-from-unexpected' }),
    );
    expect(check(true, null, null)).toEqual(err({ code: 'tax.effective-from-required' }));
  });

  it('takes the answer in force only while it is not settled, and without a day', () => {
    expect(check(true, null, yes)).toEqual(err({ code: 'tax.registration-unchanged' }));
    const open = { ...yes, settled: false };
    expect(check(true, null, open)).toEqual(ok(undefined));
    expect(check(true, '2026-11-01', open)).toEqual(err({ code: 'tax.effective-from-unexpected' }));
  });
});
