import { Temporal } from '@mondapac/shared-kernel';
import type { Money } from '@mondapac/shared-kernel';

// The ChangeSet engine of the seller assistant (seller assistant design sections 3, 10 and 12; build
// phase 1, PR 4). "The assistant fills, the seller saves": a change set is a short-lived, owned list
// of suggested values for the seller's own Offers (or for new draft Offers from a price list). The
// model never writes one directly: a tool hands the engine rows it SELECTED from server data, and
// the engine only applies a simple, deterministic transform (multiply, add, set, round) to the
// value it was given. Every other number (You receive, R4, Was, the stock floor, the approval
// queue) comes from the owning module's dry-run preview, never from here. Nothing in a change set
// is ever saved by this module: the seller panel turns it into unsaved rows, and the seller's own
// Save runs the normal use cases, which may ask this module where a saved value came from.

/** A change set lives 30 minutes from its creation (design section 12). */
export const CHANGE_SET_LIFETIME_MINUTES = 30;

/** The most rows one change set may hold, whatever the Market or the plan allows (section 13). */
export const MAX_CHANGE_SET_ROWS = 2000;

/** The largest stock level a suggestion may carry (the stock API's own bound is the real check). */
export const MAX_SUGGESTED_STOCK = 1_000_000;

/** The largest price a suggestion may carry, in minor units (10 million in a 2-digit currency). */
export const MAX_SUGGESTED_PRICE_MINOR = 1_000_000_000n;

/**
 * What a change set came from: a price list read into draft Offers and updates (phase 1), or a
 * plain-language bulk edit of the seller's Offers (phase 2). Each needs its feature in both the
 * Market's settings and the seller's plan.
 */
export const CHANGE_SET_KINDS = ['price-list', 'bulk-edit'] as const;
export type ChangeSetKind = (typeof CHANGE_SET_KINDS)[number];

/** The plan and Market feature each kind needs (`assistant.seller` features). */
export const FEATURE_OF_KIND: Readonly<Record<ChangeSetKind, string>> = {
  'price-list': 'price-list',
  'bulk-edit': 'bulk-edit',
};

/**
 * What a row suggests a value for. `offer-*` rows change an Offer the seller already has; `draft-*`
 * rows fill a new draft Offer on a platform product (the quick-entry table, phase 1 PR 6).
 */
export type ChangeSetTarget =
  | { readonly kind: 'offer-price'; readonly offerId: string; readonly variantId: string }
  | {
      readonly kind: 'offer-stock';
      readonly offerId: string;
      readonly variantId: string;
      readonly sourceId: string;
    }
  | { readonly kind: 'draft-price'; readonly productId: string; readonly variantId: string }
  | { readonly kind: 'draft-stock'; readonly productId: string; readonly variantId: string };

export type ChangeSetTargetKind = ChangeSetTarget['kind'];
export const CHANGE_SET_TARGET_KINDS: readonly ChangeSetTargetKind[] = [
  'offer-price',
  'offer-stock',
  'draft-price',
  'draft-stock',
];

/**
 * Which permission a row kind needs, checked when the set is made, read and used (section 12): a
 * user without the price key gets no price suggestion at all.
 */
export type ChangeSetRight = 'price' | 'stock' | 'draft';
export const RIGHT_OF_TARGET: Readonly<Record<ChangeSetTargetKind, readonly ChangeSetRight[]>> = {
  'offer-price': ['price'],
  'offer-stock': ['stock'],
  // A draft Offer is made through catalog, then priced and stocked by the owning modules.
  'draft-price': ['draft', 'price'],
  'draft-stock': ['draft', 'stock'],
};

export const isPriceTarget = (kind: ChangeSetTargetKind): boolean =>
  kind === 'offer-price' || kind === 'draft-price';

/** One suggested value. Prices in minor units of `currency`; stock as a whole count. */
export interface ChangeSetRow {
  /** 1-based, in the order the rows were given. */
  readonly rowNo: number;
  readonly target: ChangeSetTarget;
  /** The value the seller has now, as the owning module read it; null for a new draft or none. */
  readonly before: bigint | null;
  readonly after: bigint;
  /** Prices only: the Market currency. */
  readonly currency: string | null;
  /**
   * The row version the owning module returned with `before` (If-Match on save); null where the
   * value has none yet (a first price, a new stock line, a draft).
   */
  readonly baseVersion: number | null;
  /** The line of the price list the row came from (1-based); null for a bulk edit. */
  readonly sourceLine: number | null;
}

