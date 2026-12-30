import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { AGENTS_SAFE_SETTINGS } from '../application/use-cases/read-agents-settings.use-case';
import type { ReadAgentsSettings } from '../application/use-cases/read-agents-settings.use-case';
import type { ReadAgentsSettingsSystem } from '../application/use-cases/read-agents-settings-system.use-case';
import type { ReadAiDescriptionWriter } from '../application/use-cases/read-ai-description-writer.use-case';
import type { ReadCartMode } from '../application/use-cases/read-cart-mode.use-case';
import type { ReadOfferQueueBacklogLimits } from '../application/use-cases/read-offer-queue-backlog-limits.use-case';
import type { ReadMonthlyRevenueTarget } from '../application/use-cases/read-monthly-revenue-target.use-case';
import {
  SAFE_OFFER_REVIEW_POLICY,
  type ReadOfferReviewPolicy,
} from '../application/use-cases/read-offer-review-policy.use-case';
import type { ReadOrderAcceptance } from '../application/use-cases/read-order-acceptance.use-case';
import type { ReadPublicOrderAcceptance } from '../application/use-cases/read-public-order-acceptance.use-case';
import type { ReadReviewsSettings } from '../application/use-cases/read-reviews-settings.use-case';
import type { ReadReviewsSettingsSystem } from '../application/use-cases/read-reviews-settings-system.use-case';
import type { ReadReviewsBlockedWords } from '../application/use-cases/read-reviews-blocked-words.use-case';
import {
  FOOD_DATA_SAFE_SETTINGS,
  type ReadFoodDataSettings,
} from '../application/use-cases/read-food-data-settings.use-case';
import type { ReadFoodDataSettingsSystem } from '../application/use-cases/read-food-data-settings-system.use-case';
import {
  ORDER_ALERTS_SAFE,
  type ReadOrderAlerts,
} from '../application/use-cases/read-order-alerts.use-case';
import type { ReadOrderAlertsSystem } from '../application/use-cases/read-order-alerts-system.use-case';
import {
  SIGN_IN_METHODS_SAFE,
  type ReadSignInMethods,
} from '../application/use-cases/read-sign-in-methods.use-case';
import type { ReadSellerAnswerDays } from '../application/use-cases/read-seller-answer-days.use-case';
import type { ReadTaxDifferenceDays } from '../application/use-cases/read-tax-difference-days.use-case';
import type { ReadTaxDifferenceDaysSystem } from '../application/use-cases/read-tax-difference-days-system.use-case';
import type { ReadTaxReportPeriod } from '../application/use-cases/read-tax-report-period.use-case';
import type { ReadTaxSecondAdmin } from '../application/use-cases/read-tax-second-admin.use-case';
import type { ReadStoreHoursLimits } from '../application/use-cases/read-store-hours-limits.use-case';
import type { ReadInvoiceIssuer } from '../application/use-cases/read-invoice-issuer.use-case';
import type { ReadSellerRemindersSystem } from '../application/use-cases/read-seller-reminders-system.use-case';
import type { ReadLawRule } from '../application/use-cases/read-law-rule.use-case';
import type { ReadLawRuleSystem } from '../application/use-cases/read-law-rule-system.use-case';
import type { ReadLawRuleTimeline } from '../application/use-cases/read-law-rule-timeline.use-case';
import type { LawRuleAnswer, LawRuleSince, SettingsFacade } from '../contracts/settings.facade';
import type { LawRule, LawRuleValues } from '../domain/law-rules';

const logger = new Logger('SettingsFacade');

/** The reader then does nothing the rule would have to allow: somebody has to hear of it. */
const ruleUnavailable = ({ market, correlationId }: CallContext, rule: LawRule, error: unknown) =>
  logger.error({
    ...{ msg: 'settings.law-rule-unavailable', rule, marketId: market.marketId, correlationId },
    error: error instanceof Error ? error.name : 'unknown',
  });

/** {@link SettingsFacade} on the settings use cases; a refusal or a throw is off (or
 * `multi-store` for the Cart mode). */
