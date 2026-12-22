// The words of the Food facts card (diet and allergen plan, DA3). The panels are English only
// (CLAUDE.md), so the copy lives here, once, for the seller and admin product forms. Allergen,
// diet and nutrient names are Market data: they come from the attribute options and names.

export const FOOD_FACTS_COPY = {
  title: 'Food facts',
  intro: 'Copy these from the pack label.',
  diet: 'Diet',
  dietHelp: 'Tick only what the label says.',
  legalClaim: 'Checked against the label photo before buyers see it.',
  allergens: 'Allergens',
  allergensHelp: 'Mark each allergen from the label: Contains, May contain (traces) or None.',
  marks: { contains: 'Contains', 'may-contain': 'May contain', none: 'None' },
  markLabel: (allergen: string) => `Allergen: ${allergen}`,
  noneOfThese: 'None of these',
  noneOfTheseHelp: '"None of these" marks every allergen None and turns the statement complete on.',
  noneKeptOnlyComplete:
    'None marks are saved only when "Allergen statement complete" is on. Without it, they are lost when you leave the page.',
  notOffered: 'Saved but not on this Market’s list',
  remove: (allergen: string) => `Remove ${allergen}`,
  removeShort: 'Remove',
  progress: (marked: number, total: number) => `${marked} of ${total} marked`,
  complete: 'Allergen statement complete',
  completeHelp:
    'Turn on when every allergen is marked. Until then, an unmarked allergen shows as "not recorded", never as "None".',
  allMarked: 'Every allergen is marked. Turn on "Allergen statement complete" so buyers see None.',
  completeOn: 'Turn on',
  ingredients: 'Ingredients',
  nutrition: 'Nutrition information',
  nutritionHelp: 'Optional. Type the "per 100 g" or "per 100 mL" column of the label.',
  basisPlaceholder: 'Choose',
  servings: (count: number) => `About ${count} servings per package, from the net quantity.`,
  optional: 'Optional',
  issues: {
    'food-facts.contains-and-may-contain':
      'An allergen is in both Contains and May contain. Choose one.',
    'food-facts.diet-conflict': 'A diet you ticked does not fit an allergen this product contains.',
    'food-facts.allergen-not-offered':
      'An allergen is not on this Market’s list. Remove it below the grid.',
    'food-facts.basis-required': 'Choose per 100 g or per 100 mL for the nutrition values.',
    'food-facts.sugars-over-carbohydrate': 'Sugars cannot be more than carbohydrate.',
    'food-facts.saturated-over-total-fat': 'Saturated fat cannot be more than total fat.',
    'food-facts.macros-over-100': 'Protein, fat and carbohydrate add up to more than 100 g.',
  } as Readonly<Record<string, string>>,
  fromLabel: 'Read from label',
  fromLabelNote: 'Read from the label photo. Check it against the pack.',
  refused: 'Check this value.',
  issueFallback: 'Check the food facts: one value does not fit the others.',
} as const;
