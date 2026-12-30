import { Logger } from '@nestjs/common';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { err, ok } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AccessState } from '../../domain/seller-status';
import { readBuyingGate, type BuyingGateDependencies } from '../buying-gate/read-buying-gate';
import type { UnregisteredSellersTopic } from '../ports/buying-gate';
import { stoppedByPayoutAccount } from '../payout-account/payout-account-gate';
import type { PayoutAccountPolicy } from '../ports/payout-account-cases';
import type { SellerAccessReader } from '../ports/seller-access-reader';
import type { SellerMarketPolicy } from '../ports/seller-market-policy';
import type { TermsAcceptancePolicy } from '../ports/terms-requests';
import { stoppedByTerms } from '../terms-request/terms-gate';
import type {
  ApprovedSellingFacts,
  SellingFactsRepository,
} from '../ports/selling-facts.repository';
import { parseSellerIds, type SellerIdsRefused } from '../summaries/read-seller-summaries';

export interface SellingEligibilityInput {
  readonly sellerIds: readonly string[];
  /**
   * `approved`: only that field is asked for, so the buying gate is not read and cannot fail the answer;
   * `eligible` is then false for everyone. For payouts and product work (ADR-0073 decision 3.2).
   */
  readonly only?: 'approved';
}

/** One answer per requested seller. No reason code leaves the facade (sellers design 7.2 row 6). */
export type SellingEligibilityAnswer = ReadonlyMap<
  Id<'Seller'>,
  {
    /** May sell now: `approved` and not closed for buying. The field to read. */
    readonly eligible: boolean;
    /** The same without the tax registration conditions (ADR-0073 decision 3.2), the Seller terms and the payout account. */
    readonly approved: boolean;
  }
>;

export type SellingEligibilityFailure = SellerIdsRefused;

/** The system pair's answer when a read fails: a retried delivery, never a false "no". */
export type SellingEligibilityUnavailable = { readonly code: 'sellers.unavailable' };

interface SellingEligibilityOptions {
  readonly faults?: 'unavailable';
  readonly only?: 'approved' | undefined;
}

export interface SellingEligibilityDependencies extends BuyingGateDependencies {
  readonly sellingFacts: SellingFactsRepository;
  readonly accessReader: SellerAccessReader;
  readonly policy: SellerMarketPolicy;
  readonly termsPolicy: TermsAcceptancePolicy;
  readonly payoutAccountPolicy: PayoutAccountPolicy;
}

/** The runtime's canonical IANA zone names; an alias, an offset or a wrong case fails closed. */
const IANA_ZONES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('timeZone'));

/**
 * The one condition of sellers design 7.2 row 2 on `sellers`' side, given identity's state. The
 * ServiceArea condition holds by construction: a revision is only created from a draft whose
 * address was in an onboarding-enabled area (`BusinessFileRevision.submit`), and approval binds
 * that revision. The identifier rule is the Market's **current** one (14.3 Q-M18); a Market with
 * no rule answers no.
 */
export function mayAnswerYes(
  access: AccessState | undefined,
  facts: ApprovedSellingFacts | undefined,
  identifierRequired: boolean | null,
): boolean {
  if (access !== 'approved' || facts === undefined || identifierRequired === null) return false;
  if (identifierRequired && !facts.hasIdentifier) return false;
  if (!IANA_ZONES.has(facts.operatingTimezone)) return false;
  return !facts.openClaimConflict;
}

const logger = new Logger('SellingEligibility');

