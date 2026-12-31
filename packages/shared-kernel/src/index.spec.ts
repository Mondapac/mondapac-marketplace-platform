import * as authenticated from './authenticated-actor';
import * as contexts from './contexts';
import * as kernel from './index';
import * as testing from './testing';

describe('the public surface of the kernel', () => {
  it('exports exactly the slice 0, 1b, 1c, 6a, catalog P1 and Money names from the main entry', () => {
    expect(Object.keys(kernel).sort()).toEqual([
      'ALLERGEN_CODES',
      'ALLERGEN_GROUPS',
      'ALLERGEN_STATES',
      'ATTRIBUTE_DATA_TYPES',
      'ATTRIBUTE_ISSUE_CODES',
      'AUDIT_ACTOR_KINDS',
      'BLOCKED_TERM_DISGUISE_MIN_LETTERS',
      'BOUND_SUBJECT_FIELD',
      'COMPUTED_DIETS',
      'CONTENT_HASH_PATTERN',
      'ContextMismatchError',
      'DANGEROUS_GOODS_CLASSES',
      'DECLARED_DIETS',
      'FOOD_FACTS_ATTRIBUTES',
      'FOOD_FACTS_FIELDS',
      'FOOD_FACTS_GROUP',
      'LANGUAGE_CODE_PATTERN',
      'LEGAL_CLAIM_DIETS',
      'MAX_AGGREGATE_VERSION',
      'MAX_AUDIT_LIST_LENGTH',
      'MAX_CANONICAL_JSON_DEPTH',
      'MAX_WIRE_AMOUNT_DIGITS',
      'MEASURE_BASE_UNITS',
      'MEASURE_DECIMALS_MAX',
      'MEASURE_DIMENSIONS',
      'MEASURE_UNITS',
      'MoneyError',
      'NET_QUANTITY_AMOUNT_MAX',
      'NET_QUANTITY_DECIMALS',
      'NET_QUANTITY_UNITS',
      'NUTRIENT_FIELDS',
      'NUTRITION_BASES',
      'POPULATIONS',
      'STORAGE_TEMPERATURES',
      'Temporal',
      'addMoney',
      'allocateMoney',
      'auditField',
      'canonicalJson',
      'checkAggregateVersion',
      'checkMeasure',
      'compareMoney',
      'compileBlockedTerms',
      'decimalPlaces',
      'defineAuditAction',
      'defineEvent',
      'describeAuditAction',
      'describeEventDefinition',
      'encodeAuditFields',
      'encodePayload',
      'err',
      'eventField',
      'foldForBlockedTerms',
      'foldForClaims',
      'hasClaimWord',
      'hasClaimWordIn',
      'hasClaimWordInSellerText',
      'hasHiddenCharacter',
      'hasLookAlikeScripts',
      'holdsBlockedTerm',
      'intersectSpans',
      'intlLocale',
      'isActingAsSeller',
      'isAuditActionDefinition',
      'isDangerousGoodsClass',
      'isFoodFactsAttribute',
      'isLanguageCode',
      'isMeasureValue',
      'isMinted',
      'isNetQuantityAmount',
      'isNetQuantityUnit',
      'isStorageTemperature',
      'languageOf',
      'measureFromBase',
      'measureToBase',
      'measureUnit',
      'minorUnitExponent',
      'mintMarketContext',
      'money',
      'netQuantityOf',
      'numberLocale',
      'ok',
      'parseContentHash',
      'parseCorrelationId',
      'parseId',
      'parseIdList',
      'parseMarketId',
      'parseMinorUnits',
      'parseMoney',
      'parsePlainText',
      'parseTenantId',
      'pickText',
      'scaleMoney',
      'spansOn',
      'spansOutside',
      'subtractMoney',
      'uuidV7',
      'validateAttributeValues',
      'withoutJoiners',
    ]);
  });

  it('has no default export', () => {
    expect(kernel).not.toHaveProperty('default');
    expect(testing).not.toHaveProperty('default');
  });

  it('does not export the internal mint functions', () => {
    for (const entry of [kernel, testing, contexts, authenticated]) {
      expect(entry).not.toHaveProperty('mint');
      expect(entry).not.toHaveProperty('mintAuthenticatedActor');
    }
  });

  it('keeps the actor and call-context constructors on the /contexts entry only (slice 1c)', () => {
    expect(Object.keys(contexts).sort()).toEqual([
      'anonymousActor',
      'createCallContext',
      'systemActor',
    ]);
    expect(contexts).not.toHaveProperty('default');
    for (const name of Object.keys(contexts)) {
      expect(kernel).not.toHaveProperty(name);
      expect(testing).not.toHaveProperty(name);
    }
  });

  it('keeps the authenticated-actor constructor on its own entry only (identity slice 2)', () => {
    expect(Object.keys(authenticated)).toEqual(['authenticatedActor']);
    expect(authenticated).not.toHaveProperty('default');
    for (const entry of [kernel, testing, contexts]) {
      expect(entry).not.toHaveProperty('authenticatedActor');
    }
  });

  it('keeps the fakes and builders on the testing entry only', () => {
    expect(Object.keys(testing).sort()).toEqual([
      'FixedClock',
      'SequenceIdGenerator',
      'TEST_CORRELATION_ID',
      'testActingAsActor',
      'testActingAsContext',
      'testAuthenticatedActor',
      'testCallContext',
      'testMarketContext',
    ]);
    for (const name of Object.keys(testing)) expect(kernel).not.toHaveProperty(name);
  });
});
