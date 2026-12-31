import { Temporal } from '@mondapac/shared-kernel';
import { stripeKeyNow, type StripeKeySource } from '../../../platform/stripe/stripe-keys';
import { isLiveStripeKey, isStripeApiKey } from '../../../platform/config/stripe-mode';
import type {
  AccountFeePage,
  StripeAccountFeeReader,
} from '../application/ports/stripe-account-fee-reader';
import type {
  MovementPage,
  StripeMoneyReader,
  StripeMovement,
  StripeRead,
  StripeSilence,
} from '../application/ports/stripe-money-reader';
import type {
  MoneyCheckName,
  StripeChargeFact,
  StripeDisputeFact,
  StripeRefundFact,
  StripeTransferFact,
} from '../domain/money-check';
import { accountFeeKindOf, type AccountFeeEntry, type AccountFeeType } from '../domain/account-fee';
import { INSTRUCTION_KEY } from '../domain/transfer';
import { STRIPE_READ_TIMEOUT_MS, type StripeGet } from './stripe-intent-reader';

const STRIPE_API = 'https://api.stripe.com';
const PAGE = 100;
/** 2100-01-01: no time Stripe can state. */
const MAX_SECONDS = 4_102_444_800;

const TXN_ID = /^txn_[A-Za-z0-9_]{1,200}$/;
const CHARGE_ID = /^(ch|py)_[A-Za-z0-9_]{1,200}$/;
const INTENT_ID = /^pi_[A-Za-z0-9_]{1,200}$/;
const REFUND_ID = /^(re|pyr)_[A-Za-z0-9_]{1,200}$/;
const DISPUTE_ID = /^(dp|du)_[A-Za-z0-9_]{1,200}$/;
const TRANSFER_ID = /^tr_[A-Za-z0-9_]{1,200}$/;
const ACCOUNT_ID = /^acct_[A-Za-z0-9_]{1,200}$/;
const CURRENCY = /^[a-z]{3}$/;

const CHARGE_TYPES = ['charge', 'payment'];
const REFUND_TYPES = ['refund', 'payment_refund', 'refund_failure', 'payment_failure_refund'];
const TRANSFER_TYPES = ['transfer', 'transfer_refund', 'transfer_cancel', 'transfer_failure'];
/**
 * Movements between the platform, its bank and Stripe itself. Stripe's own bills are kept apart, by
 * `payments.read-account-fees`. A type that is in no list here is reported.
 */
const OTHER_TYPES = [
  'payout',
  'payout_cancel',
  'payout_failure',
  'payout_minimum_balance_hold',
  'payout_minimum_balance_release',
  'topup',
  'topup_reversal',
  'stripe_fee',
  'stripe_fx_fee',
  'tax_fee',
  'reserve_transaction',
  'reserved_funds',
];

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const minor = (value: unknown): bigint | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
/** Unlike {@link minor}, money that came back too. */
const signedMinor = (value: unknown): bigint | null =>
  typeof value === 'number' && Number.isSafeInteger(value) ? BigInt(value) : null;
const createdOf = (value: unknown): Temporal.Instant | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < MAX_SECONDS
    ? Temporal.Instant.fromEpochMilliseconds(value * 1000)
    : null;
const currencyOf = (value: unknown): string | null =>
  typeof value === 'string' && CURRENCY.test(value) ? value.toUpperCase() : null;
const matching = (pattern: RegExp, value: unknown): string | null =>
  typeof value === 'string' && pattern.test(value) ? value : null;
/** Our own tags are short; anything longer was not written by us. */
const tag = (metadata: unknown, name: string): string | null => {
  const value = isObject(metadata) ? metadata[name] : null;
  return typeof value === 'string' && value !== '' && value.length <= 128 ? value : null;
};
/** The Market an object is tagged for: its own tag, or the one of its PaymentIntent. */
const marketTagOf = (body: Json): string | null =>
  tag(body.metadata, 'market_id') ??
  (isObject(body.payment_intent) ? tag(body.payment_intent.metadata, 'market_id') : null);
const intentOf = (body: Json): string | null =>
  matching(INTENT_ID, isObject(body.payment_intent) ? body.payment_intent.id : body.payment_intent);

/**
 * Whether the answer holds an object of the other mode than the key's. Refunds and balance transactions do
 * not say their mode; everything in the answer that says it must agree. Metadata is only text.
 */
function isOfOtherMode(value: unknown, live: boolean): boolean {
  if (Array.isArray(value)) return value.some((item) => isOfOtherMode(item, live));
  if (!isObject(value)) return false;
  if (value.livemode !== undefined && value.livemode !== live) return true;
  return Object.entries(value).some(
    ([name, part]) => name !== 'metadata' && isOfOtherMode(part, live),
  );
}

