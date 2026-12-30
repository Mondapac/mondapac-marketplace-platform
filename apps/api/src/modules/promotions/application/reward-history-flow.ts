import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { CreditMovement, CreditMovementKind, WalletFacade } from '../../wallet';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  pageOf,
  type RewardEvent,
  type RewardEventKind,
  type RewardHistoryPoint,
} from '../domain/reward-history';
import { checkoutCustomerOf } from './caller';
import type { FieldIssue, PromotionsFailure } from './failures';
import type { PromotionsPolicy } from './ports/promotions-policy';
import type { RewardHistoryReader } from './ports/reward-history.reader';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

export interface RewardHistoryDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly policy: PromotionsPolicy;
  readonly history: RewardHistoryReader;
  readonly wallet: Pick<WalletFacade, 'ownCreditMovements'>;
}

export interface RewardHistoryInput {
  readonly limit?: unknown;
  readonly cursor?: unknown;
}

export interface RewardHistory {
  readonly currency: string;
  readonly items: readonly RewardEvent[];
  /** Pass as `cursor` for the next page; null on the last page. */
  readonly nextCursor: string | null;
}

const KIND_OF: Readonly<Record<CreditMovementKind, RewardEventKind>> = {
  given: 'credit-added',
  refund: 'credit-from-refund',
  used: 'credit-used',
  returned: 'credit-returned',
  expired: 'credit-expired',
  'taken-back': 'credit-taken-back',
  corrected: 'credit-corrected',
  settled: 'credit-settled',
};

/**
 * The movements whose order is surely the customer's own. The reward for an invite carries the order
 * of the friend, and nobody is told the order of somebody else.
 */
const OWN_ORDER: ReadonlySet<RewardEventKind> = new Set([
  'credit-from-cashback',
  'credit-from-refund',
  'credit-used',
  'credit-returned',
]);

const encodeCursor = ({ at, id }: RewardHistoryPoint): string =>
  Buffer.from(`${at.epochMilliseconds}|${id}`, 'utf8').toString('base64url');

function decodeCursor(text: unknown): RewardHistoryPoint | null {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(text)) return null;
  const [millis, rest, ...extra] = Buffer.from(text, 'base64url').toString('utf8').split('|');
  if (millis === undefined || rest === undefined || extra.length > 0) return null;
  const id = parseId<'Redemption'>(rest);
  if (!/^\d{1,15}$/.test(millis) || !id.ok) return null;
  return { at: Temporal.Instant.fromEpochMilliseconds(Number(millis)), id: id.value };
}

/**
 * What the signed-in customer earned and used, newest first, a page at a time (keyset): the coupons
 * their paid orders used, and what came to and left their store credit. It works while promotions are
 * off, since what happened stays true. A wallet that is off has no rows; one that cannot be read fails
 * the whole answer, because a list without them would look complete.
 */
export async function viewRewardHistory(
  deps: RewardHistoryDependencies,
  context: CallContext,
  input: RewardHistoryInput,
): Promise<Result<RewardHistory, PromotionsFailure>> {
  const customer = checkoutCustomerOf(context);
  if (customer === null) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'promotions.unavailable' });

  const fields: FieldIssue[] = [];
  const limit = input.limit === undefined ? DEFAULT_LIMIT : input.limit;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    fields.push({ path: 'limit', code: 'value' });
  }
  const after = input.cursor === undefined ? null : decodeCursor(input.cursor);
  if (input.cursor !== undefined && after === null) fields.push({ path: 'cursor', code: 'value' });
  if (fields.length > 0) return err({ code: 'validation.failed', fields });

  const take = (limit as number) + 1;
  const moved = await deps.wallet.ownCreditMovements(context, { limit: take, before: after });
  if (!moved.ok && moved.error.code !== 'wallet.disabled') {
    return err({
      code: moved.error.code === 'access.denied' ? 'access.denied' : 'promotions.unavailable',
    });
  }
  const movements: readonly CreditMovement[] = moved.ok ? moved.value : [];

  const own = await deps.unitOfWork.run(
    market,
    async () =>
      ok({
        uses: await deps.history.couponUses(market, customer, take, after),
        origins: await deps.history.originsOf(
          market,
          customer,
          movements.flatMap(({ kind, id }) => (kind === 'given' ? [id] : [])),
        ),
      }),
    { readOnly: true },
  );
  if (!own.ok) return own;
  const { uses, origins } = own.value;

  const page = pageOf(
    [
      uses.map(({ id, at, orderId, discountMinor }): RewardEvent => ({
        id,
        kind: 'coupon-used',
        at,
        amountMinor: -discountMinor,
        orderId,
      })),
      movements.map(({ id, kind, at, amountMinor, orderId }): RewardEvent => {
        const origin = origins.get(id);
        const event = origin === undefined ? KIND_OF[kind] : (`credit-from-${origin}` as const);
        return {
          id,
          kind: event,
          at,
          amountMinor,
          orderId: OWN_ORDER.has(event) ? orderId : null,
        };
      }),
    ],
    limit as number,
  );
  return ok({
    currency: settings.currency,
    items: page.items,
    nextCursor: page.next === null ? null : encodeCursor(page.next),
  });
}
