import { describe, expect, it } from 'vitest';
import {
  addProblemOf,
  draftOf,
  mappingOf,
  missingOf,
  totalMinorOf,
  withGst,
  GST_CHOICES,
  gstNotStated,
  withRole,
} from './add-model.ts';
import { DETAIL, FILE, KINDS, invoice, line } from './invoice.fixture.ts';
import {
  actionsOf,
  canResetKind,
  canSetKind,
  daysOf,
  estimateMissing,
  lineDifference,
  gstFits,
  problemOf,
  rowsOf,
  statusOf,
} from './invoice-types.ts';

describe('the state of an invoice and its lines', () => {
  it.each([
    [{}, 'to-decide', 'attention'],
    [{ undecidedCount: 0 }, 'ready', 'info'],
    // The total comes first: such an invoice can never be confirmed.
    [{ fileTotalMinor: '1' }, 'mismatch', 'critical'],
    [{ status: 'confirmed' as const }, 'confirmed', 'success'],
    [{ status: 'voided' as const, fileTotalMinor: '1' }, 'voided', 'neutral'],
  ])('%j is %s', (over, key, tone) => {
    expect(statusOf(invoice(1, over))).toEqual({ key, tone });
  });

  it('offers what the API takes for a line', () => {
    const price = line(1, 'price-different');
    expect(actionsOf(price, 'open')).toEqual(['accept', 'dispute']);
    expect(actionsOf(line(1, 'not-found'), 'open')).toEqual(['dispute']);
    expect(actionsOf(line(1, 'already-billed'), 'open')).toEqual(['dispute']);
    expect(actionsOf(line(1, 'matched'), 'open')).toEqual([]);
    expect(actionsOf({ ...price, decision: 'accepted' }, 'open')).toEqual(['undo']);
    // After Confirm only a dispute is still open.
    expect(actionsOf({ ...price, decision: 'accepted' }, 'confirmed')).toEqual([]);
    expect(actionsOf({ ...price, decision: 'disputed' }, 'confirmed')).toEqual(['accept', 'close']);
    expect(actionsOf(line(1, 'not-found', { decision: 'disputed' }), 'confirmed')).toEqual([
      'close',
    ]);
    expect(actionsOf(price, 'voided')).toEqual([]);

    expect(canSetKind(line(1, 'already-billed'), 'open')).toBe(true);
    expect(canSetKind(line(1, 'already-billed', { decision: 'disputed' }), 'open')).toBe(false);
    expect(canSetKind(price, 'open')).toBe(false);
    const named = line(1, 'extra-charge', { kind: 'waiting', fileKind: 'delivery' });
    expect(canResetKind(named, 'open')).toBe(true);
    expect(canResetKind(named, 'confirmed')).toBe(false);
  });

  it('never counts an unknown estimate as zero', () => {
    expect(lineDifference(line(1, 'price-different'))).toBe('270');
    const extra = line(1, 'extra-charge', { billedMinor: '580', estimateMinor: null });
    expect(estimateMissing(extra)).toBe(false);
    expect(lineDifference(extra)).toBe('580');
    const unknown = line(1, 'price-different', { estimateMinor: null });
    expect(estimateMissing(unknown)).toBe(true);
    expect(lineDifference(unknown)).toBeNull();
    const credit = line(1, 'extra-charge', { billedMinor: '-500', estimateMinor: null });
    expect(lineDifference(credit)).toBe('-500');
  });

  it('reads a date preset as whole days of the zone', () => {
    // Midnight to midnight in Brisbane (UTC+10): 1 to 31 December.
    const december = { from: '2026-11-30T14:00:00Z', to: '2026-12-31T14:00:00Z' };
    expect(daysOf(december, 'Australia/Brisbane')).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(daysOf(null, 'Australia/Brisbane')).toBeNull();
  });

  it('takes a GST of the lines that state it, or that and less than the others bill', () => {
    const gst = { ...DETAIL.gst, knownMinor: '50', fromMinor: '50', toMinor: '1150' };
    expect(['50', '51', '1149', '49', '0', '1150'].map((minor) => gstFits(minor, gst))).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it('names why a change was refused, and the rows of it', () => {
    const failure = (code: string, status = 409) => ({ status, code });
    expect(problemOf(failure('shipping.courier-invoice-conflict'))).toBe('changed');
    expect(problemOf(failure('shipping.courier-invoice-undecided'))).toBe('changed');
    expect(problemOf(failure('shipping.courier-invoice-total-mismatch'))).toBe('total-mismatch');
    expect(problemOf(failure('access.denied', 403))).toBe('denied');
    expect(problemOf(failure('validation.failed', 400))).toBe('reason');
    expect(problemOf(failure('network', 0))).toBe('unavailable');
    const rows = [{ rowNumber: 12, code: 'amount-invalid' }, { rowNumber: 'x' }, null];
    expect(rowsOf({ status: 422, code: 'x', details: { rows } as never })).toEqual([
      { rowNumber: 12, code: 'amount-invalid' },
    ]);
    expect(rowsOf(failure('x'))).toEqual([]);
  });
});

describe('the mapping of a file', () => {
  const chosen = withRole(withRole(draftOf(FILE), 0, 'courierReference'), 2, 'amount');

  it('starts empty for a new file and says what is missing', () => {
    expect(missingOf(draftOf(FILE), FILE)).toEqual(['amount', 'reference']);
    expect(missingOf(chosen, FILE)).toEqual([]);
    expect(mappingOf(chosen, FILE)).toEqual({
      columns: {
        courierReference: 0,
        orderReference: null,
        kind: null,
        amount: 2,
        date: null,
        gst: null,
      },
      dateFormat: null,
      amountsIncludeGst: true,
      noGst: false,
      kindWords: [],
    });
  });

  it('gives a role to one column only', () => {
    const moved = withRole(chosen, 3, 'amount');
    expect(moved.roles).toEqual({ 0: 'courierReference', 3: 'amount' });
    expect(withRole(moved, 3, null).roles).toEqual({ 0: 'courierReference' });
  });

  it('needs the date order, the GST column and a type for every word', () => {
    const answer = { ...FILE, kinds: KINDS };
    const asked = withGst(withRole(withRole(chosen, 4, 'date'), 1, 'kind'), 'added');
    expect(missingOf(asked, answer)).toEqual(['gst', 'date-format', 'kinds']);
    const full = {
      ...withRole(asked, 5, 'gst'),
      dateFormat: 'dmy',
      kinds: { 'delivery fee': 'delivery', 'return trip': 'return' },
    } as const;
    expect(missingOf(full, answer)).toEqual([]);
    expect(mappingOf(full, answer)).toMatchObject({
      columns: { kind: 1, date: 4, gst: 5 },
      dateFormat: 'dmy',
      amountsIncludeGst: false,
      kindWords: [
        { word: 'delivery fee', kind: 'delivery' },
        { word: 'return trip', kind: 'return' },
      ],
    });
    // The column may also state the GST inside the amounts; without GST the API refuses it.
    const inside = withGst(full, 'included');
    expect(mappingOf(inside, answer)).toMatchObject({
      columns: { gst: 5 },
      amountsIncludeGst: true,
      noGst: false,
    });
    expect(gstNotStated(inside)).toBe(false);
    expect(gstNotStated(chosen)).toBe(true);
    const none = withGst(full, 'none');
    expect(none.roles).not.toHaveProperty('5');
    expect(gstNotStated(none)).toBe(false);
    expect(mappingOf(none, answer)).toMatchObject({ amountsIncludeGst: false, noGst: true });
  });

  it('opens with what was remembered, the type column only while its words still fit', () => {
    const layout = mappingOf({ ...withRole(chosen, 1, 'kind'), kinds: {} }, FILE);
    expect(draftOf({ ...FILE, layout, kinds: KINDS })).toMatchObject({
      roles: { 0: 'courierReference', 1: 'kind', 2: 'amount' },
      kinds: { 'delivery fee': 'delivery' },
    });
    for (const gst of GST_CHOICES) {
      const kept = mappingOf(withGst(withRole(chosen, 5, 'gst'), gst), FILE);
      expect(draftOf({ ...FILE, layout: kept }).gst).toBe(gst === 'none' ? null : gst);
    }
    // "No GST" is asked again for every file.
    const again = { ...FILE, layout: mappingOf(withGst(chosen, 'none'), FILE) };
    expect(missingOf(draftOf(again), again)).toEqual(['gst-choice']);
    expect(draftOf({ ...FILE, layout }).roles).toEqual({ 0: 'courierReference', 2: 'amount' });
  });
});

describe('the typed total and the refusals', () => {
  it.each([
    ['1,926.20', 'AUD', '192620'],
    [' -18.5 ', 'AUD', '-1850'],
    ['-0', 'AUD', '0'],
    ['1500', 'JPY', '1500'],
    ['15.5', 'JPY', null],
    ['1.234', 'AUD', null],
    ['$12', 'AUD', null],
    ['', 'AUD', null],
  ])('%s in %s is %s', (text, currency, minor) => {
    expect(totalMinorOf(text, currency)).toBe(minor);
  });

  it('puts a refusal on its field, or names the rows', () => {
    const of = (code: string, details?: object, status = 422) =>
      addProblemOf({ status, code, ...(details === undefined ? {} : { details }) }, [
        { rowNumber: 4, code: 'date-invalid' },
      ]);
    expect(of('shipping.courier-invoice-number-taken')).toEqual({
      kind: 'fields',
      fields: { number: 'taken' },
    });
    expect(of('validation.failed', { fields: [{ path: 'issuedOn', code: 'future' }] })).toEqual({
      kind: 'fields',
      fields: { issuedOn: 'future' },
    });
    expect(
      of('validation.failed', { fields: [{ path: 'mapping.columns.gst', code: 'required' }] }),
    ).toEqual({ kind: 'mapping' });
    expect(of('shipping.courier-invoice-rows-invalid', { rowCount: 31 })).toEqual({
      kind: 'rows',
      rows: [{ rowNumber: 4, code: 'date-invalid' }],
      count: 31,
    });
    expect(of('file.formula-cell')).toEqual({ kind: 'file', code: 'formula-cell' });
    expect(of('file.new-code')).toEqual({ kind: 'file', code: 'unreadable' });
    expect(of('file.busy', undefined, 503)).toEqual({ kind: 'busy' });
    expect(of('access.denied', undefined, 403)).toEqual({ kind: 'denied' });
    expect(of('shipping.unavailable', undefined, 503)).toEqual({ kind: 'unavailable' });
  });
});
