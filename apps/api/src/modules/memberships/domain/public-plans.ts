import { money, pickText, type Money } from '@mondapac/shared-kernel';
import { parseEntitlementValue } from './entitlements';
import { benefitPiece } from './library/benefits';
import { conditionPiece } from './library/conditions';
import { parsePieceValue, type Piece } from './library/piece';
import type {
  BenefitUse,
  ConditionTree,
  ConditionUse,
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

/** What the public reads of a Market: its language, and the currency its amounts must be in. */
export interface PublicMarket {
  readonly defaultLocale: string;
  readonly currency: string;
}

/**
 * The value of a condition or a benefit, by the field names of its library piece. An amount of money
 * is `{ amount, currency }` with the minor units as a whole-number text, ready for the wire.
 */
export type PublicValue = Readonly<Record<string, unknown>>;

/** One condition with its live numbers; the site has a translated sentence for each key. */
export interface PublicCondition {
  readonly key: string;
  readonly value: PublicValue;
}

export interface PublicConditions {
  readonly mode: 'all' | 'any';
  readonly items: readonly (PublicCondition | PublicConditions)[];
}

/** A benefit in force, with only the parts of its value that the public may read. */
export interface PublicBenefit {
  readonly key: string;
  readonly value: PublicValue;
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
  /** Who the plan is for; null: every buyer (or seller). */
  readonly audience: PublicConditions | null;
  /** What gives the plan without paying; null: nothing does. */
  readonly entry: PublicConditions | null;
  /** What keeps it at the end of a period; null: the entry conditions again. */
  readonly stay: PublicConditions | null;
}

/**
 * The stored value as the public reads it; null when the library no longer reads it, or when it names
 * records of another module by id (a customer group), which say nothing to a buyer.
 */
function publicValue(piece: Piece, value: unknown, currency: string): PublicValue | null {
  if (piece.fields.some((field) => field.type === 'refs')) return null;
  const parsed = parsePieceValue(piece, value, 'value', { currency });
  if (!parsed.ok) return null;
  return Object.fromEntries(
    piece.fields.map(({ name, type }) => {
      const stored = parsed.value[name];
      if (type !== 'money' || stored === null) return [name, stored];
      const { amountMinor } = stored as { readonly amountMinor: number };
      return [name, { amount: String(amountMinor), currency }];
    }),
  );
}

/**
 * The public parts of one benefit; null when it is not in force: only planned, switched off, or no
 * longer read by the library. The cap on the AI spend of a seller is ours and is never answered.
 */
function publicBenefit({ key, value }: BenefitUse, currency: string): PublicBenefit | null {
  const piece = benefitPiece(key);
  if (piece?.state !== 'available') return null;
  if (key === 'assistant.seller') {
    const parsed = parseEntitlementValue(key, value);
    if (!parsed.ok || !parsed.value.enabled) return null;
    const { messagesPerMonth, filesPerMonth, rowsPerFile, features } = parsed.value;
    return { key, value: { messagesPerMonth, filesPerMonth, rowsPerFile, features } };
  }
  if (key === 'catalog.photo-studio') {
    const parsed = parseEntitlementValue(key, value);
    if (!parsed.ok || parsed.value.cutoutMode === 'off') return null;
    const { cutoutMode, cutoutsPerMonth } = parsed.value;
    return { key, value: { cutoutMode, cutoutsPerMonth } };
  }
  const shown = publicValue(piece, value, currency);
  return shown === null ? null : { key, value: shown };
}

export const publicBenefits = (
  benefits: readonly BenefitUse[],
  currency: string,
): readonly PublicBenefit[] =>
  benefits.flatMap((benefit) => publicBenefit(benefit, currency) ?? []);

/**
 * One condition for the public, or null when it cannot be told: only planned, or with a value that
 * {@link publicValue} does not answer.
 */
function publicCondition({ key, value }: ConditionUse, currency: string): PublicCondition | null {
  const piece = conditionPiece(key);
  if (piece?.state !== 'available') return null;
  const shown = publicValue(piece, value, currency);
  return shown === null ? null : { key: piece.key, value: shown };
}

/** Stored content is read as it is: a plain boolean, so that the items keep their type. */
const isList = (value: unknown): boolean => Array.isArray(value);

/** The tree for the public; null when it has no condition, `untold` when one cannot be told. */
function publicConditions(
  tree: ConditionTree | null | undefined,
  currency: string,
): PublicConditions | null | 'untold' {
  if (tree === null || tree === undefined || !isList(tree.items)) return 'untold';
  if (tree.mode !== 'all' && tree.mode !== 'any') return 'untold';
  const items: (PublicCondition | PublicConditions)[] = [];
  for (const item of tree.items) {
    const told =
      'items' in item ? publicConditions(item, currency) : publicCondition(item, currency);
    if (told === null || told === 'untold') return 'untold';
    items.push(told);
  }
  return items.length === 0 ? null : { mode: tree.mode, items };
}

const publicOffer = ({ kind, price, months, trialDays }: PlanOffer): PublicOffer => ({
  kind,
  price: price === null ? null : money(BigInt(price.amountMinor), price.currency),
  months,
  trialDays,
});

/**
 * A version as the public reads it, or null when it is not for the public: by invite only, with no
 * readable name, or with a condition that cannot be told ({@link publicCondition}): a card must not
 * leave out what a buyer needs to do. `language` falls back to the Market's language.
 */
export function publicPlan(
  plan: { readonly id: string; readonly isDefault: boolean },
  version: { readonly content: VersionContent; readonly offers: readonly PlanOffer[] },
  language: string | null,
  market: PublicMarket,
): PublicPlan | null {
  const { currency, defaultLocale } = market;
  const { presentation, benefits, ...content } = version.content;
  if (presentation?.visibility !== 'public') return null;
  const audience = publicConditions(content.audience, currency);
  const entry = publicConditions(content.entryConditions, currency);
  const stay = publicConditions(content.stayConditions, currency);
  if (audience === 'untold' || entry === 'untold' || stay === 'untold') return null;
  const name = pickText(presentation.names, language ?? defaultLocale, defaultLocale);
  if (name === null) return null;
  return {
    id: plan.id,
    name,
    description: pickText(presentation.descriptions, language ?? defaultLocale, defaultLocale),
    tone: PLAN_TONES.includes(presentation.tone) ? presentation.tone : 'neutral',
    isDefault: plan.isDefault,
    offers: version.offers.map(publicOffer),
    benefits: publicBenefits(benefits, currency),
    audience,
    entry,
    stay,
  };
}