/** Who a change set belongs to: one seller user in one conversation of one Market. */
export interface ChangeSetOwner {
  readonly sellerId: string;
  readonly accountId: string;
  readonly conversationId: string;
}

export interface ChangeSet {
  /** 128 random bits, written as a UUID (no version bits: every bit is random). */
  readonly id: string;
  readonly owner: ChangeSetOwner;
  readonly kind: ChangeSetKind;
  readonly createdAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
  /** The seller prompt version that produced it (audit, acceptance rates). */
  readonly promptVersion: string;
  readonly rows: readonly ChangeSetRow[];
}

/** A change set as stored: discarded by the seller or still open, and which rows were used. */
export interface StoredChangeSet extends ChangeSet {
  readonly discarded: boolean;
  /** Row numbers a save already used (each row once). */
  readonly usedRows: readonly number[];
}

export type ChangeSetState = 'live' | 'expired' | 'discarded' | 'used';

export function changeSetState(set: StoredChangeSet, now: Temporal.Instant): ChangeSetState {
  if (set.discarded) return 'discarded';
  if (set.usedRows.length >= set.rows.length) return 'used';
  return Temporal.Instant.compare(now, set.expiresAt) >= 0 ? 'expired' : 'live';
}

// ---------------------------------------------------------------------------------------------
// Ids

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 16 random bytes written as a UUID; every one of the 128 bits stays random. */
export function changeSetIdOf(bytes: Uint8Array): string {
  if (bytes.length !== 16) throw new Error('a change set id needs 16 random bytes');
  const hex = Buffer.from(bytes).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** A change set id from a request, or null (any other shape is simply "not found"). */
export function parseChangeSetId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const lower = value.toLowerCase();
  return ID_PATTERN.test(lower) ? lower : null;
}

/** The key that makes a row unique in its set: one suggestion per value. */
export function targetKey(target: ChangeSetTarget): string {
  switch (target.kind) {
    case 'offer-price':
      return `offer-price:${target.offerId}:${target.variantId}`;
    case 'offer-stock':
      return `offer-stock:${target.offerId}:${target.variantId}:${target.sourceId}`;
    case 'draft-price':
      return `draft-price:${target.productId}:${target.variantId}`;
    case 'draft-stock':
      return `draft-stock:${target.productId}:${target.variantId}`;
  }
}

// ---------------------------------------------------------------------------------------------
// The instruction: the only shape a model's bulk edit may take (section 3). It is closed: a
// market operand ("median minus 5%", a competitor's price) has no field, so the parser refuses it.

export const ROUNDING_STEPS = [1, 5, 10, 50, 100] as const;
export type RoundingStep = (typeof ROUNDING_STEPS)[number];
export const ROUNDING_MODES = ['nearest', 'up', 'down'] as const;
export type RoundingMode = (typeof ROUNDING_MODES)[number];

/** Factor bounds: a bulk edit moves a price by at most half down or double up. */
const MIN_FACTOR_TEN_THOUSANDTHS = 5_000n;
const MAX_FACTOR_TEN_THOUSANDTHS = 20_000n;
const FACTOR_PATTERN = /^\d{1,2}(\.\d{1,4})?$/;

export type PriceTransform =
  | {
      readonly op: 'multiply';
      /** Ten-thousandths: 10500 is ×1.05. */
      readonly factor: bigint;
      readonly round: { readonly step: RoundingStep; readonly mode: RoundingMode } | null;
    }
  | { readonly op: 'add'; readonly amount: bigint; readonly round: null }
  | { readonly op: 'set'; readonly amount: bigint; readonly round: null };

export type StockTransform =
  { readonly op: 'set'; readonly count: number } | { readonly op: 'add'; readonly count: number };

export type ChangeInstruction =
  | { readonly field: 'price'; readonly transform: PriceTransform }
  | { readonly field: 'stock'; readonly transform: StockTransform };

export interface InstructionError {
  readonly code: 'assistant.instruction-invalid';
  /** The first field that failed (a key path), for the model's retry and the logs. */
  readonly field: string;
}

const refuse = (field: string): { ok: false; error: InstructionError } => ({
  ok: false,
  error: { code: 'assistant.instruction-invalid', field },
});