function toCharge(body: unknown): StripeChargeFact | null {
  if (!isObject(body) || body.object !== 'charge') return null;
  const id = matching(CHARGE_ID, body.id);
  const capturedMinor = minor(body.amount_captured);
  const currency = currencyOf(body.currency);
  if (id === null || capturedMinor === null || currency === null) return null;
  return {
    id,
    paymentIntentId: intentOf(body),
    marketTag: marketTagOf(body),
    capturedMinor,
    currency,
  };
}

const REFUND_STATES: Readonly<Record<string, StripeRefundFact['state']>> = {
  pending: 'pending',
  requires_action: 'pending',
  succeeded: 'succeeded',
  failed: 'failed',
  canceled: 'failed',
};

function toRefund(body: unknown): StripeRefundFact | null {
  if (!isObject(body) || body.object !== 'refund') return null;
  const id = matching(REFUND_ID, body.id);
  const amountMinor = minor(body.amount);
  const currency = currencyOf(body.currency);
  const state = typeof body.status === 'string' ? REFUND_STATES[body.status] : undefined;
  if (id === null || amountMinor === null || currency === null || state === undefined) return null;
  return {
    id,
    state,
    refundTag: tag(body.metadata, 'refund_id'),
    marketTag: marketTagOf(body),
    amountMinor,
    currency,
  };
}

/**
 * The money of a dispute, from the movements Stripe lists on it (`balance_transactions`); it can be
 * taken, given back and taken again. Fees are in the check of the fees.
 */
function toDispute(body: unknown): StripeDisputeFact | null {
  if (!isObject(body) || body.object !== 'dispute') return null;
  const id = matching(DISPUTE_ID, body.id);
  const amountMinor = minor(body.amount);
  const currency = currencyOf(body.currency);
  if (id === null || amountMinor === null || currency === null) return null;
  if (!Array.isArray(body.balance_transactions)) return null;
  let withdrawnMinor = 0n;
  let returnedMinor = 0n;
  let sameCurrency = true;
  for (const movement of body.balance_transactions as unknown[]) {
    if (!isObject(movement)) return null;
    const amount = signedMinor(movement.amount);
    const moved = currencyOf(movement.currency);
    if (amount === null || moved === null) return null;
    if (moved !== currency) sameCurrency = false;
    if (movement.reporting_category === 'dispute') withdrawnMinor -= amount;
    else if (movement.reporting_category === 'dispute_reversal') returnedMinor += amount;
    // A fee is told by the check of the fees; other money we do not know is never passed over.
    else if (movement.reporting_category !== 'fee' && amount !== 0n) return null;
  }
  if (withdrawnMinor < 0n || returnedMinor < 0n) return null;
  return {
    id,
    marketTag: marketTagOf(body),
    amountMinor,
    currency,
    withdrawnMinor,
    returnedMinor,
    sameCurrency,
  };
}

function toTransfer(body: unknown): StripeTransferFact | null {
  if (!isObject(body) || body.object !== 'transfer') return null;
  const id = matching(TRANSFER_ID, body.id);
  const destination = matching(ACCOUNT_ID, body.destination);
  const amountMinor = minor(body.amount);
  const amountReversedMinor = minor(body.amount_reversed);
  const currency = matching(CURRENCY, body.currency);
  if (
    id === null ||
    destination === null ||
    amountMinor === null ||
    amountReversedMinor === null ||
    currency === null
  ) {
    return null;
  }
  return {
    id,
    destination,
    amountMinor,
    amountReversedMinor,
    currency,
    // What is not a key of ours was not written by us.
    key: matching(INSTRUCTION_KEY, tag(body.metadata, 'mp_key')),
    marketId: tag(body.metadata, 'market_id'),
  };
}

/** A bill of Stripe's own; null when it cannot be understood. Below zero: money given back. */
function toAccountFee(body: unknown, type: AccountFeeType): AccountFeeEntry | null {
  if (!isObject(body) || body.object !== 'balance_transaction' || body.type !== type) return null;
  const id = matching(TXN_ID, body.id);
  const currency = currencyOf(body.currency);
  const [amount, fee, net] = [body.amount, body.fee, body.net].map(signedMinor);
  const createdAt = createdOf(body.created);
  if (id === null || currency === null || createdAt === null) return null;
  if (amount == null || fee == null || net == null || net !== amount - fee) return null;
  const costMinor = -net;
  return {
    id,
    kind: accountFeeKindOf(type, body.description),
    costMinor,
    taxMinor: type === 'tax_fee' ? costMinor : statedTax(body.fee_details, fee, costMinor),
    currency,
    createdAt,
  };
}