/** Names the fault and the Market, never a seller or a reason. */
function logGateFault(
  context: CallContext,
  what: 'read-failed' | 'topic-failed' | 'terms-rule-failed' | 'payout-account-rule-failed',
  error: unknown,
): void {
  logger.error({
    msg: `sellers.buying-gate.${what}`,
    error: error instanceof Error ? error.name : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/** The adviser's topic, "not open" when it cannot be read (ADR-0073 decision 4.3). */
const topicOrClosed = (
  deps: Pick<SellingEligibilityDependencies, 'unregisteredTopic'>,
): UnregisteredSellersTopic => ({
  isOpen: async (context) => {
    try {
      return await deps.unregisteredTopic.isOpen(context);
    } catch (error) {
      logGateFault(context, 'topic-failed', error);
      return false;
    }
  },
});

/**
 * The may-sell contract (sellers design 7.2), the one query function behind both use cases of the
 * pair. The actor is not a parameter, so the answer is the same for every caller. Order (row 3):
 * `sellers`' own rows in one read-only unit, then `identity.sellerAccessOf` outside any unit, only
 * for the ids `sellers` would allow. Fails closed (row 4): an unknown id, another Market's seller,
 * a read error or an `identity` refusal is `eligible: false`; nothing is cached; no register call
 * (row 5); no reason code leaves (row 6). `sellers`' conditions only narrow identity's yes (row 7).
 * With `faults: 'unavailable'` (the system pair only) a failed read, policy or `identity` call is
 * `sellers.unavailable` instead, so an event handler or job retries rather than acting on a "no"
 * it never got (seller operations P-D: search would otherwise drop sellers who may sell).
 *
 * All of that is `approved`. `eligible` also needs the buying gate to be open (ADR-0073 decision 3),
 * in a Market that enforces it: read last, in a unit of its own, for approved sellers only. When that
 * read fails a request actor gets `eligible: false` and keeps `approved`. When only the adviser's
 * topic cannot be read, a request actor gets "not open", so registered sellers go on selling (decision
 * 4.3). Both are logged: they would otherwise look like shops that closed. When the rule itself cannot be
 * read, a request actor gets the last good answer (the policy logs it).
 *
 * Whether or not that gate is enforced, a seller that did not accept a new version of the Seller terms
 * in time is not `eligible` while the rule `seller-terms-acceptance` stops sales. When that rule cannot
 * be read, a request actor goes on as if it does not stop them: a fault never stops a shop. The same
 * goes for a seller without a payout account and the rule `seller-payout-account`.
 */
export async function sellingEligibilityFor(
  deps: SellingEligibilityDependencies,
  context: CallContext,
  sellerIds: readonly string[],
  options?: Omit<SellingEligibilityOptions, 'faults'>,
): Promise<Result<SellingEligibilityAnswer, SellingEligibilityFailure>>;
export async function sellingEligibilityFor(
  deps: SellingEligibilityDependencies,
  context: CallContext,
  sellerIds: readonly string[],
  options: SellingEligibilityOptions & { readonly faults: 'unavailable' },
): Promise<
  Result<SellingEligibilityAnswer, SellingEligibilityFailure | SellingEligibilityUnavailable>
>;
export async function sellingEligibilityFor(
  deps: SellingEligibilityDependencies,
  context: CallContext,
  sellerIds: readonly string[],
  options?: SellingEligibilityOptions,
): Promise<
  Result<SellingEligibilityAnswer, SellingEligibilityFailure | SellingEligibilityUnavailable>
> {
  const ids = parseSellerIds(sellerIds);
  if (!ids.ok) return ids;
  const distinct = [...ids.value];
  const answer = (
    approved: ReadonlySet<Id<'Seller'>>,
    eligible: ReadonlySet<Id<'Seller'>> = approved,
  ): SellingEligibilityAnswer =>
    new Map(
      distinct.map((sellerId) => {
        const isApproved = approved.has(sellerId);
        return [
          sellerId,
          { eligible: isApproved && eligible.has(sellerId), approved: isApproved },
        ] as const;
      }),
    );
  if (distinct.length === 0) return ok(answer(new Set()));
  const { market } = context;
  const retries = options?.faults === 'unavailable';
  const fault = () =>
    !retries ? ok(answer(new Set())) : err({ code: 'sellers.unavailable' as const });

  let identifierRequired: boolean | null = null;
  try {
    identifierRequired = deps.policy.businessIdentifier(market)?.required ?? null;
  } catch {
    return fault();
  }
  if (identifierRequired === null) return ok(answer(new Set()));

  let facts: ReadonlyMap<Id<'Seller'>, ApprovedSellingFacts>;
  try {
    const read = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.sellingFacts.approvedSellingFacts(market, distinct)),
      { readOnly: true },
    );
    if (!read.ok) return fault();
    facts = read.value;
  } catch {
    return fault();
  }
  const candidates = distinct.filter((sellerId) =>
    mayAnswerYes('approved', facts.get(sellerId), identifierRequired),
  );
  if (candidates.length === 0) return ok(answer(new Set()));

  let access: ReadonlyMap<Id<'Seller'>, AccessState>;
  try {
    access = await deps.accessReader.accessOfMany(context, candidates);
  } catch {
    return fault();
  }
  const approved = candidates.filter((sellerId) =>
    mayAnswerYes(access.get(sellerId), facts.get(sellerId), identifierRequired),
  );
  if (options?.only === 'approved') return ok(answer(new Set(approved), new Set()));
  const approvedFacts = new Map(approved.map((sellerId) => [sellerId, facts.get(sellerId)!]));
  let stopped: ReadonlySet<Id<'Seller'>> = new Set();
  try {
    stopped = await stoppedByTerms(deps.termsPolicy, context, approvedFacts, deps.clock.now());
  } catch (error) {
    logGateFault(context, 'terms-rule-failed', error);
    if (retries) return err({ code: 'sellers.unavailable' });
  }
  let unpayable: ReadonlySet<Id<'Seller'>> = new Set();
  try {
    unpayable = await stoppedByPayoutAccount(
      deps.payoutAccountPolicy,
      context,
      approvedFacts,
      deps.clock.now(),
    );
  } catch (error) {
    logGateFault(context, 'payout-account-rule-failed', error);
    if (retries) return err({ code: 'sellers.unavailable' });
  }
  const accepted = approved.filter(
    (sellerId) => !stopped.has(sellerId) && !unpayable.has(sellerId),
  );
  try {
    const rule = await deps.buyingGatePolicy.read(context);
    // A guess is good enough for one request, not for an answer a job acts on.
    if (retries && !rule.fresh) return fault();
    if (!rule.enforced) {
      return ok(answer(new Set(approved), new Set(accepted)));
    }
    const gate = await readBuyingGate(
      !retries ? { ...deps, unregisteredTopic: topicOrClosed(deps) } : deps,
      context,
      accepted,
      rule,
    );
    const open = accepted.filter((sellerId) => gate.get(sellerId)?.reason === null);
    return ok(answer(new Set(approved), new Set(open)));
  } catch (error) {
    logGateFault(context, 'read-failed', error);
    return !retries
      ? ok(answer(new Set(approved), new Set()))
      : err({ code: 'sellers.unavailable' });
  }
}

/** `sellingEligibility` for request actors: rule `anonymous`; its pair is the `system` case. */
export class SellingEligibility extends UseCase<
  SellingEligibilityInput,
  SellingEligibilityAnswer,
  SellingEligibilityFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.selling-eligibility',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellingEligibilityDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SellingEligibilityInput,
  ): Promise<Result<SellingEligibilityAnswer, SellingEligibilityFailure>> {
    return sellingEligibilityFor(this.deps, context, input.sellerIds, { only: input.only });
  }
}
