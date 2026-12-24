import { money, pickText, type Money } from '@mondapac/shared-kernel';
import { isEntitlementKey, parseEntitlementValue } from './entitlements';
import type {
  BenefitUse,
  ConditionTree,
  PlanOffer,
  PlanPresentation,
  VersionContent,
} from './version-content';
import { PLAN_TONES } from './version-content';

// What anyone may read of a plan (membership plan v5.2 section 13; build PR 1.4): the store's plan
// cards, comparison and calculator draw only this. A plan is shown whole or not at all, so a card
// never leaves out a condition or a limit that a buyer or seller would need to know.

/**
 * How a plan is bought or given. `price` is tax included; null for an invite. How many members an
 * offer takes (`capacity`) is ours and is never answered.
 */
export interface PublicOffer {
  readonly kind: PlanOffer['kind'];
  readonly price: Money | null;
  readonly months: number;
  readonly trialDays: number;
}

/** A benefit in force, with only the parts of its value that the public may read. */
export interface PublicBenefit {
  readonly key: string;
  readonly value: Readonly<Record<string, unknown>>;
}

export interface PublicPlan {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly tone: PlanPresentation['tone'];
  /** The plan a member has without doing anything. */
  readonly isDefault: boolean;
  readonly offers: readonly PublicOffer[];
  readonly benefits: readonly PublicBenefit[];
}

/**
 * The public parts of one benefit; null when it is not in force. The cap on the AI spend of a
 * seller is ours and is never answered. The keys known here are the benefits that work today: a
 * benefit of the library that is only planned has no entry, so it is never shown.
 */
function publicBenefit({ key, value }: BenefitUse): PublicBenefit | null {
  if (!isEntitlementKey(key)) return null;
  if (key === 'assistant.seller') {
    const parsed = parseEntitlementValue(key, value);
    if (!parsed.ok || !parsed.value.enabled) return null;
    const { messagesPerMonth, filesPerMonth, rowsPerFile, features } = parsed.value;
    return { key, value: { messagesPerMonth, filesPerMonth, rowsPerFile, features } };
  }
  const parsed = parseEntitlementValue(key, value);
  if (!parsed.ok || parsed.value.cutoutMode === 'off') return null;
  const { cutoutMode, cutoutsPerMonth } = parsed.value;
  return { key, value: { cutoutMode, cutoutsPerMonth } };
}

export const publicBenefits = (benefits: readonly BenefitUse[]): readonly PublicBenefit[] =>
  benefits.flatMap((benefit) => publicBenefit(benefit) ?? []);

/** The keys {@link publicBenefits} can answer: the rows a plan comparison may show. */
export const isPublicBenefitKey = isEntitlementKey;

const publicOffer = ({ kind, price, months, trialDays }: PlanOffer): PublicOffer => ({
  kind,
  price: price === null ? null : money(BigInt(price.amountMinor), price.currency),
  months,
  trialDays,
});

const hasNoCondition = (tree: ConditionTree | null | undefined): boolean =>
  Array.isArray(tree?.items) && tree.items.length === 0;

/**
 * A version as the public reads it, or null when it is not for the public: by invite only, with no
 * readable name, or with a condition nothing can put into words yet (build PR 0.4;
 * FE-20261224-plan-conditions-in-words). `language` falls back to the Market's language.
 */
export function publicPlan(
  plan: { readonly id: string; readonly isDefault: boolean },
  version: { readonly content: VersionContent; readonly offers: readonly PlanOffer[] },
  language: string | null,
  marketLanguage: string,
): PublicPlan | null {
  const { presentation, audience, entryConditions, stayConditions, benefits } = version.content;
  if (presentation?.visibility !== 'public') return null;
  if (![audience, entryConditions, stayConditions].every(hasNoCondition)) return null;
  const name = pickText(presentation.names, language ?? marketLanguage, marketLanguage);
  if (name === null) return null;
  return {
    id: plan.id,
    name,
    description: pickText(presentation.descriptions, language ?? marketLanguage, marketLanguage),
    tone: PLAN_TONES.includes(presentation.tone) ? presentation.tone : 'neutral',
    isDefault: plan.isDefault,
    offers: version.offers.map(publicOffer),
    benefits: publicBenefits(benefits),
  };
}