/** The tax lines of the fee, when all its lines add up to it; null when Stripe states none. */
function statedTax(lines: unknown, fee: bigint, costMinor: bigint): bigint | null {
  if (!Array.isArray(lines)) return null;
  let sum = 0n;
  let tax: bigint | null = null;
  for (const line of lines as unknown[]) {
    const amount = isObject(line) ? signedMinor(line.amount) : null;
    if (amount === null) return null;
    sum += amount;
    if ((line as Json).type === 'tax') tax = (tax ?? 0n) + amount;
  }
  if (tax === null || sum !== fee) return null;
  const inside = costMinor > 0n ? tax >= 0n && tax <= costMinor : tax <= 0n && tax >= costMinor;
  return inside ? tax : null;
}

function causeOf(type: unknown, source: unknown): StripeMovement['cause'] {
  const kind = String(type);
  if (OTHER_TYPES.includes(kind)) return { kind: 'other' };
  if (CHARGE_TYPES.includes(kind)) {
    const charge = toCharge(source);
    if (charge !== null) return { kind: 'charge', charge };
  }
  if (REFUND_TYPES.includes(kind)) {
    const refund = toRefund(source);
    if (refund !== null) return { kind: 'refund', refund };
  }
  // Money that came back is told by the transfer itself, with all that was taken back so far.
  if (TRANSFER_TYPES.includes(kind)) {
    const transfer = toTransfer(source);
    if (transfer !== null) return { kind: 'transfer', transfer };
  }
  if (kind === 'adjustment') {
    const dispute = toDispute(source);
    if (dispute !== null) return { kind: 'dispute', dispute };
  }
  return { kind: 'unreadable' };
}

/** The check a movement of this type belongs to besides the fees. */
const checkOf = (type: string): readonly MoneyCheckName[] => {
  if (CHARGE_TYPES.includes(type)) return ['buyer-payments'];
  if (REFUND_TYPES.includes(type)) return ['refunds'];
  if (type === 'adjustment') return ['disputes'];
  return TRANSFER_TYPES.includes(type) ? ['seller-transfers'] : [];
};

/** One balance transaction with its source; null when it has no usable id. */
function toMovement(body: unknown): StripeMovement | null {
  if (!isObject(body) || body.object !== 'balance_transaction') return null;
  const id = matching(TXN_ID, body.id);
  if (id === null) return null;
  const cause = causeOf(body.type, body.source);
  const unknown = (): StripeMovement => ({
    id,
    cause: { kind: 'unreadable' },
    fee: null,
    unreadableFor: [...checkOf(String(body.type)), 'stripe-fees'],
  });
  if (cause.kind === 'other') return { id, cause, fee: null, unreadableFor: [] };
  if (cause.kind === 'unreadable') return unknown();
  const feeMinor = minor(body.fee);
  const currency = currencyOf(body.currency);
  if (feeMinor === null || currency === null) return unknown();
  const marketTag = isObject(body.source) ? marketTagOf(body.source) : null;
  return { id, cause, fee: { id, marketTag, feeMinor, currency }, unreadableFor: [] };
}

/**
 * {@link StripeMoneyReader} over Stripe's REST API with `fetch` (no SDK), one GET at a time and
 * never retried here. Every body is narrowed at once to the fields the check compares; it, the key
 * and Stripe's error texts never reach a log, an error or a row. Any answer that is not a 200 or
 * Stripe's own `resource_missing` is a silence: it says nothing about the money. No redirect is
 * followed.
 */
export class StripeMoneyApiReader implements StripeMoneyReader, StripeAccountFeeReader {
  constructor(
    private readonly keySource: StripeKeySource,
    private readonly fetchFn: StripeGet = (url, init) => fetch(url, init),
    private readonly timeoutMs: number = STRIPE_READ_TIMEOUT_MS,
  ) {}

  async movements(
    { from, to }: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    after: string | null,
  ): Promise<MovementPage> {
    const query = new URLSearchParams({
      'created[gte]': seconds(from),
      'created[lt]': seconds(to),
      limit: String(PAGE),
      'expand[]': 'data.source.payment_intent',
    });
    if (after !== null) query.set('starting_after', after);
    const read = await this.read(`/v1/balance_transactions?${query.toString()}`, (body) => {
      if (!isObject(body) || !Array.isArray(body.data) || typeof body.has_more !== 'boolean') {
        return null;
      }
      const movements: StripeMovement[] = [];
      for (const item of body.data as unknown[]) {
        const movement = toMovement(item);
        if (movement === null) return null;
        movements.push(movement);
      }
      const last = movements.at(-1);
      // "There is more" on an empty page cannot be followed: the day is not known in full.
      if (body.has_more && last === undefined) return null;
      return { movements, next: body.has_more ? last!.id : null };
    });
    if (read.kind === 'found') return { kind: 'page', ...read.value };
    return read.kind === 'silent' ? read : { kind: 'silent', reason: 'provider-unavailable' };
  }

