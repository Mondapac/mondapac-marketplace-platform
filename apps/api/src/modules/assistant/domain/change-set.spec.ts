import { money, Temporal } from '@mondapac/shared-kernel';
import {
  applyPriceTransform,
  applyStockTransform,
  buildChangeSet,
  changeSetIdOf,
  changeSetState,
  MAX_CHANGE_SET_ROWS,
  parseChangeInstruction,
  parseChangeSetId,
  sourceOfSaved,
  targetKey,
  type BuildChangeSetInput,
  type ChangeSetRight,
  type ProposedRow,
} from './change-set';

// The ChangeSet engine (seller assistant phase 1, PR 4) as pure code: the closed instruction
// refuses any market operand, the transforms are whole-number arithmetic, the engine never invents
// a value, leaves out what the user may not change, and a saved value's source is derived.

const T0 = Temporal.Instant.from('2026-12-08T09:00:00Z');
const OFFER = '01990000-0000-7000-8000-00000000000a';
const VARIANT = '01990000-0000-7000-8000-00000000000b';
const SOURCE = '01990000-0000-7000-8000-00000000000c';
const PRODUCT = '01990000-0000-7000-8000-00000000000d';
const ALL: ReadonlySet<ChangeSetRight> = new Set(['price', 'stock', 'draft']);

const variant = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const priceRow = (n: number, before: bigint | null, value: bigint | null): ProposedRow => ({
  target: { kind: 'offer-price', offerId: OFFER, variantId: variant(n) },
  before: before === null ? null : money(before, 'AUD'),
  value: value === null ? null : money(value, 'AUD'),
  baseVersion: before === null ? null : 3,
  sourceLine: null,
});

const input = (overrides: Partial<BuildChangeSetInput> = {}): BuildChangeSetInput => ({
  id: changeSetIdOf(new Uint8Array(16).fill(7)),
  owner: { sellerId: 's', accountId: 'a', conversationId: 'c' },
  kind: 'bulk-edit',
  now: T0,
  promptVersion: 'seller-assistant-2',
  currency: 'AUD',
  maxRows: 2000,
  instruction: null,
  rows: [],
  rights: ALL,
  ...overrides,
});

describe('change set ids', () => {
  it('writes 16 random bytes as a UUID and reads any case back, nothing else', () => {
    const id = changeSetIdOf(Uint8Array.from({ length: 16 }, (_, i) => i * 17));
    expect(id).toBe('00112233-4455-6677-8899-aabbccddeeff');
    expect(parseChangeSetId(id.toUpperCase())).toBe(id);
    expect(parseChangeSetId('not-an-id')).toBeNull();
    expect(parseChangeSetId(42)).toBeNull();
    expect(() => changeSetIdOf(new Uint8Array(15))).toThrow();
  });
});

describe('the instruction', () => {
  const price = (transform: object) => parseChangeInstruction({ field: 'price', transform });

  it('reads a percentage as ten-thousandths with an optional rounding', () => {
    expect(
      price({ op: 'multiply', factor: '1.05', amount: null, round: { step: 5, mode: 'nearest' } }),
    ).toEqual({
      ok: true,
      value: {
        field: 'price',
        transform: { op: 'multiply', factor: 10_500n, round: { step: 5, mode: 'nearest' } },
      },
    });
    expect(parseChangeInstruction({ field: 'stock', transform: { op: 'add', count: -3 } })).toEqual(
      { ok: true, value: { field: 'stock', transform: { op: 'add', count: -3 } } },
    );
  });

  it.each([
    [
      'a market operand',
      { op: 'multiply', factor: '0.95', amount: null, round: null, reference: 'market-median' },
      'transform.reference',
    ],
    [
      'a float factor',
      { op: 'multiply', factor: 1.05, amount: null, round: null },
      'transform.factor',
    ],
    [
      'a factor out of bounds',
      { op: 'multiply', factor: '2.5', amount: null, round: null },
      'transform.factor',
    ],
    [
      'too many decimals',
      { op: 'multiply', factor: '1.00001', amount: null, round: null },
      'transform.factor',
    ],
    [
      'an unknown step',
      { op: 'multiply', factor: '1.1', amount: null, round: { step: 3, mode: 'up' } },
      'transform.round.step',
    ],
    ['a set to zero', { op: 'set', factor: null, amount: 0, round: null }, 'transform.amount'],
    ['a missing key', { op: 'set', amount: 100, round: null }, 'transform.factor'],
    [
      'an unknown op',
      { op: 'match-competitor', factor: null, amount: null, round: null },
      'transform.op',
    ],
  ])('refuses %s', (_name, transform, field) => {
    expect(price(transform)).toEqual({
      ok: false,
      error: { code: 'assistant.instruction-invalid', field },
    });
  });

  it('refuses an unknown field and a negative stock level', () => {
    expect(parseChangeInstruction({ field: 'cost', transform: {} })).toMatchObject({ ok: false });
    expect(
      parseChangeInstruction({ field: 'stock', transform: { op: 'set', count: -1 } }),
    ).toMatchObject({ ok: false });
    expect(parseChangeInstruction('raise all by 5%')).toMatchObject({ ok: false });
  });
});

