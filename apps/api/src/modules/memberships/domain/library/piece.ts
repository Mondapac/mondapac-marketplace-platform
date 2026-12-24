import type { ValueIssue } from '../entitlements';
import type { ProgramAudience } from '../programs';

// A piece of the plan library (membership plan v5.2 sections 3 and 17; ADR-0063): a condition or a
// benefit an admin may put in a plan. A piece is code (its key, the shape of its value, the bounds,
// the module that owns the data or carries the benefit out); how a plan uses it is data. The admin
// form is drawn from `fields`, so a new piece needs no new page, and the same `fields` check a value
// before it is stored.

/** One field of a piece's value. `optional` fields take null, which means "no limit" or "any". */
export type PieceField = {
  readonly name: string;
  /** The English label of the admin form. */
  readonly label: string;
  readonly optional?: true;
} & (
  | {
      readonly type: 'integer';
      readonly min: number;
      readonly max: number;
      /** What the number counts; `bps` is hundredths of a percent, shown as a percentage. */
      readonly unit: 'count' | 'days' | 'months' | 'bps' | 'hours' | 'micro-usd';
    }
  /** `{amountMinor, currency}` in the Market's currency. */
  | { readonly type: 'money'; readonly minMinor: number; readonly maxMinor: number }
  | { readonly type: 'boolean' }
  | { readonly type: 'choice'; readonly options: readonly string[] }
  | { readonly type: 'choices'; readonly options: readonly string[]; readonly min: number }
  /** Ids or codes of another module's records; the owner module knows whether they exist. */
  | {
      readonly type: 'refs';
      readonly of: 'customer-group' | 'service-area' | 'business-activity' | 'seller-kind';
      readonly max: number;
    }
);

/** `available`: works today. `planned`: may be put in a draft, never in force (0.4 refuses it). */
export type PieceState = 'available' | 'planned';

export interface Piece {
  /** `<area>.<name>`; stored in plan versions, so never renamed. */
  readonly key: string;
  readonly label: string;
  readonly audiences: readonly ProgramAudience[];
  /** The module whose data answers the condition, or that carries the benefit out. */
  readonly ownerModule: string;
  readonly state: PieceState;
  readonly fields: readonly PieceField[];
}

export interface PieceContext {
  /** The Market's currency: a money field in another one is refused. */
  readonly currency: string;
}

export type ParsedPiece =
  | { readonly ok: true; readonly value: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly issues: ValueIssue[] };

/** The most a money field may hold, whatever the piece: far above any order. */
export const MONEY_MAX_MINOR = 1_000_000_000;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One issue per key of `raw` outside `allowed`, in key order; the key is shortened and cleaned. */
export function unknownFields(
  raw: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
): ValueIssue[] {
  return Object.keys(raw)
    .filter((key) => !allowed.includes(key))
    .sort()
    .slice(0, 10)
    .map((key) => ({
      path: `${path === '' ? '' : `${path}.`}${Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '\uFFFD')}`,
      code: 'unknown-field',
    }));
}

const REF = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** The issue code of one field's value, or null when it fits. */
function fieldProblem(field: PieceField, value: unknown, context: PieceContext): string | null {
  if (value === null && field.optional === true) return null;
  switch (field.type) {
    case 'integer':
      if (!Number.isSafeInteger(value)) return 'type';
      return (value as number) < field.min || (value as number) > field.max ? 'range' : null;
    case 'money': {
      if (!isRecord(value) || Object.keys(value).sort().join() !== 'amountMinor,currency') {
        return 'type';
      }
      const { amountMinor, currency } = value;
      if (!Number.isSafeInteger(amountMinor)) return 'type';
      if (currency !== context.currency) return 'currency';
      return (amountMinor as number) < field.minMinor || (amountMinor as number) > field.maxMinor
        ? 'range'
        : null;
    }
    case 'boolean':
      return typeof value === 'boolean' ? null : 'type';
    case 'choice':
      return (field.options as readonly unknown[]).includes(value) ? null : 'value';
    case 'choices':
      return Array.isArray(value) &&
        value.length >= field.min &&
        value.every((entry) => (field.options as readonly unknown[]).includes(entry)) &&
        new Set(value).size === value.length
        ? null
        : 'value';
    case 'refs':
      return Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= field.max &&
        value.every((entry) => typeof entry === 'string' && REF.test(entry)) &&
        new Set(value).size === value.length
        ? null
        : 'value';
  }
}

/** Parses a value of `piece`: a closed object with every field, each within its bounds. */
export function parsePieceValue(
  piece: Pick<Piece, 'fields'>,
  raw: unknown,
  path: string,
  context: PieceContext,
): ParsedPiece {
  if (!isRecord(raw)) return { ok: false, issues: [{ path, code: 'type' }] };
  const issues = unknownFields(
    raw,
    piece.fields.map((field) => field.name),
    path,
  );
  const value: Record<string, unknown> = {};
  for (const field of piece.fields) {
    const code = fieldProblem(field, raw[field.name], context);
    if (code !== null) issues.push({ path: `${path}.${field.name}`, code });
    value[field.name] = raw[field.name];
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, value };
}
