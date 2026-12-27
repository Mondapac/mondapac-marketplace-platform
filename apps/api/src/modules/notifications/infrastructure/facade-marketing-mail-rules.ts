import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { SettingsFacade } from '../../settings';
import type { MarketingMailRules } from '../application/ports/marketing-mail-rules';
import type { MarketingMailLimits } from '../domain/marketing-mail-limits';

const clockTime = (minutes: number): string =>
  new Temporal.PlainTime(Math.floor(minutes / 60), minutes % 60).toString({
    smallestUnit: 'minute',
  });

/** {@link MarketingMailRules} on the law and tax rule `marketing-mail` (ADR-0076). */
export class FacadeMarketingMailRules implements MarketingMailRules {
  readonly #logger = new Logger(FacadeMarketingMailRules.name);

  constructor(private readonly settings: Pick<SettingsFacade, 'lawRule'>) {}

  async inForce(context: CallContext): Promise<MarketingMailLimits | null> {
    const rule = await this.settings.lawRule(context, 'marketing-mail');
    if (!rule.ok) {
      this.#logger.warn({
        msg: 'notifications.marketing-mail-rules.unavailable',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return null;
    }
    if (rule.value === null) return null;
    const { maxMessages, perDays, quietFrom, quietUntil } = rule.value.values;
    return {
      perWindow: maxMessages,
      windowDays: perDays,
      quiet: { from: clockTime(quietFrom), until: clockTime(quietUntil) },
    };
  }
}