type Parsed<T> = { ok: true; value: T } | { ok: false; error: InstructionError };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Only the listed keys, each present (a missing optional key is written as null). */
function closed(
  value: unknown,
  keys: readonly string[],
  path: string,
): Parsed<Record<string, unknown>> {
  if (!isRecord(value)) return refuse(path);
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) return refuse(path === '' ? key : `${path}.${key}`);
  }
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) return refuse(path === '' ? key : `${path}.${key}`);
  }
  return { ok: true, value };
}

const isSafeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

function parseFactor(value: unknown): bigint | null {
  if (typeof value !== 'string' || !FACTOR_PATTERN.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const scaled = BigInt(whole!) * 10_000n + BigInt(fraction.padEnd(4, '0'));
  return scaled >= MIN_FACTOR_TEN_THOUSANDTHS && scaled <= MAX_FACTOR_TEN_THOUSANDTHS
    ? scaled
    : null;
}

/**
 * The instruction a tool passes, from JSON. A factor is a decimal string ("1.05"), never a float;
 * an amount is whole minor units; a count is a whole number. Anything else is refused.
 */
export function parseChangeInstruction(value: unknown): Parsed<ChangeInstruction> {
  const top = closed(value, ['field', 'transform'], '');
  if (!top.ok) return top;
  const { field, transform } = top.value;
  if (field === 'price') {
    const shape = closed(transform, ['op', 'factor', 'amount', 'round'], 'transform');
    if (!shape.ok) return shape;
    const { op, factor, amount, round } = shape.value;
    if (op === 'multiply') {
      if (amount !== null) return refuse('transform.amount');
      const parsedFactor = parseFactor(factor);
      if (parsedFactor === null) return refuse('transform.factor');
      if (round === null) {
        return { ok: true, value: { field, transform: { op, factor: parsedFactor, round: null } } };
      }
      const rounding = closed(round, ['step', 'mode'], 'transform.round');
      if (!rounding.ok) return rounding;
      const { step, mode } = rounding.value;
      if (!(ROUNDING_STEPS as readonly unknown[]).includes(step)) {
        return refuse('transform.round.step');
      }
      if (!(ROUNDING_MODES as readonly unknown[]).includes(mode)) {
        return refuse('transform.round.mode');
      }
      return {
        ok: true,
        value: {
          field,
          transform: {
            op,
            factor: parsedFactor,
            round: { step: step as RoundingStep, mode: mode as RoundingMode },
          },
        },
      };
    }
    if (op === 'add' || op === 'set') {
      if (factor !== null) return refuse('transform.factor');
      if (round !== null) return refuse('transform.round');
      if (!isSafeInteger(amount)) return refuse('transform.amount');
      if (op === 'set' && amount <= 0) return refuse('transform.amount');
      return { ok: true, value: { field, transform: { op, amount: BigInt(amount), round: null } } };
    }
    return refuse('transform.op');
  }
  if (field === 'stock') {
    const shape = closed(transform, ['op', 'count'], 'transform');
    if (!shape.ok) return shape;
    const { op, count } = shape.value;
    if (op !== 'set' && op !== 'add') return refuse('transform.op');
    if (!isSafeInteger(count) || Math.abs(count) > MAX_SUGGESTED_STOCK) {
      return refuse('transform.count');
    }
    if (op === 'set' && count < 0) return refuse('transform.count');
    return { ok: true, value: { field, transform: { op, count } } };
  }
  return refuse('field');
}

/** `value / divisor` rounded by `mode`, for non-negative values (prices are never negative). */
function divideRounded(value: bigint, divisor: bigint, mode: RoundingMode): bigint {
  const quotient = value / divisor;
  const remainder = value % divisor;
  if (remainder === 0n) return quotient;
  if (mode === 'down') return quotient;
  if (mode === 'up') return quotient + 1n;
  // nearest: half up
  return remainder * 2n >= divisor ? quotient + 1n : quotient;
}

/**
 * The new price for `before` (minor units). Multiply rounds the exact product once: half up to
 * the minor unit, or by the given mode to the step; null when the result leaves the allowed range (the row is dropped, not clamped).
 */
export function applyPriceTransform(before: bigint, transform: PriceTransform): bigint | null {
  let after: bigint;
  switch (transform.op) {
    case 'set':
      after = transform.amount;
      break;
    case 'add':
      after = before + transform.amount;
      break;
    case 'multiply': {
      // One exact division of the exact product, so up and down never round twice (Hassan,
      // review of #1785): 1000 x 1.0004 up to 5 is 1005, 1004.6 down to 5 is 1000.
      const step = transform.round === null ? 1n : BigInt(transform.round.step);
      const mode = transform.round === null ? 'nearest' : transform.round.mode;
      after = divideRounded(before * transform.factor, 10_000n * step, mode) * step;
      break;
    }
  }
  return after > 0n && after <= MAX_SUGGESTED_PRICE_MINOR ? after : null;
}

/** The new stock level; an `add` below zero stops at zero. */
export function applyStockTransform(before: number, transform: StockTransform): number | null {
  const after = transform.op === 'set' ? transform.count : Math.max(0, before + transform.count);
  return after <= MAX_SUGGESTED_STOCK ? after : null;
}

// ---------------------------------------------------------------------------------------------
// Building a change set

/** A row as a tool hands it to the engine: what to change, what it is now, what to suggest. */
export interface ProposedRow {
  readonly target: ChangeSetTarget;
  readonly before: Money | number | null;
  /** A value read from the price list (drafts and updates); null when `instruction` sets it. */
  readonly value: Money | number | null;
  readonly baseVersion: number | null;
  readonly sourceLine: number | null;
}

export interface BuildChangeSetInput {
  readonly id: string;
  readonly owner: ChangeSetOwner;
  readonly kind: ChangeSetKind;
  readonly now: Temporal.Instant;
  readonly promptVersion: string;
  /** The Market's currency: every price row must be in it. */
  readonly currency: string;
  /** The most rows this seller may have in one set now (settings, plan and the hard cap). */
  readonly maxRows: number;
  /** A bulk edit's transform, applied to `before`; null for a price list (values given). */
  readonly instruction: ChangeInstruction | null;
  readonly rows: readonly ProposedRow[];
  /** The rights the caller holds now; rows that need another are left out (section 12). */
  readonly rights: ReadonlySet<ChangeSetRight>;
}

export type BuildFailure =
  | { readonly code: 'assistant.change-set-empty' }
  | { readonly code: 'assistant.change-set-too-large'; readonly maxRows: number }
  | {
      readonly code: 'assistant.change-set-invalid';
      readonly rowNo: number;
      readonly reason: string;
    };

export interface BuiltChangeSet {
  readonly changeSet: ChangeSet;
  /** Rows left out because the value would not change. */
  readonly unchanged: number;
  /** Rows left out because the caller lacks the right to change that value. */
  readonly withheld: number;
  /** Rows left out because the transform left the allowed range. */
  readonly outOfRange: number;
}

const PROMPT_VERSION_PATTERN = /^[a-z0-9][a-z0-9.-]{0,31}$/;

function priceOf(
  value: Money | number | null,
  currency: string,
): { ok: true; amount: bigint | null } | { ok: false } {
  if (value === null) return { ok: true, amount: null };
  if (typeof value === 'number') return { ok: false };
  if (value.currency !== currency || value.amount < 0n) return { ok: false };
  return { ok: true, amount: value.amount };
}

function stockOf(value: Money | number | null): { ok: true; count: number | null } | { ok: false } {
  if (value === null) return { ok: true, count: null };
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return { ok: false };
  return { ok: true, count: value };
}

function allowed(rights: ReadonlySet<ChangeSetRight>, kind: ChangeSetTargetKind): boolean {
  return RIGHT_OF_TARGET[kind].every((right) => rights.has(right));
}

/**
 * The deterministic engine: checks and transforms the proposed rows into a change set. It never
 * invents a value: a row's `after` is either the given value or the instruction applied to the
 * row's own `before`. Rows that would not change, that the caller may not change, or whose result
 * leaves the allowed range are left out and counted; a malformed row refuses the whole set.
 */
export function buildChangeSet(
  input: BuildChangeSetInput,
): { ok: true; value: BuiltChangeSet } | { ok: false; error: BuildFailure } {
  if (!PROMPT_VERSION_PATTERN.test(input.promptVersion)) {
    throw new Error('a change set needs a prompt version');
  }
  const limit = Math.min(input.maxRows, MAX_CHANGE_SET_ROWS);
  if (input.rows.length === 0) return { ok: false, error: { code: 'assistant.change-set-empty' } };
  if (input.rows.length > limit) {
    return { ok: false, error: { code: 'assistant.change-set-too-large', maxRows: limit } };
  }
  const invalid = (rowNo: number, reason: string) =>
    ({ ok: false, error: { code: 'assistant.change-set-invalid', rowNo, reason } }) as const;
  const seen = new Set<string>();
  const rows: ChangeSetRow[] = [];
  let unchanged = 0;
  let withheld = 0;
  let outOfRange = 0;

  for (const [index, proposed] of input.rows.entries()) {
    const rowNo = index + 1;
    const { target } = proposed;
    if (!CHANGE_SET_TARGET_KINDS.includes(target.kind)) return invalid(rowNo, 'target');
    const key = targetKey(target);
    if (seen.has(key)) return invalid(rowNo, 'duplicate');
    seen.add(key);
    const draft = target.kind === 'draft-price' || target.kind === 'draft-stock';
    if (draft && input.kind !== 'price-list') return invalid(rowNo, 'draft-in-bulk-edit');
    if (draft && proposed.before !== null) return invalid(rowNo, 'draft-before');
    if (draft && proposed.baseVersion !== null) return invalid(rowNo, 'draft-version');
    if (
      proposed.baseVersion !== null &&
      (!Number.isSafeInteger(proposed.baseVersion) || proposed.baseVersion < 0)
    ) {
      return invalid(rowNo, 'version');
    }
    if (
      proposed.sourceLine !== null &&
      (input.kind !== 'price-list' ||
        !Number.isSafeInteger(proposed.sourceLine) ||
        proposed.sourceLine < 1)
    ) {
      return invalid(rowNo, 'source-line');
    }

    let before: bigint | null;
    let after: bigint | null;
    if (isPriceTarget(target.kind)) {
      const was = priceOf(proposed.before, input.currency);
      const given = priceOf(proposed.value, input.currency);
      if (!was.ok || !given.ok) return invalid(rowNo, 'price');
      before = was.amount;
      if (input.instruction === null) {
        if (given.amount === null) return invalid(rowNo, 'value');
        after =
          given.amount > 0n && given.amount <= MAX_SUGGESTED_PRICE_MINOR ? given.amount : null;
      } else {
        if (given.amount !== null) return invalid(rowNo, 'value');
        if (input.instruction.field !== 'price') return invalid(rowNo, 'field');
        if (before === null) return invalid(rowNo, 'before');
        after = applyPriceTransform(before, input.instruction.transform);
      }
    } else {
      const was = stockOf(proposed.before);
      const given = stockOf(proposed.value);
      if (!was.ok || !given.ok) return invalid(rowNo, 'stock');
      before = was.count === null ? null : BigInt(was.count);
      if (input.instruction === null) {
        if (given.count === null) return invalid(rowNo, 'value');
        after = given.count <= MAX_SUGGESTED_STOCK ? BigInt(given.count) : null;
      } else {
        if (given.count !== null) return invalid(rowNo, 'value');
        if (input.instruction.field !== 'stock') return invalid(rowNo, 'field');
        if (was.count === null) return invalid(rowNo, 'before');
        const next = applyStockTransform(was.count, input.instruction.transform);
        after = next === null ? null : BigInt(next);
      }
    }

    if (!allowed(input.rights, target.kind)) {
      withheld += 1;
      continue;
    }
    if (after === null) {
      outOfRange += 1;
      continue;
    }
    if (before !== null && before === after) {
      unchanged += 1;
      continue;
    }
    rows.push({
      rowNo: rows.length + 1,
      target,
      before,
      after,
      currency: isPriceTarget(target.kind) ? input.currency : null,
      baseVersion: proposed.baseVersion,
      sourceLine: proposed.sourceLine,
    });
  }

  if (rows.length === 0) return { ok: false, error: { code: 'assistant.change-set-empty' } };
  return {
    ok: true,
    value: {
      changeSet: {
        id: input.id,
        owner: input.owner,
        kind: input.kind,
        createdAt: input.now,
        expiresAt: input.now.add({ minutes: CHANGE_SET_LIFETIME_MINUTES }),
        promptVersion: input.promptVersion,
        rows,
      },
      unchanged,
      withheld,
      outOfRange,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Where a saved value came from (section 10, "source of change in Audit")

/**
 * `assistant`: saved exactly as suggested; `assistant-edited`: the row was suggested but the seller
 * changed the value before saving; `manual`: no live suggestion of this user covers the value.
 */
export type ChangeSource = 'assistant' | 'assistant-edited' | 'manual';

export function sourceOfSaved(row: ChangeSetRow | null, saved: bigint): ChangeSource {
  if (row === null) return 'manual';
  return row.after === saved ? 'assistant' : 'assistant-edited';
}
