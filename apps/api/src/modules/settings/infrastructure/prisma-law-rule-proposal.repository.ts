import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SettingsLawRuleProposal } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  LawRuleProposal,
  LawRuleProposalRepository,
  LawRuleProposedChange,
  OpenLawRuleProposal,
} from '../application/ports/law-rule-proposal.repository';
import { isLawRule, lawRuleValues, type LawRule } from '../domain/law-rules';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** Null for a row this release cannot read; the CHECK holds which columns a kind has. */
function changeOf(rule: LawRule, row: SettingsLawRuleProposal): LawRuleProposedChange | null {
  if (row.kind === 'cancel' && row.versionId !== null) {
    return { kind: 'cancel', versionId: row.versionId as Id<'LawRuleVersion'> };
  }
  if (row.kind === 'release' && row.holdSeq !== null) return { kind: 'release', seq: row.holdSeq };
  const values = row.kind === 'schedule' ? lawRuleValues(rule, row.values) : null;
  if (values === null) return null;
  return {
    kind: 'schedule',
    values,
    startsOn: row.startsOn === null ? null : row.startsOn.toISOString().slice(0, 10),
    followsId: row.followsId as Id<'LawRuleVersion'> | null,
  };
}

/** Null: a rule this release does not have. */
function proposalOf(row: SettingsLawRuleProposal): OpenLawRuleProposal | null {
  const { rule } = row;
  if (!isLawRule(rule)) return null;
  return {
    id: row.id as Id<'LawRuleProposal'>,
    rule,
    change: changeOf(rule, row),
    reason: row.reason,
    proposedAt: Temporal.Instant.fromEpochMilliseconds(row.proposedAt.getTime()),
    proposedBy: row.proposedBy as Id<'Account'>,
  };
}

/** {@link LawRuleProposalRepository} on `settings.law_rule_proposals`, scoped by `marketId`. */
export class PrismaLawRuleProposalRepository implements LawRuleProposalRepository {
  constructor(private readonly prisma: PrismaService) {}

  async open(market: MarketContext): Promise<readonly OpenLawRuleProposal[]> {
    const rows = await this.prisma.tx(market).settingsLawRuleProposal.findMany({
      where: { marketId: market.marketId, state: 'open' },
      orderBy: { proposedAt: 'asc' },
    });
    return rows.map(proposalOf).filter((proposal) => proposal !== null);
  }

  async add(market: MarketContext, proposal: LawRuleProposal): Promise<void> {
    const { change } = proposal;
    await this.prisma.tx(market).settingsLawRuleProposal.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: proposal.id,
        rule: proposal.rule,
        kind: change.kind,
        ...(change.kind === 'schedule'
          ? {
              values: change.values,
              startsOn: change.startsOn === null ? null : new Date(`${change.startsOn}T00:00:00Z`),
              followsId: change.followsId,
            }
          : {}),
        versionId: change.kind === 'cancel' ? change.versionId : null,
        holdSeq: change.kind === 'release' ? change.seq : null,
        reason: proposal.reason,
        proposedAt: toDate(proposal.proposedAt),
        proposedBy: proposal.proposedBy,
        state: 'open',
      },
    });
  }

  async close(
    market: MarketContext,
    id: Id<'LawRuleProposal'>,
    end: Parameters<LawRuleProposalRepository['close']>[2],
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).settingsLawRuleProposal.updateMany({
      where: { marketId: market.marketId, id, state: 'open' },
      data: { state: end.state, closedAt: toDate(end.at), closedBy: end.by },
    });
    return count === 1;
  }
}
