import { Logger } from '@nestjs/common';
import { err, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { mapStandingOf, type SellerMapSeller } from '../domain/seller-map';
import {
  identityReadFailure,
  SellerAccountAccessRefused,
  type SellerAccessNow,
} from './ports/seller-account-directory';
import type { SellerMapReader, SellerMapRevision } from './ports/seller-map.reader';

/**
 * Every seller of the Market that is on the seller map, from `identity`'s access states and this
 * module's revisions. Runs in the caller's unit. A seller `identity` does not know is left out. With
 * `only.postcode`, the sellers of that postcode.
 */
export async function readMapSellers(
  reader: SellerMapReader,
  context: CallContext,
  access: ReadonlyMap<Id<'Seller'>, SellerAccessNow>,
  activityId: Id<'BusinessActivity'> | null,
  only: { readonly postcode?: string } = {},
): Promise<SellerMapSeller[]> {
  const { market } = context;
  // One after the other: the caller's unit may be a transaction, which is one connection.
  const revisions = await reader.revisions(market, only.postcode);
  const carriers = activityId === null ? null : await reader.sellersInActivity(market, activityId);
  const approved = new Map<Id<'Seller'>, SellerMapRevision>();
  const submitted = new Map<Id<'Seller'>, SellerMapRevision>();
  for (const revision of revisions) {
    (revision.status === 'approved' ? approved : submitted).set(revision.sellerId, revision);
  }
  return [...access].flatMap(([sellerId, { state, since }]): SellerMapSeller[] => {
    const waiting = submitted.get(sellerId);
    const standing = mapStandingOf({
      access: state,
      hasPendingOnboardingRevision: waiting !== undefined,
    });
    if (standing === null) return [];
    const placed: { readonly since: Temporal.Instant; readonly postcode: string | null } =
      standing === 'waiting' && waiting !== undefined
        ? { since: waiting.submittedAt, postcode: waiting.operatingPostcode }
        : { since, postcode: approved.get(sellerId)?.operatingPostcode ?? null };
    if (only.postcode !== undefined && placed.postcode !== only.postcode) return [];
    return [
      { sellerId, standing, ...placed, inActivity: carriers === null || carriers.has(sellerId) },
    ];
  });
}

/** An activity filter that is not a well-formed id is refused, never read as "every activity". */
export function parseActivityFilter(value: unknown): Id<'BusinessActivity'> | null | undefined {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === 'string' ? parseId<'BusinessActivity'>(value) : null;
  return parsed?.ok === true ? parsed.value : undefined;
}

/** Whether `postcode` is one of this Market's, as stored: capital letters and digits, no space. */
export function isMapPostcode(
  postcode: unknown,
  { postcodePattern }: { readonly postcodePattern: string },
): postcode is string {
  return (
    typeof postcode === 'string' &&
    /^[A-Z0-9]{1,10}$/u.test(postcode) &&
    new RegExp(postcodePattern, 'u').test(postcode)
  );
}

const logger = new Logger('SellerMap');

/** A refusal by `identity` is 403, anything else 503. Logs the error's class: never a postcode. */
export function sellerMapFailed(
  context: CallContext,
  read: string,
  error: unknown,
): Result<never, { readonly code: 'access.denied' } | { readonly code: 'sellers.unavailable' }> {
  if (!(error instanceof SellerAccountAccessRefused)) {
    logger.error({
      msg: `${read}.read-failed`,
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
  return err(identityReadFailure(error));
}
