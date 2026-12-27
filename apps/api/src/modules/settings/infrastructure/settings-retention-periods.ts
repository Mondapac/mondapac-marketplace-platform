import { Logger } from '@nestjs/common';
import { err, ok, type CallContext } from '@mondapac/shared-kernel';
import type {
  RetentionPeriods,
  RetentionRule,
  RetentionValues,
} from '../../../platform/retention/retention-periods';
import type { ReadLawRuleSystem } from '../application/use-cases/read-law-rule-system.use-case';
import type { ReadLawRule } from '../application/use-cases/read-law-rule.use-case';
import type { RetentionRuleValues } from '../domain/law-rules';
import type { ReadRetentionRule } from '../application/use-cases/read-retention-rule.use-case';

/** The rules of the registry and what the port promises are the same: a change of one alone does not compile. */
type Same<A, B> = [A, B] extends [B, A] ? true : never;
const PORT_AND_REGISTRY_AGREE: Same<RetentionValues, RetentionRuleValues> = true;
void PORT_AND_REGISTRY_AGREE;

/**
 * {@link RetentionPeriods} from the law and tax rules (ADR-0076). It takes the three reads and not the
 * facade: `identity` asks it, and the facade is built from identity.
 */
export class SettingsRetentionPeriods implements RetentionPeriods {
  readonly #logger = new Logger(SettingsRetentionPeriods.name);

  constructor(
    private readonly reads: {
      readonly toDelete: Pick<ReadRetentionRule, 'execute'>;
      readonly inForce: Pick<ReadLawRule, 'execute'>;
      readonly inForceSystem: Pick<ReadLawRuleSystem, 'execute'>;
    },
  ) {}

  async toDeleteBy<R extends RetentionRule>(
    context: CallContext,
    rule: R,
  ): Promise<RetentionValues[R] | null> {
    let error: string;
    try {
      const read = await this.reads.toDelete.execute(context, rule);
      // Checked against the rule's own fields when it was read.
      if (read.ok) return (read.value.inForce?.values as RetentionValues[R] | undefined) ?? null;
      error = read.error.code;
    } catch (thrown) {
      error = thrown instanceof Error ? thrown.name : 'unknown';
    }
    // Nothing is deleted: an operator has to see that the clean-up stands still.
    this.#unreadable(context, rule, error);
    return null;
  }

  async mustKeep(context: CallContext, rule: RetentionRule): Promise<boolean> {
    let error: string;
    try {
      const read = await this.reads.toDelete.execute(context, rule);
      if (read.ok) return read.value.held;
      error = read.error.code;
    } catch (thrown) {
      error = thrown instanceof Error ? thrown.name : 'unknown';
    }
    this.#unreadable(context, rule, error);
    return true;
  }

  async inForce<R extends RetentionRule>(context: CallContext, rule: R) {
    let error: string;
    try {
      const read =
        context.actor.kind === 'system'
          ? await this.reads.inForceSystem.execute(context, rule)
          : await this.reads.inForce.execute(context, rule);
      if (read.ok) return ok((read.value?.values as RetentionValues[R] | undefined) ?? null);
      error = read.error.code;
    } catch (thrown) {
      error = thrown instanceof Error ? thrown.name : 'unknown';
    }
    this.#unreadable(context, rule, error);
    return err({ code: 'access.unavailable' as const });
  }

  #unreadable({ market, correlationId }: CallContext, rule: RetentionRule, error: string): void {
    this.#logger.error({
      ...{ msg: 'settings.retention-rule-unreadable', rule, error },
      ...{ marketId: market.marketId, correlationId },
    });
  }
}