describe('the transforms', () => {
  it('multiplies in whole minor units, half up, then rounds to the step', () => {
    const plus5 = { op: 'multiply', factor: 10_500n, round: null } as const;
    expect(applyPriceTransform(1850n, plus5)).toBe(1943n); // 1942.5 -> 1943
    expect(applyPriceTransform(1850n, { ...plus5, round: { step: 5, mode: 'nearest' } })).toBe(
      1945n,
    );
    expect(applyPriceTransform(1850n, { ...plus5, round: { step: 50, mode: 'down' } })).toBe(1900n);
    expect(applyPriceTransform(1850n, { ...plus5, round: { step: 100, mode: 'up' } })).toBe(2000n);
  });

  it('rounds the exact product once, so up and down never round twice', () => {
    const tiny = { op: 'multiply', factor: 10_004n } as const;
    expect(applyPriceTransform(1000n, { ...tiny, round: { step: 5, mode: 'up' } })).toBe(1005n);
    // 1000 x 1.0046 = 1004.6: down to 5 is 1000, not 1005.
    expect(
      applyPriceTransform(1000n, {
        op: 'multiply',
        factor: 10_046n,
        round: { step: 5, mode: 'down' },
      }),
    ).toBe(1000n);
    expect(
      applyPriceTransform(1000n, {
        op: 'multiply',
        factor: 10_046n,
        round: { step: 5, mode: 'nearest' },
      }),
    ).toBe(1005n);
  });

  it('refuses a negative value now', () => {
    expect(
      buildChangeSet(input({ rows: [{ ...priceRow(1, null, 100n), before: money(-5n, 'AUD') }] })),
    ).toMatchObject({ ok: false, error: { reason: 'price' } });
  });

  it('drops a price that leaves the allowed range instead of clamping it', () => {
    expect(applyPriceTransform(100n, { op: 'add', amount: -100n, round: null })).toBeNull();
    expect(applyPriceTransform(1n, { op: 'set', amount: 2_000_000_000n, round: null })).toBeNull();
  });

  it('stops stock at zero and refuses more than the bound', () => {
    expect(applyStockTransform(4, { op: 'add', count: -10 })).toBe(0);
    expect(applyStockTransform(4, { op: 'set', count: 12 })).toBe(12);
    expect(applyStockTransform(999_999, { op: 'add', count: 5 })).toBeNull();
  });
});