  async accountFees(
    type: AccountFeeType,
    { from, to }: { readonly from: Temporal.Instant | null; readonly to: Temporal.Instant },
    after: string | null,
  ): Promise<AccountFeePage> {
    const query = new URLSearchParams({ type, 'created[lt]': seconds(to), limit: String(PAGE) });
    if (from !== null) query.set('created[gte]', seconds(from));
    if (after !== null) query.set('starting_after', after);
    const read = await this.read(`/v1/balance_transactions?${query.toString()}`, (body) => {
      if (!isObject(body) || !Array.isArray(body.data) || typeof body.has_more !== 'boolean') {
        return null;
      }
      const fees = (body.data as unknown[]).map((item) => toAccountFee(item, type));
      if (!fees.every((fee) => fee !== null)) return null;
      const last = fees.at(-1);
      if (body.has_more && last === undefined) return null;
      return { fees, next: body.has_more ? last!.id : null };
    });
    if (read.kind === 'found') return { kind: 'page', ...read.value };
    return read.kind === 'silent' ? read : { kind: 'unreadable' };
  }

  async charge(ref: string): Promise<StripeRead<StripeChargeFact>> {
    if (CHARGE_ID.test(ref)) {
      return this.read(`/v1/charges/${ref}?expand[]=payment_intent`, toCharge);
    }
    if (!INTENT_ID.test(ref)) return { kind: 'unreadable' };
    const read = await this.read(
      `/v1/payment_intents/${ref}?expand[]=latest_charge`,
      (body): { readonly charge: StripeChargeFact | null } | null => {
        if (!isObject(body) || body.object !== 'payment_intent' || body.id !== ref) return null;
        if (body.latest_charge === null) return { charge: null };
        const charge = toCharge(body.latest_charge);
        if (charge === null) return null;
        return {
          charge: {
            ...charge,
            paymentIntentId: ref,
            marketTag: charge.marketTag ?? tag(body.metadata, 'market_id'),
          },
        };
      },
    );
    if (read.kind !== 'found') return read;
    const { charge } = read.value;
    // A payment that was never captured moved no money.
    return charge === null || charge.capturedMinor === 0n
      ? { kind: 'missing' }
      : { kind: 'found', value: charge };
  }

  refund(ref: string): Promise<StripeRead<StripeRefundFact>> {
    if (!REFUND_ID.test(ref)) return Promise.resolve({ kind: 'unreadable' });
    return this.read(`/v1/refunds/${ref}?expand[]=payment_intent`, toRefund);
  }

  transfer(ref: string): Promise<StripeRead<StripeTransferFact>> {
    if (!TRANSFER_ID.test(ref)) return Promise.resolve({ kind: 'unreadable' });
    return this.read(`/v1/transfers/${ref}`, toTransfer);
  }

  dispute(ref: string): Promise<StripeRead<StripeDisputeFact>> {
    if (!DISPUTE_ID.test(ref)) return Promise.resolve({ kind: 'unreadable' });
    return this.read(`/v1/disputes/${ref}?expand[]=payment_intent`, toDispute);
  }

  movement(ref: string): Promise<StripeRead<StripeMovement>> {
    if (!TXN_ID.test(ref)) return Promise.resolve({ kind: 'unreadable' });
    return this.read(`/v1/balance_transactions/${ref}?expand[]=source.payment_intent`, toMovement);
  }

  private async read<T>(path: string, narrow: (body: unknown) => T | null): Promise<StripeRead<T>> {
    // The key that counts now; a saved one can be replaced or taken away at any time.
    const secretKey = stripeKeyNow(this.keySource);
    if (secretKey === null || !isStripeApiKey(secretKey)) return silent('no-key');
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), this.timeoutMs);
    try {
      const response = await this.fetchFn(`${STRIPE_API}${path}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${secretKey}` },
        signal: timeout.signal,
        redirect: 'error',
      });
      if (response.status === 404) {
        return isMissing(await response.json())
          ? { kind: 'missing' }
          : silent('provider-unavailable');
      }
      if (response.status !== 200) return silent('provider-unavailable');
      const body = await response.json();
      if (isOfOtherMode(body, isLiveStripeKey(secretKey))) return silent('live-mode');
      const value = narrow(body);
      return value === null ? { kind: 'unreadable' } : { kind: 'found', value };
    } catch {
      return silent('provider-unavailable');
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Stripe's own word that the object does not exist; a wrong path or a proxy answers 404 as well. */
const isMissing = (body: unknown): boolean =>
  isObject(body) && isObject(body.error) && body.error.code === 'resource_missing';
const silent = (reason: StripeSilence) => ({ kind: 'silent' as const, reason });
const seconds = (instant: Temporal.Instant): string =>
  String(Math.floor(instant.epochMilliseconds / 1000));