export class SettingsFacadeImplementation implements SettingsFacade {
  constructor(
    private readonly readAiDescriptionWriter: ReadAiDescriptionWriter,
    private readonly readCartMode: ReadCartMode,
    private readonly readMonthlyRevenueTarget: ReadMonthlyRevenueTarget,
    private readonly readOfferReviewPolicy?: ReadOfferReviewPolicy,
    private readonly readBacklogLimits?: ReadOfferQueueBacklogLimits,
    private readonly readOrderAcceptance?: ReadOrderAcceptance,
    private readonly readPublicOrderAcceptance?: ReadPublicOrderAcceptance,
    private readonly readReviewsSettings?: ReadReviewsSettings,
    private readonly readReviewsSettingsSystem?: ReadReviewsSettingsSystem,
    private readonly readReviewsBlockedWords?: ReadReviewsBlockedWords,
    private readonly readAgentsSettings?: ReadAgentsSettings,
    private readonly readAgentsSettingsSystem?: ReadAgentsSettingsSystem,
    private readonly readFoodDataSettings?: ReadFoodDataSettings,
    private readonly readFoodDataSettingsSystem?: ReadFoodDataSettingsSystem,
    private readonly readOrderAlerts?: ReadOrderAlerts,
    private readonly readOrderAlertsSystem?: ReadOrderAlertsSystem,
    private readonly readStoreHoursLimits?: ReadStoreHoursLimits,
    private readonly readSignInMethods?: ReadSignInMethods,
    private readonly readSellerAnswerDays?: ReadSellerAnswerDays,
    private readonly readTax?: {
      readonly days: ReadTaxDifferenceDays;
      readonly daysSystem: ReadTaxDifferenceDaysSystem;
      readonly reportPeriod: ReadTaxReportPeriod;
      readonly secondAdmin: ReadTaxSecondAdmin;
      readonly lawRule: ReadLawRule;
      readonly lawRuleSystem: ReadLawRuleSystem;
      readonly invoiceIssuer: ReadInvoiceIssuer;
      readonly lawRuleTimeline: ReadLawRuleTimeline;
      readonly sellerReminders: ReadSellerRemindersSystem;
    },
  ) {}

  async lawRule<R extends LawRule>(context: CallContext, rule: R) {
    try {
      const answer =
        context.actor.kind === 'system'
          ? await this.readTax?.lawRuleSystem.execute(context, rule)
          : await this.readTax?.lawRule.execute(context, rule);
      if (answer?.ok) {
        const { value } = answer;
        if (value === null) return ok(null);
        // Checked against the rule's own fields when it was read.
        const values = value.values as unknown as LawRuleValues[R];
        return ok<LawRuleAnswer<R>>({ values, versionId: value.versionId });
      }
    } catch (error) {
      ruleUnavailable(context, rule, error);
    }
    return err({ code: 'access.unavailable' as const });
  }

  async lawRuleTimeline<R extends LawRule>(context: CallContext, rule: R) {
    try {
      const answer = await this.readTax?.lawRuleTimeline.execute(context, rule);
      // Checked against the rule's own fields when they were read.
      if (answer?.ok) return ok(answer.value as unknown as readonly LawRuleSince<R>[]);
    } catch (error) {
      ruleUnavailable(context, rule, error);
    }
    return err({ code: 'access.unavailable' as const });
  }

  async invoiceIssuer(context: CallContext) {
    try {
      const answer = await this.readTax?.invoiceIssuer.execute(context, {});
      if (answer?.ok) return ok(answer.value);
    } catch (error) {
      logger.error({
        ...{ msg: 'settings.invoice-issuer-unavailable', marketId: context.market.marketId },
        error: error instanceof Error ? error.name : 'unknown',
        correlationId: context.correlationId,
      });
    }
    return err({ code: 'access.unavailable' as const });
  }

  async taxDifferenceDays(context: CallContext) {
    try {
      // The gate admits the system actor under `system` rules only: a job reads its own twin.
      const answer =
        context.actor.kind === 'system'
          ? await this.readTax?.daysSystem.execute(context, {})
          : await this.readTax?.days.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // The safe value below.
    }
    return 0;
  }

