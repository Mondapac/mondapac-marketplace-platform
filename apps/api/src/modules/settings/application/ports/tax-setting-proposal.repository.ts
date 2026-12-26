import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';

/** A value for a tax control that waits for its two-step code (ADR-0073 decision 10.1). */
export interface TaxSettingProposal {
  readonly id: Id<'TaxSettingProposal'>;
  readonly code: string;
  readonly value: string;
  /** The setting's version it was made on. */
  readonly seenVersion: number;
  readonly reason: string;
  readonly proposedAt: Temporal.Instant;
  readonly proposedBy: Id<'Account'>;
}

/** `settings.tax_setting_proposals`; every method runs in the open unit and in one Market. */
export interface TaxSettingProposalRepository {
  open(market: MarketContext): Promise<readonly TaxSettingProposal[]>;
  add(market: MarketContext, proposal: TaxSettingProposal): Promise<void>;
  /** Closes an open proposal; false when it is not open any more. */
  close(
    market: MarketContext,
    id: Id<'TaxSettingProposal'>,
    end: {
      readonly state: 'applied' | 'withdrawn' | 'replaced';
      readonly at: Temporal.Instant;
      readonly by: Id<'Account'>;
    },
  ): Promise<boolean>;
}

export const TAX_SETTING_PROPOSAL_REPOSITORY = Symbol('TAX_SETTING_PROPOSAL_REPOSITORY');
