import { err, ok, parseId, spansOn, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, OnOffStep, Result, TimeSpan } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AccessDecisionKind } from '../../domain/access-decision';
import type { AccessDecisionRepository } from '../ports/access-decision.repository';
import type { SellerAccessRepository } from '../ports/seller-access.repository';
import { MAX_SELLER_IDS, type SellerAccessOfFailure } from './read-seller-access';

export interface SellerApprovedSpansInput {
  readonly sellerIds: readonly string[];
  readonly from: Temporal.Instant;
}

export type SellerApprovedSpansMap = ReadonlyMap<Id<'Seller'>, readonly TimeSpan[]>;

export interface SellerApprovedSpansDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerAccess: SellerAccessRepository;
  readonly decisions: AccessDecisionRepository;
}

const APPROVING: ReadonlySet<AccessDecisionKind> = new Set(['approved', 'reinstated']);

const refused = (path: string, code: string) =>
  err<SellerAccessOfFailure>({ code: 'validation.failed', fields: [{ path, code }] });

/**
 * The read behind `sellerApprovedSpansOf`, shared by its two use cases: the time from `from` on in
 * which each seller's access was `approved`, from its decisions and its present state, in one
 * read-only unit. The present state has the last word. Only registered sellers of the Market are
 * answered, as in {@link readSellerAccess}; a failed read throws.
 */
export async function readApprovedSpans(
  deps: SellerApprovedSpansDependencies,
  context: CallContext,
  input: SellerApprovedSpansInput,
): Promise<Result<SellerApprovedSpansMap, SellerAccessOfFailure>> {
  const raw = input as Partial<SellerApprovedSpansInput> | null;
  if (!Array.isArray(raw?.sellerIds) || raw.sellerIds.length > MAX_SELLER_IDS) {
    return refused('sellerIds', 'length');
  }
  const ids = new Set<Id<'Seller'>>();
  for (const value of raw.sellerIds as readonly unknown[]) {
    const parsed = typeof value === 'string' ? parseId<'Seller'>(value) : null;
    if (parsed === null || !parsed.ok) return refused('sellerIds', 'format');
    ids.add(parsed.value);
  }
  const from: unknown = raw.from;
  if (!(from instanceof Temporal.Instant)) return refused('from', 'type');
  if (ids.size === 0) return ok(new Map());
  const { market } = context;
  const read = await deps.unitOfWork.run<SellerApprovedSpansMap, never>(
    market,
    async () => {
      const registered = await deps.sellerAccess.findRegistered(market, [...ids]);
      const steps = new Map<Id<'Seller'>, OnOffStep[]>(
        registered.map(({ state }) => [state.sellerId, []]),
      );
      for (const { sellerId, decision, decidedAt } of await deps.decisions.stepsOf(market, [
        ...steps.keys(),
      ])) {
        const own = steps.get(sellerId);
        // An automatic approval leaves no decision, and only an approved seller is suspended.
        if (own?.length === 0 && decision === 'suspended') own.push({ at: from, on: true });
        own?.push({ at: decidedAt, on: APPROVING.has(decision) });
      }
      return ok(
        new Map(
          registered.map(({ state: { sellerId, state, stateChangedAt } }) => [
            sellerId,
            spansOn(
              [...steps.get(sellerId)!, { at: stateChangedAt, on: state === 'approved' }],
              from,
            ),
          ]),
        ),
      );
    },
    { readOnly: true },
  );
  if (!read.ok) throw new Error('identity.seller-approved-spans: the read failed');
  return read;
}