  async taxReportPeriod(context: CallContext) {
    try {
      const answer = await this.readTax?.reportPeriod.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // The default below.
    }
    return 'quarter' as const;
  }

  async taxSecondAdmin(context: CallContext) {
    try {
      const answer = await this.readTax?.secondAdmin.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // Required, and nobody counts, below.
    }
    return { required: true, admins: [] };
  }

  async sellerAnswerDays(context: CallContext) {
    try {
      const answer = await this.readSellerAnswerDays?.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // Null below.
    }
    return null;
  }

  async sellerApplicationReminders(context: CallContext) {
    try {
      const answer = await this.readTax?.sellerReminders.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // Off below: nobody is mailed on a guess.
    }
    return false;
  }

  async signInMethods(context: CallContext) {
    try {
      const answer = await this.readSignInMethods?.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // Every provider off below.
    }
    return SIGN_IN_METHODS_SAFE;
  }

  async storeHoursLimits(context: CallContext) {
    try {
      const answer = await this.readStoreHoursLimits?.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // Null below.
    }
    return null;
  }

  async orderAlerts(context: CallContext) {
    try {
      // The gate admits the system actor under `system` rules only: a job reads its own twin.
      const answer =
        context.actor.kind === 'system'
          ? await this.readOrderAlertsSystem?.execute(context, {})
          : await this.readOrderAlerts?.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // The launch settings below.
    }
    return ORDER_ALERTS_SAFE;
  }

  async foodDataSettings(context: CallContext) {
    try {
      // The gate admits the system actor under `system` rules only: a job reads its own twin.
      const answer =
        context.actor.kind === 'system'
          ? await this.readFoodDataSettingsSystem?.execute(context, {})
          : await this.readFoodDataSettings?.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // The safe values below.
    }
    return FOOD_DATA_SAFE_SETTINGS;
  }

  async agentsSettings(context: CallContext) {
    try {
      // The gate admits the system actor under `system` rules only: a job reads its own twin.
      const answer =
        context.actor.kind === 'system'
          ? await this.readAgentsSettingsSystem?.execute(context, {})
          : await this.readAgentsSettings?.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // The safe values below.
    }
    return AGENTS_SAFE_SETTINGS;
  }

  async reviewsBlockedWords(context: CallContext) {
    try {
      const answer = await this.readReviewsBlockedWords?.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // Null below.
    }
    return null;
  }

  async reviewsSettings(context: CallContext) {
    try {
      // The gate admits the system actor under `system` rules only: a job reads its own twin.
      const answer =
        context.actor.kind === 'system'
          ? await this.readReviewsSettingsSystem?.execute(context, {})
          : await this.readReviewsSettings?.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // Null below.
    }
    return null;
  }

  async orderAcceptance(context: CallContext) {
    try {
      // The system actor (payment confirmation, deadline jobs) and a buyer at checkout each have
      // their own twin: the gate admits the system actor under `system` rules only.
      const answer =
        context.actor.kind === 'system'
          ? await this.readOrderAcceptance?.execute(context, {})
          : await this.readPublicOrderAcceptance?.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // Null below.
    }
    return null;
  }

  monthlyRevenueTarget(context: CallContext) {
    return this.readMonthlyRevenueTarget.execute(context, {});
  }

  async offerReviewPolicy(context: CallContext) {
    try {
      const answer = await this.readOfferReviewPolicy?.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // The safe policy below.
    }
    return SAFE_OFFER_REVIEW_POLICY;
  }

  async aiDescriptionWriter(context: CallContext) {
    try {
      const answer = await this.readAiDescriptionWriter.execute(context, {});
      if (answer.ok) return answer.value;
    } catch {
      // Fail closed below.
    }
    return { enabled: false };
  }

  async cartMode(context: CallContext) {
    try {
      const answer = await this.readCartMode.execute(context, {});
      if (answer.ok) return answer.value;
    } catch {
      // The safe value below.
    }
    return 'multi-store' as const;
  }

  async offerQueueBacklogLimits(context: CallContext) {
    try {
      const answer = await this.readBacklogLimits?.execute(context, {});
      if (answer?.ok) return answer.value;
    } catch {
      // Null below.
    }
    return null;
  }
}
