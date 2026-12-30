import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { BuyingGatePolicy, BuyingGateSwitch } from '../application/ports/buying-gate';

/** Before the rule was ever read: an unsettled seller stays closed, a settled one stays open. */
const SAFE = { enforced: true, differenceCloses: false } as const;

/**
 * {@link BuyingGatePolicy} on the law and tax rule `buying-gate` (ADR-0076). Each process keeps the last
 * good answer of a Market for the moment the rule cannot be read.
 */
export class FacadeBuyingGatePolicy implements BuyingGatePolicy {
  readonly #logger = new Logger('BuyingGatePolicy');
  readonly #lastGood = new Map<string, Omit<BuyingGateSwitch, 'fresh'>>();

  constructor(private readonly settings: Pick<SettingsFacade, 'lawRule'>) {}

  async read(context: CallContext): Promise<BuyingGateSwitch> {
    const { marketId } = context.market;
    // Every Market has this rule, so "no such rule" is a fault as well.
    const values = await this.settings.lawRule(context, 'buying-gate').then(
      (rule) => (rule.ok ? (rule.value?.values ?? null) : null),
      () => null,
    );
    if (values === null) {
      this.#logger.error({
        msg: 'sellers.buying-gate.rule-unreadable',
        lastGood: this.#lastGood.has(marketId),
        marketId,
        correlationId: context.correlationId,
      });
      return { ...(this.#lastGood.get(marketId) ?? SAFE), fresh: false };
    }
    const read = {
      enforced: values.gate === 'on',
      differenceCloses: values.difference === 'close',
    };
    this.#lastGood.set(marketId, read);
    return { ...read, fresh: true };
  }
}