describe('building a change set', () => {
  it("applies the instruction to each row's own value and counts what it left out", () => {
    const built = buildChangeSet(
      input({
        instruction: {
          field: 'price',
          transform: { op: 'multiply', factor: 10_500n, round: { step: 5, mode: 'nearest' } },
        },
        rows: [priceRow(1, 1850n, null), priceRow(2, 1n, null), priceRow(3, 2000n, null)],
      }),
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const { changeSet } = built.value;
    expect(changeSet.expiresAt).toEqual(T0.add({ minutes: 30 }));
    expect(
      changeSet.rows.map((row) => [row.rowNo, row.before, row.after, row.baseVersion]),
    ).toEqual([
      [1, 1850n, 1945n, 3],
      [2, 2000n, 2100n, 3],
    ]);
    // 1 x 1.05 = 1 (half up) then rounds to 0: out of range, not clamped.
    expect(built.value).toMatchObject({ unchanged: 0, outOfRange: 1, withheld: 0 });
  });

  it("takes a price list's values as given, with drafts and their source lines", () => {
    const built = buildChangeSet(
      input({
        kind: 'price-list',
        rows: [
          { ...priceRow(1, 1850n, 1850n), sourceLine: 2 },
          {
            target: { kind: 'draft-price', productId: PRODUCT, variantId: VARIANT },
            before: null,
            value: money(999n, 'AUD'),
            baseVersion: null,
            sourceLine: 3,
          },
          {
            target: { kind: 'offer-stock', offerId: OFFER, variantId: VARIANT, sourceId: SOURCE },
            before: 4,
            value: 40,
            baseVersion: 9,
            sourceLine: 4,
          },
        ],
      }),
    );
    expect(
      built.ok &&
        built.value.changeSet.rows.map((row) => [
          row.target.kind,
          row.after,
          row.currency,
          row.sourceLine,
        ]),
    ).toEqual([
      ['draft-price', 999n, 'AUD', 3],
      ['offer-stock', 40n, null, 4],
    ]);
    expect(built.ok && built.value.unchanged).toBe(1);
  });

  it('leaves out the rows the user may not change (no price key: no price suggestion)', () => {
    const built = buildChangeSet(
      input({
        kind: 'price-list',
        rights: new Set(['stock']),
        rows: [
          { ...priceRow(1, 100n, 200n), sourceLine: 1 },
          {
            target: { kind: 'draft-stock', productId: PRODUCT, variantId: VARIANT },
            before: null,
            value: 5,
            baseVersion: null,
            sourceLine: 2,
          },
          {
            target: { kind: 'offer-stock', offerId: OFFER, variantId: VARIANT, sourceId: SOURCE },
            before: 1,
            value: 2,
            baseVersion: 1,
            sourceLine: 3,
          },
        ],
      }),
    );
    // The draft needs the draft right too.
    expect(built.ok && built.value.changeSet.rows.map((row) => row.target.kind)).toEqual([
      'offer-stock',
    ]);
    expect(built.ok && built.value.withheld).toBe(2);
  });

  it.each([
    ['another currency', { ...priceRow(1, null, null), value: money(100n, 'NZD') }, 'price'],
    [
      'a draft in a bulk edit',
      {
        target: { kind: 'draft-stock', productId: PRODUCT, variantId: VARIANT },
        before: null,
        value: 1,
        baseVersion: null,
        sourceLine: null,
      },
      'draft-in-bulk-edit',
    ],
    [
      'a fractional stock',
      {
        target: { kind: 'offer-stock', offerId: OFFER, variantId: VARIANT, sourceId: SOURCE },
        before: 1,
        value: 1.5,
        baseVersion: 1,
        sourceLine: null,
      },
      'stock',
    ],
    ['a source line in a bulk edit', { ...priceRow(1, 100n, 200n), sourceLine: 4 }, 'source-line'],
  ])('refuses the whole set for %s', (_name, row, reason) => {
    expect(buildChangeSet(input({ rows: [row as ProposedRow] }))).toEqual({
      ok: false,
      error: { code: 'assistant.change-set-invalid', rowNo: 1, reason },
    });
  });

  it('refuses a value the instruction would set itself, and two rows for one value', () => {
    const instruction = {
      field: 'price',
      transform: { op: 'set', amount: 500n, round: null },
    } as const;
    expect(buildChangeSet(input({ instruction, rows: [priceRow(1, 100n, 200n)] }))).toMatchObject({
      ok: false,
      error: { reason: 'value' },
    });
    expect(
      buildChangeSet(input({ rows: [priceRow(1, 100n, 200n), priceRow(1, 100n, 300n)] })),
    ).toMatchObject({ ok: false, error: { rowNo: 2, reason: 'duplicate' } });
  });

  it('refuses an empty set and more rows than the seller may have', () => {
    expect(buildChangeSet(input())).toEqual({
      ok: false,
      error: { code: 'assistant.change-set-empty' },
    });
    expect(buildChangeSet(input({ rows: [priceRow(1, 100n, 100n)] }))).toEqual({
      ok: false,
      error: { code: 'assistant.change-set-empty' },
    });
    const rows = [1, 2, 3].map((n) => priceRow(n, 100n, 200n));
    expect(buildChangeSet(input({ maxRows: 2, rows }))).toEqual({
      ok: false,
      error: { code: 'assistant.change-set-too-large', maxRows: 2 },
    });
    expect(buildChangeSet(input({ maxRows: 1_000_000, rows }))).toMatchObject({ ok: true });
    expect(MAX_CHANGE_SET_ROWS).toBe(2000);
  });
});

describe('state and source', () => {
  const built = buildChangeSet(input({ rows: [priceRow(1, 100n, 200n)] }));
  if (!built.ok) throw new Error('unreachable');
  const stored = { ...built.value.changeSet, discarded: false, usedRows: [] as number[] };
  const row = stored.rows[0]!;

  it('is live for 30 minutes, then expired; discarded and used win', () => {
    expect(changeSetState(stored, T0.add({ minutes: 29 }))).toBe('live');
    expect(changeSetState(stored, T0.add({ minutes: 30 }))).toBe('expired');
    expect(changeSetState({ ...stored, discarded: true }, T0)).toBe('discarded');
    expect(changeSetState({ ...stored, usedRows: [1] }, T0)).toBe('used');
  });

  it('names a saved value assistant, assistant-edited or manual', () => {
    expect(sourceOfSaved(row, 200n)).toBe('assistant');
    expect(sourceOfSaved(row, 210n)).toBe('assistant-edited');
    expect(sourceOfSaved(null, 200n)).toBe('manual');
    expect(targetKey(row.target)).toBe(`offer-price:${OFFER}:${variant(1)}`);
  });
});
