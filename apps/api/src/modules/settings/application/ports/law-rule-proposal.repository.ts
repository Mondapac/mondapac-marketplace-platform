import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { AnyLawRuleValues, LawRule } from '../../domain/law-rules';

/** What another admin approves: the input of the decision, as the first admin gave it. */
export type LawRuleProposedChange =
  | {
      readonly kind: 'schedule';
      readonly values: AnyLawRuleValues;
      /** A day in the Market's zone; null: as soon as it is approved. */
      readonly startsOn: string | null;
      /** The change it was made on; null: the Market's configuration. */
      readonly followsId: Id<'LawRuleVersion'> | null;
    }
  | { readonly kind: 'cancel'; readonly versionId: Id<'LawRuleVersion'> }
  /** The end of a legal hold; `seq`: the last decision it was made on. */
  | { readonly kind: 'release'; readonly seq: number };

/** A change of a law and tax rule that waits for a second admin (ADR-0073 decision 10.2, ADR-0076). */
export interface LawRuleProposal {
  readonly id: Id<'LawRuleProposal'>;
  readonly rule: LawRule;
  readonly change: LawRuleProposedChange;
  readonly reason: string;
  readonly proposedAt: Temporal.Instant;
  readonly proposedBy: Id<'Account'>;
}

/** One that waits; `change` null: this release cannot read it, so it can only be withdrawn. */
export type OpenLawRuleProposal = Omit<LawRuleProposal, 'change'> & {
  readonly change: LawRuleProposedChange | null;
};

/** `settings.law_rule_proposals`; every method runs in the open unit and in one Market. */
export interface LawRuleProposalRepository {
  /** At most one of each rule. */
  open(market: MarketContext): Promise<readonly OpenLawRuleProposal[]>;
  add(market: MarketContext, proposal: LawRuleProposal): Promise<void>;
  /** Closes an open proposal; false when it is not open any more. */
  close(
    market: MarketContext,
    id: Id<'LawRuleProposal'>,
    end: {
      readonly state: 'applied' | 'withdrawn';
      readonly at: Temporal.Instant;
      readonly by: Id<'Account'>;
    },
  ): Promise<boolean>;
}

export const LAW_RULE_PROPOSAL_REPOSITORY = Symbol('LAW_RULE_PROPOSAL_REPOSITORY');
