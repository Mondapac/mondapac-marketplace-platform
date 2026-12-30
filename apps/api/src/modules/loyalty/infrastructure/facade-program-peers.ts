import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ChangeActorSource } from '../../../platform/audit/change-trail';
import type { IdentityFacade } from '../../identity';
import type { MembershipsFacade } from '../../memberships';
import type { ReportingKpiFacade } from '../../reporting';
import type { ProgramPeers } from '../application/ports/program-peers';

/** {@link ProgramPeers} on the facades of memberships, reporting and identity, with the admin's own context. */
export class FacadeProgramPeers implements ProgramPeers {
  readonly #logger = new Logger('LoyaltyProgramPeers');

  constructor(
    private readonly memberships: Pick<
      MembershipsFacade,
      'programChoices' | 'buyerPlanNames' | 'adminBuyerCounts'
    >,
    private readonly reporting: Pick<ReportingKpiFacade, 'marketplaceFinance'>,
    private readonly actors: ChangeActorSource,
    private readonly identity: Pick<IdentityFacade, 'settledPlatformAdmins'>,
  ) {}

  async plans(context: CallContext) {
    const programs = await this.memberships.programChoices(context);
    if (programs === null) return null;
    return programs
      .filter(({ audience }) => audience === 'buyer')
      .flatMap((program) =>
        program.plans.map(({ id, name, published }) => ({
          id: id as Id<'MembershipPlan'>,
          name,
          programName: program.name,
          published,
        })),
      );
  }

  /** The estimate is a help beside the cost check, so no failure of reporting stops the page. */
  async salesOfLastMonth(context: CallContext) {
    try {
      const read = await this.reporting.marketplaceFinance(context, { period: '30d' });
      // Never refreshed: a zero would be a guess.
      return read.ok && read.value.refreshedAt !== null ? read.value.current.gmvWithTax : null;
    } catch {
      return null;
    }
  }

  planNames(context: CallContext) {
    return this.memberships.buyerPlanNames(context);
  }

  /** The levels are a help beside the count of members, so a refusal or failure of memberships does not stop the card. */
  async memberLevels(context: CallContext, accountIds: readonly Id<'Account'>[]) {
    try {
      const read = await this.memberships.adminBuyerCounts(context, accountIds);
      return read.ok ? read.value : null;
    } catch (error) {
      this.#logger.warn({
        msg: 'loyalty.member-levels.read-failed',
        thrown: error instanceof Error ? error.constructor.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return null;
    }
  }

  /** Without names the history is still shown. */
  async adminNames(context: CallContext, accountIds: readonly Id<'Account'>[]) {
    if (accountIds.length === 0) return new Map<string, string>();
    try {
      const labels = await this.actors.labelsOf(context, accountIds);
      return new Map(
        [...labels].flatMap(([id, { displayName }]): [string, string][] =>
          displayName === null ? [] : [[id, displayName]],
        ),
      );
    } catch {
      return new Map<string, string>();
    }
  }

  async settledAdmins(context: CallContext) {
    const answer = await this.identity.settledPlatformAdmins(context);
    return answer.ok ? answer.value : null;
  }
}
