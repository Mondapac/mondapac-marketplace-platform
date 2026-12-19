import { ApiProperty } from '@nestjs/swagger';
import {
  AVOID_LEVELS,
  FOOD_CONSENT_SOURCES,
  FOOD_CONSENT_VERSION,
  PREFERENCE_ALLERGENS,
  PREFERENCE_DIETS,
} from '../domain/food-preferences';
import type { FoodPreferencesAnswer } from '../application/use-cases/view-food-preferences.use-case';

// Bodies of the food preferences routes (diet and allergen plan, DA5). Health-related personal
// data: it goes only to its own customer, codes only.

export class AvoidedAllergenBody {
  @ApiProperty({
    enum: PREFERENCE_ALLERGENS,
    description: 'An allergen code of the shared list, or a group of it (tree-nuts).',
  })
  code!: string;
  @ApiProperty({
    enum: AVOID_LEVELS,
    description:
      'allergy: "Contains" and "May contain" both clash (cart warning, never in a substitution); ' +
      'preference: only "Contains" clashes.',
  })
  level!: string;
}

export class FoodPreferencesRequest {
  @ApiProperty({
    enum: [true],
    description: 'The buyer ticked the consent box of the current text. Anything else is refused.',
  })
  consent!: true;
  @ApiProperty({ enum: [FOOD_CONSENT_VERSION], description: 'The version of the text shown.' })
  consentVersion!: string;
  @ApiProperty({ type: [AvoidedAllergenBody], description: 'Each code once.' })
  allergens!: AvoidedAllergenBody[];
  @ApiProperty({ type: [String], enum: PREFERENCE_DIETS, description: 'Each diet once.' })
  diets!: string[];
}

export class FoodPreferencesBody {
  @ApiProperty({ description: 'false: nothing is kept (never saved, or removed).' })
  saved!: boolean;
  @ApiProperty({
    description: 'When saved: the version agreed to. When not saved: the version a save must name.',
  })
  consentVersion!: string;
  @ApiProperty({ required: false, enum: FOOD_CONSENT_SOURCES })
  consentSource?: string;
  @ApiProperty({ required: false, format: 'date-time' }) consentedAt?: string;
  @ApiProperty({ required: false, format: 'date-time' }) updatedAt?: string;
  @ApiProperty({ required: false, type: [AvoidedAllergenBody] })
  allergens?: AvoidedAllergenBody[];
  @ApiProperty({ required: false, type: [String] }) diets?: string[];
}

/**
 * The keys a save may carry. Not `consentSource`: over HTTP the source is always `account`
 * (the assistant passes its own in code), so the consent evidence is never the browser's claim.
 */
export const FOOD_PREFERENCES_FIELDS: readonly string[] = [
  'consent',
  'consentVersion',
  'allergens',
  'diets',
];

export const foodPreferencesBody = (answer: FoodPreferencesAnswer): FoodPreferencesBody =>
  answer.saved
    ? {
        saved: true,
        consentVersion: answer.consentVersion,
        consentSource: answer.consentSource,
        consentedAt: answer.consentedAt.toString(),
        updatedAt: answer.updatedAt.toString(),
        allergens: answer.allergens.map(({ code, level }) => ({ code, level })),
        diets: [...answer.diets],
      }
    : { saved: false, consentVersion: answer.consentVersion };
