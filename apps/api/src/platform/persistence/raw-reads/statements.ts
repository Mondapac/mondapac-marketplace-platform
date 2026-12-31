// The checked-in list of raw read statements (ADR-0030 decision 2). This is the only place a
// raw read statement may be added; a change needs the sign-off of Ali, Hassan and Mojtaba,
// recorded in the PR, and Mojtaba's plan review of the changed statement (CODEOWNERS names the
// owner's account for this folder). Imports are types only, so the boundary script can load
// this file without the application's dependencies.

/** A parameter's PostgreSQL type. `$1` is the Market and is never declared. */
export type RawReadParamType = 'uuid' | 'text' | 'uuid[]' | 'text[]';

export interface RawReadParam {
  /** The key of the caller's parameter object. */
  readonly name: string;
  readonly type: RawReadParamType;
  /** The most elements an array may hold; required for an array, refused for a scalar. */
  readonly maxLength?: number;
  /** Arrays zipped by one `unnest` share a group and must have equal lengths. */
  readonly group?: string;
}

export interface RawReadEntry<Row = unknown> {
  /** `<owning module>.<name>`, e.g. `certification.seller-basis`. */
  readonly id: string;
  /** The owning module: its schema is the only schema the text may read, and only it may call. */
  readonly owner: string;
  /** Why Prisma does not suffice. */
  readonly reason: string;
  /** The design section that specifies the statement. */
  readonly design: string;
  /** One `SELECT` or `WITH` statement as a static constant; `$1` is the Market. */
  readonly sql: string;
  /** `$2` onwards, in this order. */
  readonly params: readonly RawReadParam[];
  /** Validates one result row; throws on a row that does not fit (the whole call fails closed). */
  readonly parseRow: (row: unknown) => Row;
}

/** One row of `certification.seller-basis` (design 7.3 S1, with the badge columns of slice 10). */
export interface SellerBasisRow {
  /** 1-based position of the (seller, type) pair in the call's arrays. */
  readonly ord: number;
  readonly typeId: string;
  readonly certificationId: string;
  readonly status: string;
  readonly submissionId: string | null;
  readonly issuerId: string | null;
  /** The submission's expiry date as `YYYY-MM-DD`. */
  readonly expiryDate: string | null;
  readonly typeRevisionId: string | null;
  /** The decision row's outcome; null when the approved pointer has no decision row. */
  readonly decisionOutcome: string | null;
  /** Who made the decision (`seller`, `admin`, `system`); null when there is no decision row. */
  readonly decisionActorKind: string | null;
  readonly approvedZone: string | null;
  readonly hasExpiryBoundary: boolean;
  readonly requiresExpiry: boolean | null;
  readonly issuerState: string | null;
  /** The type's verification mode (immutable per type code). */
  readonly verificationMode: string;
  /** The issuer's public registry name (badge data); null when the submission names no issuer. */
  readonly issuerName: string | null;
  /** A reviewer recorded a full issuer confirmation for the approved submission. */
  readonly verifiedWithIssuer: boolean;
}

/**
 * One row of `certification.type-and-policy` (design 7.3 S2, slice 13): a type with its published
 * revision and one row of its published policy revision; a type without a published policy, or
 * whose published revision has no rows, gives one row with the policy row columns null.
 */
export interface TypeAndPolicyRow {
  readonly typeId: string;
  readonly code: string;
  readonly verificationMode: string;
  /** Null when the type has no published revision: the caller treats that as a fault. */
  readonly typeRevisionId: string | null;
  readonly defaultBasis: string | null;
  /** The policy's published revision; null when there is no policy or none is published. */
  readonly policyRevisionId: string | null;
  /** `platform-category` or `handling`; null when this row carries no policy row. */
  readonly rowSelectorKind: string | null;
  readonly rowCategoryId: string | null;
  readonly rowHandling: string | null;
  readonly rowBasis: string | null;
}

/**
 * One row of `certification.manufacturer-basis` (design 7.3 S3, slice 14): one coverage entry of an
 * approved, current manufacturer revision of the asked type that covers the asked product revision.
 * The variant match is the reader's (the domain's `covers`, L1), so a certificate repeats once per
 * coverage entry of the product.
 */
export interface ManufacturerBasisRow {
  /** 1-based position of the (product, product revision, type) triple in the call's arrays. */
  readonly ord: number;
  readonly typeCode: string;
  readonly productCertificationId: string;
  readonly status: string;
  readonly revisionId: string;
  /** The type revision the revision was submitted under (I1). */
  readonly typeRevisionId: string;
  readonly requiresExpiry: boolean;
  readonly issuerId: string;
  /** The revision's expiry date as `YYYY-MM-DD`. */
  readonly expiryDate: string | null;
  readonly decisionOutcome: string;
  /**
   * The expiry boundary stored on the decision at approval (Hassan L1), as PostgreSQL's
   * timestamptz text with its offset (e.g. `2027-06-30 14:00:00+00`); null without one. Read as
   * stored, never recomputed from the date and zone.
   */
  readonly expiryBoundaryAt: string | null;
  readonly issuerState: string;
  readonly issuerName: string;
  readonly productId: string;
  readonly productRevisionId: string;
  readonly variantId: string | null;
  /** A reviewer recorded a full issuer confirmation for the revision. */
  readonly verifiedWithIssuer: boolean;
}

/** The counts per view that every row of `languages.translation-groups` repeats. */
export interface TranslationGroupCounts {
  readonly toTranslate: number;
  readonly needsApproval: number;
  readonly englishChanged: number;
  readonly all: number;
  readonly myEdits: number;
  readonly humanReview: number;
}

/** What an AI draft is marked with; null for a text of a person or one a person approved. */
export interface AiDraftColumns {
  readonly doubts: readonly string[];
  readonly note: string | null;
}

/**
 * One row of `languages.translation-groups`: the counts over every group the filters keep, and one
 * group of the page. A page without a group gives one row whose `group` is null.
 */
export interface TranslationGroupPageRow {
  readonly counts: TranslationGroupCounts;
  readonly group: {
    /** The group's keys in key order, and the version of each key's translation (0: none). */
    readonly keys: readonly string[];
    readonly versions: readonly number[];
    readonly kind: string;
    readonly english: string;
    readonly status: string;
    readonly text: string | null;
    readonly sensitive: boolean;
    readonly mine: boolean;
    readonly updatedAt: Date | null;
    readonly aiDraft: AiDraftColumns | null;
    readonly aiWords: boolean;
    readonly needsHumanReview: boolean;
  } | null;
}

/**
 * One row of `languages.translation-rows`: the keys the filters keep (`total`), the keys per status
 * without the filters, and one key of the page. A page without a key gives one row whose `key` is
 * null.
 */
export interface TranslationKeyPageRow {
  readonly total: number;
  readonly missing: number;
  readonly draft: number;
  readonly reviewed: number;
  readonly needsApproval: number;
  readonly changed: number;
  readonly obsolete: number;
  readonly key: {
    readonly key: string;
    readonly kind: string;
    readonly english: string;
    readonly status: string;
    readonly text: string | null;
    readonly sensitive: boolean;
    readonly version: number;
    readonly mine: boolean;
    readonly updatedAt: Date | null;
    readonly aiDraft: AiDraftColumns | null;
    readonly aiWords: boolean;
    readonly needsHumanReview: boolean;
  } | null;
}

/** One row of `search.offer-search` and `search.offer-browse` (a storefront result). */
export interface OfferSearchRow {
  readonly offerId: string;
  readonly productId: string;
  readonly sellerId: string;
  readonly name: string;
  readonly shortText: string | null;
  readonly categoryIds: readonly string[];
  /** `ts_rank` of a text query; 0 for a browse. */
  readonly rank: number;
}

/**
 * One row of `search.offer-facet-rows`: a document of the scope with its facet strings, alone
 * (`unitFacets` empty) or with one in-stock, priced sell unit's axis values (variants V8).
 */
export interface OfferFacetRow {
  readonly offerId: string;
  readonly productId: string;
  readonly facets: readonly string[];
  readonly unitFacets: readonly string[];
}

/** One row of `search.offer-scope-rows`: one indexed Offer of the scope, for the counts. */
export interface OfferScopeRow {
  readonly productId: string;
  readonly sellerId: string;
  readonly categoryIds: readonly string[];
}

/** One row of `search.store-search`: a public store that matches the text and has indexed Offers. */
export interface StoreSearchRow {
  readonly sellerId: string;
  readonly slug: string;
  readonly name: string;
  readonly rank: number;
}

/** One row of `search.offer-suggest`: an Offer whose text starts with the typed words (search 1b). */
export interface OfferSuggestRow {
  readonly offerId: string;
  readonly productId: string;
  readonly sellerId: string;
  readonly name: string;
  readonly categoryIds: readonly string[];
  /** 0: the name starts with the query, 1: the name contains it, 2: seller or category only. */
  readonly tier: number;
  readonly rank: number;
}

/** One row of `search.store-suggest`: a public store with a matching Offer (search 1b). */
export interface StoreSuggestRow {
  readonly sellerId: string;
  readonly slug: string;
  readonly name: string;
  /** 0: the store name starts with the query, 1: contains it, 2: one of its products matches. */
  readonly tier: number;
  readonly rank: number;
}

/** One row of `search.offer-number-rows`: one stored number of the scope. */
export interface OfferNumberRow {
  readonly attr: string;
  readonly value: string;
}

/** One id of the admin Activity list (platform.md 11.7), in the order of time. */
export interface AuditLogIdRow {
  readonly id: string;
}

/** The time range, the cursor and the page of the four audit log statements. */
export interface AuditLogWindowParams {
  readonly from: string;
  readonly until: string;
  readonly cursorAt: string;
  readonly cursorId: string;
  /** The rows each index range may give: the page and every page before it. */
  readonly reachRows: string;
  readonly limit: string;
  readonly offset: string;
}
export interface AuditLogActionsParams extends AuditLogWindowParams {
  readonly actions: readonly string[];
  readonly actorTypes: readonly string[];
  /** Empty text leaves a filter out, here and below. */
  readonly targetType: string;
}
export interface AuditLogAboutParams extends AuditLogActionsParams {
  readonly subject: string;
  /** `seller`: only the places that hold a seller; `any`: also the row, account and request. */
  readonly reach: string;
  readonly targetTypes: readonly string[];
  readonly rareSellerActions: readonly string[];
  /** `all` ignores `actions`; `some` keeps those. */
  readonly actionScope: string;
  readonly actorId: string;
  readonly targetId: string;
  readonly correlationId: string;
  readonly alsoSeller: string;
}

/** Which audit rows of one subject (platform.md 11.7), for the page and for the count. */
export interface AuditSubjectParams {
  readonly subject: string;
  /** Types whose target id is the subject. */
  readonly targetTypes: readonly string[];
  /** Types whose rows name the subject in a side. */
  readonly sideTargetTypes: readonly string[];
  readonly rareSellerActions: readonly string[];
  /** `all` ignores `actions`; `some` keeps those. */
  readonly actionScope: string;
  readonly actions: readonly string[];
  readonly actorTypes: readonly string[];
  readonly from: string;
  readonly until: string;
}
export interface AuditSubjectPageParams extends AuditSubjectParams {
  /** `occurred-asc`, `occurred-desc`, `action-asc` or `action-desc`. */
  readonly order: string;
  readonly limit: string;
  readonly offset: string;
}
export interface AuditSubjectCountRow {
  readonly count: number;
}

/** The statements, by id, with the parameters and the rows each one has. Added per entry. */
export interface RawReadStatements {
  'platform.audit-log-about-newest': { params: AuditLogAboutParams; row: AuditLogIdRow };
  'platform.audit-log-about-oldest': { params: AuditLogAboutParams; row: AuditLogIdRow };
  'platform.audit-log-actions-newest': { params: AuditLogActionsParams; row: AuditLogIdRow };
  'platform.audit-log-actions-oldest': { params: AuditLogActionsParams; row: AuditLogIdRow };
  'platform.audit-subject-page': { params: AuditSubjectPageParams; row: AuditLogIdRow };
  'platform.audit-subject-count': { params: AuditSubjectParams; row: AuditSubjectCountRow };
  readonly 'certification.seller-basis': {
    readonly params: {
      readonly sellerIds: readonly string[];
      readonly typeCodes: readonly string[];
    };
    readonly row: SellerBasisRow;
  };
  readonly 'certification.type-and-policy': {
    readonly params: { readonly typeCodes: readonly string[] };
    readonly row: TypeAndPolicyRow;
  };
  readonly 'certification.manufacturer-basis': {
    readonly params: {
      readonly productIds: readonly string[];
      readonly productRevisionIds: readonly string[];
      readonly typeCodes: readonly string[];
    };
    readonly row: ManufacturerBasisRow;
  };
  readonly 'search.offer-search': {
    readonly params: {
      readonly textSearchConfig: string;
      readonly query: string;
      readonly limit: string;
      readonly offset: string;
    };
    readonly row: OfferSearchRow;
  };
  readonly 'search.offer-search-in-category': {
    readonly params: {
      readonly textSearchConfig: string;
      readonly query: string;
      readonly categoryIds: readonly string[];
      readonly limit: string;
      readonly offset: string;
    };
    readonly row: OfferSearchRow;
  };
  readonly 'search.offer-browse': {
    readonly params: {
      readonly categoryIds: readonly string[];
      readonly limit: string;
      readonly offset: string;
    };
    readonly row: OfferSearchRow;
  };
  readonly 'search.offer-search-rated': {
    readonly params: {
      readonly textSearchConfig: string;
      readonly query: string;
      readonly mode: string;
      readonly priorMeanTimes1000: string;
      readonly limit: string;
      readonly offset: string;
    };
    readonly row: OfferSearchRow;
  };
  readonly 'search.offer-search-in-category-rated': {
    readonly params: {
      readonly textSearchConfig: string;
      readonly query: string;
      readonly categoryIds: readonly string[];
      readonly mode: string;
      readonly priorMeanTimes1000: string;
      readonly limit: string;
      readonly offset: string;
    };
    readonly row: OfferSearchRow;
  };
  readonly 'search.offer-filtered': {
    readonly params: {
      readonly textSearchConfig: string;
      readonly query: string;
      readonly categoryIds: readonly string[];
      readonly choice1: readonly string[];
      readonly choice2: readonly string[];
      readonly choice3: readonly string[];
      readonly choice4: readonly string[];
      readonly choice5: readonly string[];
      readonly choice6: readonly string[];
      readonly choice7: readonly string[];
      readonly choice8: readonly string[];
      readonly range1Attr: string;
      readonly range1Min: string;
      readonly range1Max: string;
      readonly range2Attr: string;
      readonly range2Min: string;
      readonly range2Max: string;
      readonly range3Attr: string;
      readonly range3Min: string;
      readonly range3Max: string;
      readonly mode: string;
      readonly priorMeanTimes1000: string;
      readonly limit: string;
      readonly offset: string;
      /** Variants V8: the price bounds in minor units, `''` for none. */
      readonly priceMin: string;
      readonly priceMax: string;
    };
    readonly row: OfferSearchRow;
  };
  readonly 'search.offer-facet-rows': {
    readonly params: {
      readonly textSearchConfig: string;
      readonly query: string;
      readonly categoryIds: readonly string[];
      readonly range1Attr: string;
      readonly range1Min: string;
      readonly range1Max: string;
      readonly range2Attr: string;
      readonly range2Min: string;
      readonly range2Max: string;
      readonly range3Attr: string;
      readonly range3Min: string;
      readonly range3Max: string;
      readonly limit: string;
      readonly priceMin: string;
      readonly priceMax: string;
    };
    readonly row: OfferFacetRow;
  };
  readonly 'search.offer-scope-rows': {
    readonly params: {
      readonly textSearchConfig: string;
      readonly query: string;
      readonly categoryIds: readonly string[];
      readonly limit: string;
    };
    readonly row: OfferScopeRow;
  };
  readonly 'languages.translation-groups': {
    readonly params: {
      readonly language: string;
      readonly viewer: string;
      readonly view: string;
      readonly area: string;
      readonly kind: string;
      readonly status: string;
      readonly claim: string;
      readonly placeholders: string;
      readonly search: string;
      readonly ids: readonly string[];
      readonly order: string;
      readonly limit: string;
      readonly offset: string;
      readonly kinds: readonly string[];
      readonly doubt: string;
      readonly unedited: string;
    };
    readonly row: TranslationGroupPageRow;
  };
  readonly 'languages.translation-rows': {
    readonly params: {
      readonly language: string;
      readonly viewer: string;
      readonly statuses: readonly string[];
      readonly area: string;
      readonly mine: string;
      readonly search: string;
      readonly order: string;
      readonly limit: string;
      readonly offset: string;
      readonly kinds: readonly string[];
    };
    readonly row: TranslationKeyPageRow;
  };
  readonly 'search.store-search': {
    readonly params: {
      readonly textSearchConfig: string;
      readonly query: string;
      readonly limit: string;
      readonly offset: string;
    };
    readonly row: StoreSearchRow;
  };
  readonly 'search.offer-suggest': {
    readonly params: {
      readonly textSearchConfig: string;
      readonly query: string;
      readonly nameQuery: string;
      readonly startsWith: string;
      readonly firstWordStarts: string;
      readonly contains: string;
      readonly limit: string;
    };
    readonly row: OfferSuggestRow;
  };
  readonly 'search.offer-suggest-scope-rows': {
    readonly params: {
      readonly textSearchConfig: string;
      readonly query: string;
      readonly limit: string;
    };
    readonly row: OfferScopeRow;
  };
  readonly 'search.store-suggest': {
    readonly params: {
      readonly textSearchConfig: string;
      readonly query: string;
      readonly nameQuery: string;
      readonly startsWith: string;
      readonly firstWordStarts: string;
      readonly contains: string;
      readonly limit: string;
    };
    readonly row: StoreSuggestRow;
  };
  readonly 'search.offer-number-rows': {
    readonly params: {
      readonly textSearchConfig: string;
      readonly query: string;
      readonly categoryIds: readonly string[];
      readonly attrs: readonly string[];
      readonly limit: string;
    };
    readonly row: OfferNumberRow;
  };
  readonly 'search.offer-browse-top-rated': {
    readonly params: {
      readonly categoryIds: readonly string[];
      readonly priorMeanTimes1000: string;
      readonly limit: string;
      readonly offset: string;
    };
    readonly row: OfferSearchRow;
  };
}

export type RawReadName = keyof RawReadStatements;
export type RawReadParams<K extends RawReadName> = RawReadStatements[K] extends {
  readonly params: infer P;
}
  ? P
  : never;
export type RawReadRow<K extends RawReadName> = RawReadStatements[K] extends {
  readonly row: infer R;
}
  ? R
  : never;

type Record_ = Record<string, unknown>;
const asRecord = (row: unknown): Record_ => {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) throw new Error('row');
  return row as Record_;
};
const text = (value: unknown): string => {
  if (typeof value !== 'string') throw new Error('row');
  return value;
};
const textOrNull = (value: unknown): string | null => (value === null ? null : text(value));
const flag = (value: unknown): boolean => {
  if (typeof value !== 'boolean') throw new Error('row');
  return value;
};
const flagOrNull = (value: unknown): boolean | null => (value === null ? null : flag(value));
const position = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new Error('row');
  return value;
};

const number = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('row');
  return value;
};
const textList = (value: unknown): string[] => {
  if (!Array.isArray(value)) throw new Error('row');
  return value.map(text);
};
/** A text array that a LEFT JOIN may leave null: none. */
const textListOrNone = (value: unknown): string[] => (value === null ? [] : textList(value));
const wholeNumber = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new Error('row');
  return value;
};
const dateOrNull = (value: unknown): Date | null => {
  if (value === null) return null;
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw new Error('row');
  return value;
};
const aiDraftColumns = (row: Readonly<Record<string, unknown>>): AiDraftColumns | null =>
  row['ai_doubts'] === null
    ? null
    : { doubts: textList(row['ai_doubts']), note: textOrNull(row['ai_note']) };
const parseTranslationGroupPageRow = (raw: unknown): TranslationGroupPageRow => {
  const row = asRecord(raw);
  const counts: TranslationGroupCounts = {
    toTranslate: wholeNumber(row['to_translate']),
    needsApproval: wholeNumber(row['needs_approval']),
    englishChanged: wholeNumber(row['english_changed']),
    all: wholeNumber(row['all_groups']),
    myEdits: wholeNumber(row['my_edits']),
    humanReview: wholeNumber(row['human_review']),
  };
  if (row['id'] === null) return { counts, group: null };
  const versions = row['versions'];
  if (!Array.isArray(versions)) throw new Error('row');
  return {
    counts,
    group: {
      keys: textList(row['keys']),
      versions: versions.map(wholeNumber),
      kind: text(row['kind']),
      english: text(row['english']),
      status: text(row['status']),
      text: textOrNull(row['text']),
      sensitive: flag(row['sensitive']),
      mine: flag(row['mine']),
      updatedAt: dateOrNull(row['updated_at']),
      aiDraft: aiDraftColumns(row),
      aiWords: flag(row['ai_words']),
      needsHumanReview: flag(row['needs_human_review']),
    },
  };
};
const parseTranslationKeyPageRow = (raw: unknown): TranslationKeyPageRow => {
  const row = asRecord(raw);
  return {
    total: wholeNumber(row['total']),
    missing: wholeNumber(row['missing']),
    draft: wholeNumber(row['draft']),
    reviewed: wholeNumber(row['reviewed']),
    needsApproval: wholeNumber(row['needs_approval']),
    changed: wholeNumber(row['changed']),
    obsolete: wholeNumber(row['obsolete']),
    key:
      row['key'] === null
        ? null
        : {
            key: text(row['key']),
            kind: text(row['kind']),
            english: text(row['english']),
            status: text(row['status']),
            text: textOrNull(row['text']),
            sensitive: flag(row['sensitive']),
            version: wholeNumber(row['version']),
            mine: flag(row['mine']),
            updatedAt: dateOrNull(row['updated_at']),
            aiDraft: aiDraftColumns(row),
            aiWords: flag(row['ai_words']),
            needsHumanReview: flag(row['needs_human_review']),
          },
  };
};
const parseOfferSearchRow = (raw: unknown): OfferSearchRow => {
  const row = asRecord(raw);
  return {
    offerId: text(row['offer_id']),
    productId: text(row['product_id']),
    sellerId: text(row['seller_id']),
    name: text(row['name']),
    shortText: textOrNull(row['short_text']),
    categoryIds: textList(row['category_ids']),
    rank: number(row['rank']),
  };
};

const parseOfferFacetRow = (raw: unknown): OfferFacetRow => {
  const row = asRecord(raw);
  return {
    productId: text(row['product_id']),
    facets: textList(row['facets']),
    offerId: text(row['offer_id']),
    unitFacets: textListOrNone(row['unit_facets']),
  };
};
const parseOfferScopeRow = (raw: unknown): OfferScopeRow => {
  const row = asRecord(raw);
  return {
    productId: text(row['product_id']),
    sellerId: text(row['seller_id']),
    categoryIds: textList(row['category_ids']),
  };
};
const parseStoreSearchRow = (raw: unknown): StoreSearchRow => {
  const row = asRecord(raw);
  return {
    sellerId: text(row['seller_id']),
    slug: text(row['slug']),
    name: text(row['name']),
    rank: number(row['rank']),
  };
};
const parseOfferSuggestRow = (raw: unknown): OfferSuggestRow => {
  const row = asRecord(raw);
  return {
    offerId: text(row['offer_id']),
    productId: text(row['product_id']),
    sellerId: text(row['seller_id']),
    name: text(row['name']),
    categoryIds: textList(row['category_ids']),
    tier: number(row['tier']),
    rank: number(row['rank']),
  };
};
const parseStoreSuggestRow = (raw: unknown): StoreSuggestRow => {
  const row = asRecord(raw);
  return {
    sellerId: text(row['seller_id']),
    slug: text(row['slug']),
    name: text(row['name']),
    tier: number(row['tier']),
    rank: number(row['rank']),
  };
};
const parseOfferNumberRow = (raw: unknown): OfferNumberRow => {
  const row = asRecord(raw);
  return { attr: text(row['attr']), value: text(row['value']) };
};

// The Translations list. Both statements start from the same rows: every active key of the Market
// of the kinds the viewer may work on (`kinds`, a parameter number that differs) with its translation into `$2`, or none, and an obsolete key only while it has a translation.
// `''` means a filter is not set. Text is compared and sorted with ICU collations, so the letter
// case and the order do not depend on the database's own locale; keys are ordered by code point.
const translationRowsCte = (kinds: '$11' | '$15'): string => `listed AS (
  SELECT k.key, k.kind, k.english, k.area, (k.claim_word IS NOT FALSE) AS claim,
         COALESCE(t.status, 'missing') AS status, t.text,
         COALESCE(t.sensitive, false) AS sensitive, COALESCE(t.version, 0) AS version,
         t.updated_at, COALESCE(t.author_account_id = $3::uuid, false) AS mine,
         CASE WHEN t.author_kind = 'ai' AND t.status = 'draft' THEN t.ai_doubts END AS ai_doubts,
         CASE WHEN t.author_kind = 'ai' AND t.status = 'draft' THEN t.ai_note END AS ai_note,
         COALESCE(t.author_kind = 'ai' AND t.status = 'reviewed', false) AS ai_words,
         COALESCE(t.needs_human_review, false) AS needs_human_review
    FROM "languages"."translation_keys" k
    LEFT JOIN "languages"."translations" t
      ON t.market_id = $1 AND t.language = $2::text AND t.key = k.key
   WHERE k.market_id = $1 AND k.kind = ANY (${kinds}::text[])
     AND (k.state = 'active' OR t.key IS NOT NULL)
)`;

// The order of the groups; the first key (`id`) always breaks a tie, going up.
const TRANSLATION_GROUP_ORDER = (
  alias: 'g' | 'p',
): string => `CASE WHEN $12::text = 'area:desc' THEN ${alias}.id END COLLATE "C" DESC,
          CASE WHEN $12::text = 'uses:asc' THEN ${alias}.uses END ASC,
          CASE WHEN $12::text = 'uses:desc' THEN ${alias}.uses END DESC,
          CASE WHEN $12::text = 'updated:asc' THEN ${alias}.updated_at END ASC NULLS FIRST,
          CASE WHEN $12::text = 'updated:desc' THEN ${alias}.updated_at END DESC NULLS LAST,
          CASE WHEN $12::text = 'english:asc' THEN ${alias}.english END COLLATE "en-x-icu" ASC,
          CASE WHEN $12::text = 'english:desc' THEN ${alias}.english END COLLATE "en-x-icu" DESC,
          ${alias}.id COLLATE "C" ASC`;

const TRANSLATION_GROUPS_SQL = `WITH ${translationRowsCte('$15')},
groups AS (
  SELECT min(l.key COLLATE "C") AS id, array_agg(l.key ORDER BY l.key COLLATE "C") AS keys,
         array_agg(l.version ORDER BY l.key COLLATE "C") AS versions,
         l.kind, l.english, l.status, l.text, l.sensitive, l.mine, l.ai_doubts, l.ai_note,
         l.ai_words, l.needs_human_review, count(*) AS uses, max(l.updated_at) AS updated_at
    FROM listed l
   GROUP BY l.kind, l.english, l.status, l.text, l.sensitive, l.mine, l.ai_doubts, l.ai_note, l.ai_words,
            l.needs_human_review
  HAVING ($5::text = '' OR count(*) FILTER (WHERE l.area = $5::text) > 0)
     AND ($6::text = '' OR l.kind = $6::text)
     AND ($7::text = '' OR l.status = $7::text)
     AND ($8::text = '' OR count(*) FILTER (WHERE l.claim) > 0)
     AND ($9::text = '' OR l.english LIKE '%{%' OR l.english LIKE '%<%')
     AND ($16::text = '' OR l.ai_doubts <> '{}')
     AND ($17::text = '' OR l.ai_words)
     AND ($10::text = '' OR l.english COLLATE "und-x-icu" ILIKE $10::text
          OR l.text COLLATE "und-x-icu" ILIKE $10::text
          OR count(*) FILTER (WHERE l.key COLLATE "und-x-icu" ILIKE $10::text) > 0)
),
totals AS (
  SELECT count(*) AS all_groups,
         count(*) FILTER (WHERE g.status IN ('missing', 'draft') AND g.ai_doubts IS NULL) AS to_translate,
         count(*) FILTER (WHERE g.status = 'needs-approval' OR g.ai_doubts IS NOT NULL) AS needs_approval,
         count(*) FILTER (WHERE g.status = 'changed') AS english_changed,
         count(*) FILTER (WHERE g.mine) AS my_edits,
         count(*) FILTER (WHERE g.needs_human_review AND g.status <> 'obsolete') AS human_review
    FROM groups g
),
page AS (
  SELECT g.*
    FROM groups g
   WHERE $4::text = 'all'
      OR ($4::text = 'to-translate' AND g.status IN ('missing', 'draft') AND g.ai_doubts IS NULL)
      OR ($4::text = 'needs-approval' AND (g.status = 'needs-approval' OR g.ai_doubts IS NOT NULL))
      OR ($4::text = 'english-changed' AND g.status = 'changed')
      OR ($4::text = 'my-edits' AND g.mine)
      OR ($4::text = 'human-review' AND g.needs_human_review AND g.status <> 'obsolete')
      OR ($4::text = 'ids' AND g.id = ANY ($11::text[]))
   ORDER BY ${TRANSLATION_GROUP_ORDER('g')}
   LIMIT $13::text::int4 OFFSET $14::text::int4
)
SELECT n.all_groups::int4 AS all_groups, n.to_translate::int4 AS to_translate,
       n.needs_approval::int4 AS needs_approval, n.english_changed::int4 AS english_changed,
       n.my_edits::int4 AS my_edits, n.human_review::int4 AS human_review, p.id::text AS id, p.keys::text[] AS keys, p.versions, p.kind,
       p.english, p.status, p.text, p.sensitive, p.mine, p.updated_at, p.ai_doubts, p.ai_note,
       p.ai_words, p.needs_human_review
  FROM totals n
  LEFT JOIN page p ON true
 ORDER BY ${TRANSLATION_GROUP_ORDER('p')}`;

// `ai-draft` among the statuses keeps the AI drafts, whose status is `draft`.
const TRANSLATION_KEY_ROWS_SQL = `WITH ${translationRowsCte('$11')},
kept AS (
  SELECT l.key, l.kind, l.english, l.status, l.text, l.sensitive, l.version, l.updated_at, l.mine,
         l.ai_doubts, l.ai_note, l.ai_words, l.needs_human_review
    FROM listed l
   WHERE (l.status = ANY ($4::text[]) OR ('ai-draft' = ANY ($4::text[]) AND l.ai_doubts IS NOT NULL))
     AND ($5::text = '' OR l.area = $5::text)
     AND ($6::text = '' OR l.mine)
     AND ($7::text = '' OR l.english COLLATE "und-x-icu" ILIKE $7::text
          OR l.text COLLATE "und-x-icu" ILIKE $7::text
          OR l.key COLLATE "und-x-icu" ILIKE $7::text)
),
statuses AS (
  SELECT count(*) FILTER (WHERE l.status = 'missing') AS missing,
         count(*) FILTER (WHERE l.status = 'draft') AS draft,
         count(*) FILTER (WHERE l.status = 'reviewed') AS reviewed,
         count(*) FILTER (WHERE l.status = 'needs-approval') AS needs_approval,
         count(*) FILTER (WHERE l.status = 'changed') AS changed,
         count(*) FILTER (WHERE l.status = 'obsolete') AS obsolete
    FROM listed l
),
totals AS (SELECT count(*) AS total FROM kept),
page AS (
  SELECT r.*
    FROM kept r
   ORDER BY CASE WHEN $8::text = 'updated' THEN r.updated_at END DESC NULLS LAST,
            r.key COLLATE "C"
   LIMIT $9::text::int4 OFFSET $10::text::int4
)
SELECT n.total::int4 AS total, s.missing::int4 AS missing, s.draft::int4 AS draft,
       s.reviewed::int4 AS reviewed, s.needs_approval::int4 AS needs_approval,
       s.changed::int4 AS changed, s.obsolete::int4 AS obsolete, p.key, p.kind, p.english,
       p.status, p.text, p.sensitive, p.version, p.updated_at, p.mine, p.ai_doubts, p.ai_note,
       p.ai_words, p.needs_human_review
  FROM totals n
  JOIN statuses s ON true
  LEFT JOIN page p ON true
 ORDER BY CASE WHEN $8::text = 'updated' THEN p.updated_at END DESC NULLS LAST,
          p.key COLLATE "C"`;

const SELLER_BASIS_SQL = `SELECT q.ord::int4 AS ord, t.id AS type_id, c.id AS certification_id, c.status,
       s.id AS submission_id, s.issuer_id, s.expiry_date::text AS expiry_date, s.type_revision_id,
       d.outcome AS decision_outcome, d.actor_kind AS decision_actor_kind, d.approved_zone, (d.expiry_boundary_at IS NOT NULL) AS has_expiry_boundary,
       tr.requires_expiry, i.state AS issuer_state, t.verification_mode, i.display_name AS issuer_name,
       (ic.submission_id IS NOT NULL) AS verified_with_issuer
  FROM unnest($2::uuid[], $3::text[]) WITH ORDINALITY AS q(seller_id, type_code, ord)
  JOIN "certification"."certification_types" t ON t.market_id = $1 AND t.code = q.type_code
   AND t.status IN ('active', 'inactive')
  JOIN "certification"."seller_certifications" c
    ON c.market_id = $1 AND c.seller_id = q.seller_id AND c.type_id = t.id
   AND c.status NOT IN ('declined', 'revoked')
  LEFT JOIN "certification"."seller_certification_submissions" s
    ON s.market_id = $1 AND s.id = c.approved_submission_id
  LEFT JOIN "certification"."seller_submission_decisions" d ON d.market_id = $1 AND d.submission_id = s.id
  LEFT JOIN "certification"."certification_type_revisions" tr ON tr.market_id = $1 AND tr.id = s.type_revision_id
  LEFT JOIN "certification"."issuers" i ON i.market_id = $1 AND i.id = s.issuer_id
  LEFT JOIN "certification"."seller_issuer_confirmations" ic ON ic.market_id = $1 AND ic.submission_id = s.id`;

// Every row of the published policy revision of each type: the matching against the query's
// categories and handling is done in code (data design 7.3 note: S2 reads the rows of a published
// revision and filters in memory), so no category-id array, and no cap on it, is bound here.
const TYPE_AND_POLICY_SQL = `SELECT t.id AS type_id, t.code, t.verification_mode, tr.id AS type_revision_id,
       tr.default_basis, p.published_revision_id AS policy_revision_id,
       r.selector_kind AS row_selector_kind, r.category_id AS row_category_id,
       r.handling AS row_handling, r.basis AS row_basis
  FROM "certification"."certification_types" t
  LEFT JOIN "certification"."certification_type_revisions" tr
    ON tr.market_id = $1 AND tr.id = t.published_revision_id AND tr.type_id = t.id
  LEFT JOIN "certification"."claim_basis_policies" p ON p.market_id = $1 AND p.type_id = t.id
  LEFT JOIN "certification"."claim_policy_rows" r
    ON r.market_id = $1 AND r.revision_id = p.published_revision_id
 WHERE t.market_id = $1 AND t.code = ANY ($2::text[])
   AND t.status IN ('active', 'inactive')`;

// S3 (slice 14): the coverage entries of approved, current manufacturer revisions of the asked
// type for the asked product revision (M3), joined through the revision's foreign key so the plan
// is an index-only scan of the coverage lookup (data design 7.3 note, 12). The variant is not
// bound: a NULL element cannot be bound in an array (the binder refuses it), so every entry of
// the product is returned and the reader applies the variant rule (`covers`, L1). The boundary is
// the one stored at approval (Hassan L1), as timestamptz text: ISO DateStyle (as `expiry_date`)
// with its UTC offset, so the instant reads the same in any session zone.
const MANUFACTURER_BASIS_SQL = `SELECT q.ord::int4 AS ord, t.code AS type_code, pc.id AS product_certification_id, pc.status,
       rv.id AS revision_id, rv.type_revision_id, tr.requires_expiry, rv.issuer_id,
       rv.expiry_date::text AS expiry_date, dd.outcome AS decision_outcome,
       dd.expiry_boundary_at::text AS expiry_boundary_at,
       i.state AS issuer_state,
       i.display_name AS issuer_name, cv.product_id, cv.product_revision_id, cv.variant_id,
       (pic.revision_id IS NOT NULL) AS verified_with_issuer
  FROM unnest($2::uuid[], $3::uuid[], $4::text[]) WITH ORDINALITY AS q(product_id, product_revision_id, type_code, ord)
  JOIN "certification"."certification_types" t ON t.market_id = $1 AND t.code = q.type_code
   AND t.status IN ('active', 'inactive')
  JOIN "certification"."product_revision_coverage" cv
    ON cv.market_id = $1 AND cv.product_id = q.product_id AND cv.type_id = t.id
   AND cv.product_revision_id = q.product_revision_id
  JOIN "certification"."product_certification_revisions" rv ON rv.market_id = $1 AND rv.id = cv.revision_id
  JOIN "certification"."product_certifications" pc
    ON pc.market_id = $1 AND pc.id = rv.product_certification_id
   AND pc.approved_revision_id = rv.id AND pc.status = 'approved'
  JOIN "certification"."product_revision_decisions" dd ON dd.market_id = $1 AND dd.revision_id = rv.id
  JOIN "certification"."certification_type_revisions" tr ON tr.market_id = $1 AND tr.id = rv.type_revision_id
  JOIN "certification"."issuers" i ON i.market_id = $1 AND i.id = rv.issuer_id
  LEFT JOIN "certification"."product_issuer_confirmations" pic ON pic.market_id = $1 AND pic.revision_id = rv.id`;

// `$2` is a Market `textSearchConfig` (a closed list in the Market schema), `$3` the visitor's
// text (bound, never part of the SQL), then, where there is one, exactly one category, and the page.
// Limit and offset travel as text because the parameter types are uuid and text (cast to int4).
const OFFER_SEARCH_SQL = `SELECT d.offer_id, d.product_id, d.seller_id, d.name, d.short_text,
       d.category_ids::text[] AS category_ids,
       ts_rank(d.search_vector, websearch_to_tsquery($2::regconfig, $3::text)) AS rank
  FROM "search"."offer_documents" d
 WHERE d.market_id = $1
   AND d.search_vector @@ websearch_to_tsquery($2::regconfig, $3::text)
 ORDER BY rank DESC, d.offer_id ASC
 LIMIT $4::text::int4 OFFSET $5::text::int4`;

const OFFER_SEARCH_IN_CATEGORY_SQL = `SELECT d.offer_id, d.product_id, d.seller_id, d.name, d.short_text,
       d.category_ids::text[] AS category_ids,
       ts_rank(d.search_vector, websearch_to_tsquery($2::regconfig, $3::text)) AS rank
  FROM "search"."offer_documents" d
 WHERE d.market_id = $1
   AND d.search_vector @@ websearch_to_tsquery($2::regconfig, $3::text)
   AND d.category_ids && $4::uuid[]
 ORDER BY rank DESC, d.offer_id ASC
 LIMIT $5::text::int4 OFFSET $6::text::int4`;

const OFFER_BROWSE_SQL = `SELECT d.offer_id, d.product_id, d.seller_id, d.name, d.short_text,
       d.category_ids::text[] AS category_ids, 0::int4 AS rank
  FROM "search"."offer_documents" d
 WHERE d.market_id = $1
   AND d.category_ids && $2::uuid[]
 ORDER BY d.name ASC, d.offer_id ASC
 LIMIT $3::text::int4 OFFSET $4::text::int4`;

// The rating boost (buyer reviews and ratings package 5, owner decision N9). The arithmetic is not
// done here: the sync job computes, in TypeScript, `bayes_times_1000` (the Bayesian average of a
// product's stars times 1000) and `boost_ppm` (the relevance factor in millionths, a CHECK keeps it
// within the Market's 10 % cap) and stores them in `search.product_ratings`. A product with no row
// is unrated: factor 1000000 (no change) and, for Top rated, the prior mean (`$4`, times 1000).
// `ts_rank * boost_ppm` moves the text rank by at most 10 %. Mode `top` (the "Top rated" sort)
// orders by `bayes_times_1000` first, then by the same boosted rank; any other mode by the
// boosted rank alone. The rows are the copy reviews' facade fills (empty while reviews or the
// boost are off).
const OFFER_SEARCH_RATED_SQL = `SELECT d.offer_id, d.product_id, d.seller_id, d.name, d.short_text,
       d.category_ids::text[] AS category_ids,
       ts_rank(d.search_vector, websearch_to_tsquery($2::regconfig, $3::text)) AS rank
  FROM "search"."offer_documents" d
  LEFT JOIN "search"."product_ratings" r ON r.market_id = $1 AND r.product_id = d.product_id
 WHERE d.market_id = $1
   AND d.search_vector @@ websearch_to_tsquery($2::regconfig, $3::text)
 ORDER BY CASE WHEN $4::text = 'top' THEN COALESCE(r.bayes_times_1000, $5::text::int4) END DESC NULLS LAST,
          ts_rank(d.search_vector, websearch_to_tsquery($2::regconfig, $3::text)) * COALESCE(r.boost_ppm, 1000000) DESC,
          d.offer_id ASC
 LIMIT $6::text::int4 OFFSET $7::text::int4`;

const OFFER_SEARCH_IN_CATEGORY_RATED_SQL = `SELECT d.offer_id, d.product_id, d.seller_id, d.name, d.short_text,
       d.category_ids::text[] AS category_ids,
       ts_rank(d.search_vector, websearch_to_tsquery($2::regconfig, $3::text)) AS rank
  FROM "search"."offer_documents" d
  LEFT JOIN "search"."product_ratings" r ON r.market_id = $1 AND r.product_id = d.product_id
 WHERE d.market_id = $1
   AND d.search_vector @@ websearch_to_tsquery($2::regconfig, $3::text)
   AND d.category_ids && $4::uuid[]
 ORDER BY CASE WHEN $5::text = 'top' THEN COALESCE(r.bayes_times_1000, $6::text::int4) END DESC NULLS LAST,
          ts_rank(d.search_vector, websearch_to_tsquery($2::regconfig, $3::text)) * COALESCE(r.boost_ppm, 1000000) DESC,
          d.offer_id ASC
 LIMIT $7::text::int4 OFFSET $8::text::int4`;

const OFFER_BROWSE_TOP_RATED_SQL = `SELECT d.offer_id, d.product_id, d.seller_id, d.name, d.short_text,
       d.category_ids::text[] AS category_ids, 0::int4 AS rank
  FROM "search"."offer_documents" d
  LEFT JOIN "search"."product_ratings" r ON r.market_id = $1 AND r.product_id = d.product_id
 WHERE d.market_id = $1
   AND d.category_ids && $2::uuid[]
 ORDER BY COALESCE(r.bayes_times_1000, $3::text::int4) DESC, d.name ASC, d.offer_id ASC
 LIMIT $4::text::int4 OFFSET $5::text::int4`;

// Attribute filters (attributes A7). One statement for a text search or a category browse narrowed by up
// to eight choice groups (a document holds one of a group's facet strings: an empty group is no
// filter) and up to three number ranges (an empty attribute is no range; a range joins the
// document's stored number of that attribute). Variant filters and the price filter (variants V8,
// `$26`/`$27` are the price bounds in minor units, empty for none): a document matches when its own
// facets satisfy every group and no price is asked (product attributes only: stock is not asked,
// as before), or when one of its sell units that is in stock and priced satisfies every group with
// the document's facets and its own axis values, at a price within the bounds. The product is one
// result either way. `$3` empty means a browse (by name); the category
// array empty means no category. The rating boost is joined only when `$22` is not `none`; with
// `$22 = 'top'` the stored Bayesian average orders first, as in the rated statements.
const OFFER_FILTERED_SQL = `SELECT d.offer_id, d.product_id, d.seller_id, d.name, d.short_text,
       d.category_ids::text[] AS category_ids,
       ts_rank(d.search_vector, websearch_to_tsquery($2::regconfig, $3::text)) AS rank
  FROM "search"."offer_documents" d
  LEFT JOIN "search"."offer_document_numbers" n1 ON n1.market_id = $1 AND n1.offer_id = d.offer_id AND n1.attr = $13::text
  LEFT JOIN "search"."offer_document_numbers" n2 ON n2.market_id = $1 AND n2.offer_id = d.offer_id AND n2.attr = $16::text
  LEFT JOIN "search"."offer_document_numbers" n3 ON n3.market_id = $1 AND n3.offer_id = d.offer_id AND n3.attr = $19::text
  LEFT JOIN "search"."product_ratings" r ON r.market_id = $1 AND r.product_id = d.product_id AND $22::text <> 'none'
 WHERE d.market_id = $1
   AND ($3::text = '' OR d.search_vector @@ websearch_to_tsquery($2::regconfig, $3::text))
   AND ($4::uuid[] = '{}'::uuid[] OR d.category_ids && $4::uuid[])
   AND (
        ($26::text = '' AND $27::text = ''
        AND ($5::text[] = '{}'::text[] OR d.facet_codes && $5::text[])
        AND ($6::text[] = '{}'::text[] OR d.facet_codes && $6::text[])
        AND ($7::text[] = '{}'::text[] OR d.facet_codes && $7::text[])
        AND ($8::text[] = '{}'::text[] OR d.facet_codes && $8::text[])
        AND ($9::text[] = '{}'::text[] OR d.facet_codes && $9::text[])
        AND ($10::text[] = '{}'::text[] OR d.facet_codes && $10::text[])
        AND ($11::text[] = '{}'::text[] OR d.facet_codes && $11::text[])
        AND ($12::text[] = '{}'::text[] OR d.facet_codes && $12::text[]))
     OR EXISTS (
        SELECT 1 FROM "search"."offer_variant_documents" v
         WHERE v.market_id = $1 AND v.offer_id = d.offer_id
           AND v.in_stock = true AND v.price_amount >= 0
          AND ($5::text[] = '{}'::text[] OR d.facet_codes && $5::text[] OR v.facet_codes && $5::text[])
          AND ($6::text[] = '{}'::text[] OR d.facet_codes && $6::text[] OR v.facet_codes && $6::text[])
          AND ($7::text[] = '{}'::text[] OR d.facet_codes && $7::text[] OR v.facet_codes && $7::text[])
          AND ($8::text[] = '{}'::text[] OR d.facet_codes && $8::text[] OR v.facet_codes && $8::text[])
          AND ($9::text[] = '{}'::text[] OR d.facet_codes && $9::text[] OR v.facet_codes && $9::text[])
          AND ($10::text[] = '{}'::text[] OR d.facet_codes && $10::text[] OR v.facet_codes && $10::text[])
          AND ($11::text[] = '{}'::text[] OR d.facet_codes && $11::text[] OR v.facet_codes && $11::text[])
          AND ($12::text[] = '{}'::text[] OR d.facet_codes && $12::text[] OR v.facet_codes && $12::text[])
           AND ($26::text = '' OR v.price_amount >= $26::text::int8)
           AND ($27::text = '' OR v.price_amount <= $27::text::int8)))
   AND ($13::text = '' OR (n1.value >= $14::text::numeric AND n1.value <= $15::text::numeric))
   AND ($16::text = '' OR (n2.value >= $17::text::numeric AND n2.value <= $18::text::numeric))
   AND ($19::text = '' OR (n3.value >= $20::text::numeric AND n3.value <= $21::text::numeric))
 ORDER BY CASE WHEN $22::text = 'top' THEN COALESCE(r.bayes_times_1000, $23::text::int4) END DESC NULLS LAST,
          ts_rank(d.search_vector, websearch_to_tsquery($2::regconfig, $3::text)) * COALESCE(r.boost_ppm, 1000000) DESC,
          CASE WHEN $3::text = '' THEN d.name END ASC,
          d.offer_id ASC
 LIMIT $24::text::int4 OFFSET $25::text::int4`;

// The documents of a scope with their facet strings, for counting (the counting is done by the
// caller, so the statement needs no aggregate). Same scope and range rules as above; the choice
// groups are applied by the caller so an attribute's own options can ignore its own filter.
// Variants V8: the limit counts documents (Mojtaba, review of #744): at most `$14` documents of
// the scope, a price asked keeping those with an in-stock unit within the bounds. Each document
// comes once per such unit, with the unit's axis values beside its own facets, or once with null
// unit facets when it has none. The caller counts products, never rows.
const OFFER_FACET_ROWS_SQL = `SELECT s.offer_id, s.product_id, s.facets, v.facet_codes::text[] AS unit_facets
  FROM (SELECT d.offer_id, d.product_id, d.facet_codes::text[] AS facets
          FROM "search"."offer_documents" d
          LEFT JOIN "search"."offer_document_numbers" n1 ON n1.market_id = $1 AND n1.offer_id = d.offer_id AND n1.attr = $5::text
          LEFT JOIN "search"."offer_document_numbers" n2 ON n2.market_id = $1 AND n2.offer_id = d.offer_id AND n2.attr = $8::text
          LEFT JOIN "search"."offer_document_numbers" n3 ON n3.market_id = $1 AND n3.offer_id = d.offer_id AND n3.attr = $11::text
         WHERE d.market_id = $1
           AND (($15::text = '' AND $16::text = '')
             OR EXISTS (
                SELECT 1 FROM "search"."offer_variant_documents" u
                 WHERE u.market_id = $1 AND u.offer_id = d.offer_id
                   AND u.in_stock = true AND u.price_amount >= 0
                   AND ($15::text = '' OR u.price_amount >= $15::text::int8)
                   AND ($16::text = '' OR u.price_amount <= $16::text::int8)))
           AND ($3::text = '' OR d.search_vector @@ websearch_to_tsquery($2::regconfig, $3::text))
           AND ($4::uuid[] = '{}'::uuid[] OR d.category_ids && $4::uuid[])
           AND ($5::text = '' OR (n1.value >= $6::text::numeric AND n1.value <= $7::text::numeric))
           AND ($8::text = '' OR (n2.value >= $9::text::numeric AND n2.value <= $10::text::numeric))
           AND ($11::text = '' OR (n3.value >= $12::text::numeric AND n3.value <= $13::text::numeric))
         ORDER BY d.offer_id ASC
         LIMIT $14::text::int4) s
  LEFT JOIN "search"."offer_variant_documents" v ON v.market_id = $1 AND v.offer_id = s.offer_id
       AND v.in_stock = true AND v.price_amount >= 0
       AND ($15::text = '' OR v.price_amount >= $15::text::int8)
       AND ($16::text = '' OR v.price_amount <= $16::text::int8)
 ORDER BY s.offer_id ASC, v.variant_id ASC`;

// The documents of a text or category scope with the ids the counts need (search 1a): the caller
// counts products, stores and categories, so no aggregate is needed.
const OFFER_SCOPE_ROWS_SQL = `SELECT d.product_id, d.seller_id, d.category_ids::text[] AS category_ids
  FROM "search"."offer_documents" d
 WHERE d.market_id = $1
   AND ($3::text = '' OR d.search_vector @@ websearch_to_tsquery($2::regconfig, $3::text))
   AND ($4::uuid[] = '{}'::uuid[] OR d.category_ids && $4::uuid[])
 ORDER BY d.offer_id ASC
 LIMIT $5::text::int4`;

// The store query (search 1a): stores whose name matches, with at least one indexed Offer.
const STORE_SEARCH_SQL = `SELECT s.seller_id, s.slug, s.name,
       ts_rank(s.search_vector, websearch_to_tsquery($2::regconfig, $3::text)) AS rank
  FROM "search"."store_documents" s
 WHERE s.market_id = $1
   AND s.search_vector @@ websearch_to_tsquery($2::regconfig, $3::text)
   AND EXISTS (SELECT 1 FROM "search"."offer_documents" d WHERE d.market_id = $1 AND d.seller_id = s.seller_id)
 ORDER BY rank DESC, s.seller_id ASC
 LIMIT $4::text::int4 OFFSET $5::text::int4`;

// The stored numbers of some attributes over a scope (their lowest and highest are read by the caller).
const OFFER_NUMBER_ROWS_SQL = `SELECT n.attr, n.value::text AS value
  FROM "search"."offer_documents" d
  JOIN "search"."offer_document_numbers" n ON n.market_id = $1 AND n.offer_id = d.offer_id
  JOIN unnest($5::text[]) AS a(attr) ON n.attr = a.attr
 WHERE d.market_id = $1
   AND ($3::text = '' OR d.search_vector @@ websearch_to_tsquery($2::regconfig, $3::text))
   AND ($4::uuid[] = '{}'::uuid[] OR d.category_ids && $4::uuid[])
 ORDER BY n.offer_id ASC
 LIMIT $6::text::int4`;

// The suggest route (search 1b). `$3` is the prefix query text the application built from letters and
// digits only (`word & word:*`), `$4` the same words restricted to weight A, the name (`word:A`), `$5`,
// `$6` and `$7` are ILIKE patterns it built from the words (name starts with the text, with the first
// word, contains the text). All bound; the visitor's text is never part of the SQL.
// Tier 0: the name starts with the query (literally, or it has every word and starts with the first
// word); 1: the name has every word (stems, punctuation and word order do not matter) or contains
// the text; 2: seller or category only. ts_rank breaks ties. One Offer per product (the best one).
const SUGGEST_TIER = (alias: string): string => `CASE
         WHEN ${alias}.name ~~* $5::text
           OR (${alias}.search_vector @@ to_tsquery($2::regconfig, $4::text) AND ${alias}.name ~~* $6::text) THEN 0
         WHEN ${alias}.search_vector @@ to_tsquery($2::regconfig, $4::text) OR ${alias}.name ~~* $7::text THEN 1
         ELSE 2 END`;

const OFFER_SUGGEST_SQL = `SELECT m.offer_id, m.product_id, m.seller_id, m.name, m.category_ids, m.tier, m.rank
  FROM (SELECT DISTINCT ON (d.product_id) d.offer_id, d.product_id, d.seller_id, d.name,
               d.category_ids::text[] AS category_ids,
               ${SUGGEST_TIER('d')} AS tier,
               ts_rank(d.search_vector, to_tsquery($2::regconfig, $3::text)) AS rank
          FROM "search"."offer_documents" d
         WHERE d.market_id = $1
           AND d.search_vector @@ to_tsquery($2::regconfig, $3::text)
         ORDER BY d.product_id ASC, tier ASC, rank DESC, d.offer_id ASC) m
 ORDER BY m.tier ASC, m.rank DESC, m.name ASC, m.product_id ASC
 LIMIT $8::text::int4`;

const OFFER_SUGGEST_SCOPE_ROWS_SQL = `SELECT DISTINCT ON (d.product_id) d.product_id, d.seller_id, d.category_ids::text[] AS category_ids
  FROM "search"."offer_documents" d
 WHERE d.market_id = $1
   AND d.search_vector @@ to_tsquery($2::regconfig, $3::text)
 ORDER BY d.product_id ASC, d.offer_id ASC
 LIMIT $4::text::int4`;

const STORE_SUGGEST_SQL = `SELECT s.seller_id, s.slug, s.name,
       ${SUGGEST_TIER('s')} AS tier,
       ts_rank(s.search_vector, to_tsquery($2::regconfig, $3::text)) AS rank
  FROM "search"."store_documents" s
 WHERE s.market_id = $1
   AND EXISTS (SELECT 1 FROM "search"."offer_documents" d
                WHERE d.market_id = $1 AND d.seller_id = s.seller_id
                  AND d.search_vector @@ to_tsquery($2::regconfig, $3::text))
 ORDER BY tier ASC, rank DESC, s.name ASC, s.seller_id ASC
 LIMIT $8::text::int4`;

/**
 * The list. `certification` holds S1 (with the badge columns of slice 10), S2 with the policy
 * rows of slice 13 and S3 of slice 14 (data design 7.3).
 */
/** The eight choice groups of `search.offer-filtered` (a group is a text array of facet strings). */
const CHOICE_PARAMS: readonly RawReadParam[] = Array.from({ length: 8 }, (_, index) => ({
  name: `choice${index + 1}`,
  type: 'text[]' as const,
  maxLength: 50,
}));

function parseAuditLogIdRow(row: unknown): AuditLogIdRow {
  return { id: text(asRecord(row).id) };
}

// The admin Activity list (platform.md 11.7). Each arm walks one index in the order of time and
// stops at the rows the page can need, so the size of the log does not matter. The direction is
// part of the text, because an index gives an order only to a plain ORDER BY.
const auditLogWindow = (
  newest: boolean,
  p: { from: number; until: number; cursorAt: number; cursorId: number },
): string => `a.occurred_at >= $${p.from}::text::timestamptz AND a.occurred_at < $${p.until}::text::timestamptz
      AND (a.occurred_at, a.id) ${newest ? '<' : '>'} ($${p.cursorAt}::text::timestamptz, $${p.cursorId}::uuid)`;

const AUDIT_LOG_ABOUT_ARMS = [
  `a.target_type = ANY ($4::text[]) AND a.target_id = $2::uuid::text`,
  `a.after ->> 'sellerId' = $2::uuid::text`,
  `a.before ->> 'sellerId' = $2::uuid::text`,
  `a.action = ANY ($5::text[]) AND (a.after ->> 'ownerSellerId' = $2::uuid::text
        OR a.before ->> 'ownerSellerId' = $2::uuid::text
        OR a.after ->> 'referringSellerId' = $2::uuid::text
        OR a.before ->> 'referringSellerId' = $2::uuid::text)`,
  `$3::text = 'any' AND a.id = $2::uuid`,
  `$3::text = 'any' AND a.actor_id = $2::uuid`,
  `$3::text = 'any' AND a.correlation_id = $2::uuid::text`,
] as const;

const auditLogAboutSql = (newest: boolean): string => {
  const order = newest ? 'DESC' : 'ASC';
  const arm = (match: string): string => `(SELECT a.id, a.occurred_at
    FROM platform.audit_log a
    WHERE a.market_id = $1 AND ${match}
      AND ${auditLogWindow(newest, { from: 14, until: 15, cursorAt: 16, cursorId: 17 })}
      AND ($6::text = 'all' OR a.action = ANY ($7::text[]))
      AND a.actor_type = ANY ($8::text[])
      AND ($9::text = '' OR a.actor_id::text = $9::text)
      AND ($10::text = '' OR a.target_type = $10::text)
      AND ($11::text = '' OR a.target_id = $11::text)
      AND ($12::text = '' OR a.correlation_id = $12::text)
      AND ($13::text = '' OR a.target_id = $13::text
        OR a.after ->> 'sellerId' = $13::text OR a.before ->> 'sellerId' = $13::text
        OR a.after ->> 'ownerSellerId' = $13::text OR a.before ->> 'ownerSellerId' = $13::text
        OR a.after ->> 'referringSellerId' = $13::text OR a.before ->> 'referringSellerId' = $13::text)
    ORDER BY a.occurred_at ${order}, a.id ${order}
    LIMIT $18::text::int4)`;
  return `WITH matched AS (
  ${AUDIT_LOG_ABOUT_ARMS.map(arm).join('\n  UNION\n  ')}
)
SELECT m.id::text AS id FROM matched m
ORDER BY m.occurred_at ${order}, m.id ${order}
LIMIT $19::text::int4 OFFSET $20::text::int4`;
};

const auditLogActionsSql = (newest: boolean): string => {
  const order = newest ? 'DESC' : 'ASC';
  return `SELECT m.id::text AS id
FROM unnest($2::text[]) AS w (action)
CROSS JOIN LATERAL (
  SELECT a.id, a.occurred_at
  FROM platform.audit_log a
  WHERE a.market_id = $1 AND a.action = w.action
      AND ${auditLogWindow(newest, { from: 5, until: 6, cursorAt: 7, cursorId: 8 })}
      AND a.actor_type = ANY ($3::text[])
      AND ($4::text = '' OR a.target_type = $4::text)
  ORDER BY a.occurred_at ${order}, a.id ${order}
  LIMIT $9::text::int4
) m
ORDER BY m.occurred_at ${order}, m.id ${order}
LIMIT $10::text::int4 OFFSET $11::text::int4`;
};

// The Activity of one subject, today a seller (platform.md 11.7). Every row of the subject is read:
// the tab sorts by action too and counts each view, and one seller has few rows of the log. An arm
// is one index range; `UNION` keeps a row that two arms find once.
const AUDIT_SUBJECT_ARMS = [
  `a.target_type = ANY ($3::text[]) AND a.target_id = $2::uuid::text`,
  `a.after ->> 'sellerId' = $2::uuid::text AND a.target_type = ANY ($4::text[])`,
  `a.before ->> 'sellerId' = $2::uuid::text AND a.target_type = ANY ($4::text[])`,
  `a.action = ANY ($5::text[]) AND a.target_type = ANY ($4::text[])
      AND (a.after ->> 'ownerSellerId' = $2::uuid::text
        OR a.before ->> 'ownerSellerId' = $2::uuid::text
        OR a.after ->> 'referringSellerId' = $2::uuid::text
        OR a.before ->> 'referringSellerId' = $2::uuid::text)`,
] as const;
const AUDIT_SUBJECT_MATCHED = `WITH matched AS (
  ${AUDIT_SUBJECT_ARMS.map(
    (match) => `(SELECT a.id, a.occurred_at, a.action
    FROM platform.audit_log a
    WHERE a.market_id = $1 AND ${match}
      AND ($6::text = 'all' OR a.action = ANY ($7::text[]))
      AND a.actor_type = ANY ($8::text[])
      AND a.occurred_at >= $9::text::timestamptz AND a.occurred_at < $10::text::timestamptz)`,
  ).join('\n  UNION\n  ')}
)`;
const AUDIT_SUBJECT_COUNT_SQL = `${AUDIT_SUBJECT_MATCHED}
SELECT count(*)::text AS count FROM matched m`;
const AUDIT_SUBJECT_PAGE_SQL = `${AUDIT_SUBJECT_MATCHED}
SELECT m.id::text AS id FROM matched m
ORDER BY
  CASE WHEN $11::text = 'action-asc' THEN m.action END ASC,
  CASE WHEN $11::text = 'action-desc' THEN m.action END DESC,
  CASE WHEN $11::text = 'occurred-asc' THEN m.occurred_at END ASC,
  CASE WHEN $11::text = 'occurred-asc' THEN m.id END ASC,
  m.occurred_at DESC, m.id DESC
LIMIT $12::text::int4 OFFSET $13::text::int4`;
const AUDIT_SUBJECT_PARAMS = [
  { name: 'subject', type: 'uuid' },
  { name: 'targetTypes', type: 'text[]', maxLength: 100 },
  { name: 'sideTargetTypes', type: 'text[]', maxLength: 100 },
  { name: 'rareSellerActions', type: 'text[]', maxLength: 100 },
  { name: 'actionScope', type: 'text' },
  { name: 'actions', type: 'text[]', maxLength: 1000 },
  { name: 'actorTypes', type: 'text[]', maxLength: 3 },
  { name: 'from', type: 'text' },
  { name: 'until', type: 'text' },
] as const;
const AUDIT_SUBJECT_REASON =
  'the audit rows of one seller, also where only a side names it: a UNION of one index range per place, two of them expression indexes on jsonb; neither is in Prisma';

const AUDIT_LOG_WINDOW_PARAMS = [
  { name: 'from', type: 'text' },
  { name: 'until', type: 'text' },
  { name: 'cursorAt', type: 'text' },
  { name: 'cursorId', type: 'uuid' },
  { name: 'reachRows', type: 'text' },
  { name: 'limit', type: 'text' },
  { name: 'offset', type: 'text' },
] as const;
const AUDIT_LOG_ABOUT_PARAMS = [
  { name: 'subject', type: 'uuid' },
  { name: 'reach', type: 'text' },
  { name: 'targetTypes', type: 'text[]', maxLength: 1000 },
  { name: 'rareSellerActions', type: 'text[]', maxLength: 100 },
  { name: 'actionScope', type: 'text' },
  { name: 'actions', type: 'text[]', maxLength: 1000 },
  { name: 'actorTypes', type: 'text[]', maxLength: 3 },
  { name: 'actorId', type: 'text' },
  { name: 'targetType', type: 'text' },
  { name: 'targetId', type: 'text' },
  { name: 'correlationId', type: 'text' },
  { name: 'alsoSeller', type: 'text' },
  ...AUDIT_LOG_WINDOW_PARAMS,
] as const;
const AUDIT_LOG_ACTIONS_PARAMS = [
  { name: 'actions', type: 'text[]', maxLength: 1000 },
  { name: 'actorTypes', type: 'text[]', maxLength: 3 },
  { name: 'targetType', type: 'text' },
  ...AUDIT_LOG_WINDOW_PARAMS,
] as const;
const AUDIT_LOG_ABOUT_REASON =
  'the audit rows about one seller or one pasted id: a UNION of one ordered, limited index range per place that can hold the id, two of them expression indexes on jsonb; neither is in Prisma';
const AUDIT_LOG_ACTIONS_REASON =
  'the audit rows of a list of actions: one ordered, limited index range per action (LATERAL), so a rare action over all time never walks the log; LATERAL is not in Prisma';

/** The three range slots (attribute code, lower and upper bound as decimal text). */
const RANGE_PARAMS: readonly RawReadParam[] = [1, 2, 3].flatMap((slot) => [
  { name: `range${slot}Attr`, type: 'text' as const },
  { name: `range${slot}Min`, type: 'text' as const },
  { name: `range${slot}Max`, type: 'text' as const },
]);

export const RAW_READ_STATEMENTS: readonly RawReadEntry[] = [
  {
    id: 'certification.seller-basis',
    owner: 'certification',
    reason:
      'evaluateClaims decides the seller basis from one statement, one snapshot (design 4.2 rule 2); Prisma include sends one query per relation level',
    design: 'docs/design/data/certification.md 7.2, 7.3 (S1; badge columns from slice 10)',
    sql: SELLER_BASIS_SQL,
    params: [
      { name: 'sellerIds', type: 'uuid[]', maxLength: 100, group: 'pairs' },
      { name: 'typeCodes', type: 'text[]', maxLength: 100, group: 'pairs' },
    ],
    parseRow: (raw): SellerBasisRow => {
      const row = asRecord(raw);
      return {
        ord: position(row['ord']),
        typeId: text(row['type_id']),
        certificationId: text(row['certification_id']),
        status: text(row['status']),
        submissionId: textOrNull(row['submission_id']),
        issuerId: textOrNull(row['issuer_id']),
        expiryDate: textOrNull(row['expiry_date']),
        typeRevisionId: textOrNull(row['type_revision_id']),
        decisionOutcome: textOrNull(row['decision_outcome']),
        decisionActorKind: textOrNull(row['decision_actor_kind']),
        approvedZone: textOrNull(row['approved_zone']),
        hasExpiryBoundary: flag(row['has_expiry_boundary']),
        requiresExpiry: flagOrNull(row['requires_expiry']),
        issuerState: textOrNull(row['issuer_state']),
        verificationMode: text(row['verification_mode']),
        issuerName: textOrNull(row['issuer_name']),
        verifiedWithIssuer: flag(row['verified_with_issuer']),
      };
    },
  },
  {
    id: 'certification.type-and-policy',
    owner: 'certification',
    reason:
      'evaluateClaims reads the type, its published revision and its published policy rows in one statement, one snapshot (design 4.2 rule 2)',
    design: 'docs/design/data/certification.md 7.2, 7.3 (S2; rows filtered in code, slice 13)',
    sql: TYPE_AND_POLICY_SQL,
    params: [{ name: 'typeCodes', type: 'text[]', maxLength: 100 }],
    parseRow: (raw): TypeAndPolicyRow => {
      const row = asRecord(raw);
      return {
        typeId: text(row['type_id']),
        code: text(row['code']),
        verificationMode: text(row['verification_mode']),
        typeRevisionId: textOrNull(row['type_revision_id']),
        defaultBasis: textOrNull(row['default_basis']),
        policyRevisionId: textOrNull(row['policy_revision_id']),
        rowSelectorKind: textOrNull(row['row_selector_kind']),
        rowCategoryId: textOrNull(row['row_category_id']),
        rowHandling: textOrNull(row['row_handling']),
        rowBasis: textOrNull(row['row_basis']),
      };
    },
  },
  {
    id: 'certification.manufacturer-basis',
    owner: 'certification',
    reason:
      'evaluateClaims decides the manufacturer basis from one statement, one snapshot (design 4.2 rule 2, step 6); Prisma include sends one query per relation level',
    design: 'docs/design/data/certification.md 7.2, 7.3 (S3; variant matched in code, slice 14)',
    sql: MANUFACTURER_BASIS_SQL,
    params: [
      { name: 'productIds', type: 'uuid[]', maxLength: 100, group: 'triples' },
      { name: 'productRevisionIds', type: 'uuid[]', maxLength: 100, group: 'triples' },
      { name: 'typeCodes', type: 'text[]', maxLength: 100, group: 'triples' },
    ],
    parseRow: (raw): ManufacturerBasisRow => {
      const row = asRecord(raw);
      return {
        ord: position(row['ord']),
        typeCode: text(row['type_code']),
        productCertificationId: text(row['product_certification_id']),
        status: text(row['status']),
        revisionId: text(row['revision_id']),
        typeRevisionId: text(row['type_revision_id']),
        requiresExpiry: flag(row['requires_expiry']),
        issuerId: text(row['issuer_id']),
        expiryDate: textOrNull(row['expiry_date']),
        decisionOutcome: text(row['decision_outcome']),
        expiryBoundaryAt: textOrNull(row['expiry_boundary_at']),
        issuerState: text(row['issuer_state']),
        issuerName: text(row['issuer_name']),
        productId: text(row['product_id']),
        productRevisionId: text(row['product_revision_id']),
        variantId: textOrNull(row['variant_id']),
        verifiedWithIssuer: flag(row['verified_with_issuer']),
      };
    },
  },
  {
    id: 'search.offer-search',
    owner: 'search',
    reason:
      'full-text search with websearch_to_tsquery, @@ and ts_rank on the offer_documents GIN index; Prisma has no ranked text search',
    design: 'docs/modules/search/search.md',
    sql: OFFER_SEARCH_SQL,
    params: [
      { name: 'textSearchConfig', type: 'text' },
      { name: 'query', type: 'text' },
      { name: 'limit', type: 'text' },
      { name: 'offset', type: 'text' },
    ],
    parseRow: parseOfferSearchRow,
  },
  {
    id: 'search.offer-search-in-category',
    owner: 'search',
    reason:
      'full-text search in one category and its subcategories with websearch_to_tsquery, @@ and ts_rank on the offer_documents GIN index; Prisma has no ranked text search',
    design: 'docs/modules/search/search.md',
    sql: OFFER_SEARCH_IN_CATEGORY_SQL,
    params: [
      { name: 'textSearchConfig', type: 'text' },
      { name: 'query', type: 'text' },
      { name: 'categoryIds', type: 'uuid[]', maxLength: 1000 },
      { name: 'limit', type: 'text' },
      { name: 'offset', type: 'text' },
    ],
    parseRow: parseOfferSearchRow,
  },
  {
    id: 'search.offer-browse',
    owner: 'search',
    reason:
      'browse by a category and its subcategories over the category GIN index (&& overlap); Prisma has no array overlap',
    design: 'docs/modules/search/search.md',
    sql: OFFER_BROWSE_SQL,
    params: [
      { name: 'categoryIds', type: 'uuid[]', maxLength: 1000 },
      { name: 'limit', type: 'text' },
      { name: 'offset', type: 'text' },
    ],
    parseRow: parseOfferSearchRow,
  },
  {
    id: 'search.offer-search-rated',
    owner: 'search',
    reason:
      'full-text search ranked by ts_rank times the stored rating factor (at most 10 %), or ordered by the stored Bayesian average for Top rated; Prisma has no ranked text search',
    design: 'docs/modules/search/search.md',
    sql: OFFER_SEARCH_RATED_SQL,
    params: [
      { name: 'textSearchConfig', type: 'text' },
      { name: 'query', type: 'text' },
      { name: 'mode', type: 'text' },
      { name: 'priorMeanTimes1000', type: 'text' },
      { name: 'limit', type: 'text' },
      { name: 'offset', type: 'text' },
    ],
    parseRow: parseOfferSearchRow,
  },
  {
    id: 'search.offer-search-in-category-rated',
    owner: 'search',
    reason:
      'the category full-text search with the same stored rating factor or Top rated order; Prisma has no ranked text search',
    design: 'docs/modules/search/search.md',
    sql: OFFER_SEARCH_IN_CATEGORY_RATED_SQL,
    params: [
      { name: 'textSearchConfig', type: 'text' },
      { name: 'query', type: 'text' },
      { name: 'categoryIds', type: 'uuid[]', maxLength: 1000 },
      { name: 'mode', type: 'text' },
      { name: 'priorMeanTimes1000', type: 'text' },
      { name: 'limit', type: 'text' },
      { name: 'offset', type: 'text' },
    ],
    parseRow: parseOfferSearchRow,
  },
  {
    id: 'search.offer-browse-top-rated',
    owner: 'search',
    reason:
      'a category browse ordered by the stored Bayesian average of the product stars over the category GIN index (&& overlap); Prisma has no array overlap',
    design: 'docs/modules/search/search.md',
    sql: OFFER_BROWSE_TOP_RATED_SQL,
    params: [
      { name: 'categoryIds', type: 'uuid[]', maxLength: 1000 },
      { name: 'priorMeanTimes1000', type: 'text' },
      { name: 'limit', type: 'text' },
      { name: 'offset', type: 'text' },
    ],
    parseRow: parseOfferSearchRow,
  },
  {
    id: 'search.offer-filtered',
    owner: 'search',
    reason:
      'full-text search or category browse narrowed by facet arrays (&& overlap) and number ranges over the offer_documents GIN indexes; Prisma has no ranked text search or array overlap',
    design: 'docs/modules/search/search.md',
    sql: OFFER_FILTERED_SQL,
    params: [
      { name: 'textSearchConfig', type: 'text' },
      { name: 'query', type: 'text' },
      { name: 'categoryIds', type: 'uuid[]', maxLength: 1000 },
      ...CHOICE_PARAMS,
      ...RANGE_PARAMS,
      { name: 'mode', type: 'text' },
      { name: 'priorMeanTimes1000', type: 'text' },
      { name: 'limit', type: 'text' },
      { name: 'offset', type: 'text' },
      { name: 'priceMin', type: 'text' },
      { name: 'priceMax', type: 'text' },
    ],
    parseRow: parseOfferSearchRow,
  },
  {
    id: 'search.offer-facet-rows',
    owner: 'search',
    reason:
      'the documents of a text or category scope with their facet strings, for counting in the caller; full-text search and array overlap are not in Prisma',
    design: 'docs/modules/search/search.md',
    sql: OFFER_FACET_ROWS_SQL,
    params: [
      { name: 'textSearchConfig', type: 'text' },
      { name: 'query', type: 'text' },
      { name: 'categoryIds', type: 'uuid[]', maxLength: 1000 },
      ...RANGE_PARAMS,
      { name: 'limit', type: 'text' },
      { name: 'priceMin', type: 'text' },
      { name: 'priceMax', type: 'text' },
    ],
    parseRow: parseOfferFacetRow,
  },
  {
    id: 'search.offer-scope-rows',
    owner: 'search',
    reason:
      'the documents of a text or category scope with product, seller and category ids, counted by the caller for the total, the store count and "In categories"; full-text search and array overlap are not in Prisma',
    design: 'docs/modules/search/search.md',
    sql: OFFER_SCOPE_ROWS_SQL,
    params: [
      { name: 'textSearchConfig', type: 'text' },
      { name: 'query', type: 'text' },
      { name: 'categoryIds', type: 'uuid[]', maxLength: 1000 },
      { name: 'limit', type: 'text' },
    ],
    parseRow: parseOfferScopeRow,
  },
  {
    id: 'search.store-search',
    owner: 'search',
    reason:
      'full-text search over the store names with websearch_to_tsquery, @@ and ts_rank on the store_documents GIN index; Prisma has no ranked text search',
    design: 'docs/modules/search/search.md',
    sql: STORE_SEARCH_SQL,
    params: [
      { name: 'textSearchConfig', type: 'text' },
      { name: 'query', type: 'text' },
      { name: 'limit', type: 'text' },
      { name: 'offset', type: 'text' },
    ],
    parseRow: parseStoreSearchRow,
  },
  {
    id: 'search.offer-suggest',
    owner: 'search',
    reason:
      'the suggest route: prefix full-text match (to_tsquery with :* on the last word) over offer_documents, one Offer per product, ordered by name tier (starts with, has every word, other) then ts_rank; Prisma has no ranked text search',
    design: 'docs/modules/search/search.md',
    sql: OFFER_SUGGEST_SQL,
    params: [
      { name: 'textSearchConfig', type: 'text' },
      { name: 'query', type: 'text' },
      { name: 'nameQuery', type: 'text' },
      { name: 'startsWith', type: 'text' },
      { name: 'firstWordStarts', type: 'text' },
      { name: 'contains', type: 'text' },
      { name: 'limit', type: 'text' },
    ],
    parseRow: parseOfferSuggestRow,
  },
  {
    id: 'search.offer-suggest-scope-rows',
    owner: 'search',
    reason:
      'one row per matching product (its first Offer) with seller and category ids, counted by the caller for the suggest total; full-text search is not in Prisma',
    design: 'docs/modules/search/search.md',
    sql: OFFER_SUGGEST_SCOPE_ROWS_SQL,
    params: [
      { name: 'textSearchConfig', type: 'text' },
      { name: 'query', type: 'text' },
      { name: 'limit', type: 'text' },
    ],
    parseRow: parseOfferScopeRow,
  },
  {
    id: 'search.store-suggest',
    owner: 'search',
    reason:
      'the suggest route: stores with an indexed Offer that matches the prefix query, ordered by name-starts-with, name-contains, other, then ts_rank; full-text search is not in Prisma',
    design: 'docs/modules/search/search.md',
    sql: STORE_SUGGEST_SQL,
    params: [
      { name: 'textSearchConfig', type: 'text' },
      { name: 'query', type: 'text' },
      { name: 'nameQuery', type: 'text' },
      { name: 'startsWith', type: 'text' },
      { name: 'firstWordStarts', type: 'text' },
      { name: 'contains', type: 'text' },
      { name: 'limit', type: 'text' },
    ],
    parseRow: parseStoreSuggestRow,
  },
  {
    id: 'search.offer-number-rows',
    owner: 'search',
    reason:
      'the stored numbers of some attributes over a text or category scope, for the bounds of a range filter; full-text search and array overlap are not in Prisma',
    design: 'docs/modules/search/search.md',
    sql: OFFER_NUMBER_ROWS_SQL,
    params: [
      { name: 'textSearchConfig', type: 'text' },
      { name: 'query', type: 'text' },
      { name: 'categoryIds', type: 'uuid[]', maxLength: 1000 },
      { name: 'attrs', type: 'text[]', maxLength: 20 },
      { name: 'limit', type: 'text' },
    ],
    parseRow: parseOfferNumberRow,
  },
  {
    id: 'languages.translation-groups',
    owner: 'languages',
    reason:
      'the Translations list at 37,000 keys per language: keys that share an English text and a translation are one row, counted per view and paged; a GROUP BY over a LEFT JOIN is not in Prisma',
    design: 'docs/modules/languages/notes.md',
    sql: TRANSLATION_GROUPS_SQL,
    params: [
      { name: 'language', type: 'text' },
      { name: 'viewer', type: 'uuid' },
      { name: 'view', type: 'text' },
      { name: 'area', type: 'text' },
      { name: 'kind', type: 'text' },
      { name: 'status', type: 'text' },
      { name: 'claim', type: 'text' },
      { name: 'placeholders', type: 'text' },
      { name: 'search', type: 'text' },
      { name: 'ids', type: 'text[]', maxLength: 200 },
      { name: 'order', type: 'text' },
      { name: 'limit', type: 'text' },
      { name: 'offset', type: 'text' },
      { name: 'kinds', type: 'text[]', maxLength: 5 },
      { name: 'doubt', type: 'text' },
      { name: 'unedited', type: 'text' },
    ],
    parseRow: parseTranslationGroupPageRow,
  },
  {
    id: 'languages.translation-rows',
    owner: 'languages',
    reason:
      'the translations of a language per key, with the keys that have none, counted per status and paged; a LEFT JOIN sorted by its right side with counts of the same rows is not in Prisma',
    design: 'docs/modules/languages/notes.md',
    sql: TRANSLATION_KEY_ROWS_SQL,
    params: [
      { name: 'language', type: 'text' },
      { name: 'viewer', type: 'uuid' },
      { name: 'statuses', type: 'text[]', maxLength: 7 },
      { name: 'area', type: 'text' },
      { name: 'mine', type: 'text' },
      { name: 'search', type: 'text' },
      { name: 'order', type: 'text' },
      { name: 'limit', type: 'text' },
      { name: 'offset', type: 'text' },
      { name: 'kinds', type: 'text[]', maxLength: 5 },
    ],
    parseRow: parseTranslationKeyPageRow,
  },
  {
    id: 'platform.audit-log-about-newest',
    owner: 'platform',
    reason: AUDIT_LOG_ABOUT_REASON,
    design: 'docs/design/data/platform.md',
    sql: auditLogAboutSql(true),
    params: AUDIT_LOG_ABOUT_PARAMS,
    parseRow: parseAuditLogIdRow,
  },
  {
    id: 'platform.audit-log-about-oldest',
    owner: 'platform',
    reason: AUDIT_LOG_ABOUT_REASON,
    design: 'docs/design/data/platform.md',
    sql: auditLogAboutSql(false),
    params: AUDIT_LOG_ABOUT_PARAMS,
    parseRow: parseAuditLogIdRow,
  },
  {
    id: 'platform.audit-log-actions-newest',
    owner: 'platform',
    reason: AUDIT_LOG_ACTIONS_REASON,
    design: 'docs/design/data/platform.md',
    sql: auditLogActionsSql(true),
    params: AUDIT_LOG_ACTIONS_PARAMS,
    parseRow: parseAuditLogIdRow,
  },
  {
    id: 'platform.audit-log-actions-oldest',
    owner: 'platform',
    reason: AUDIT_LOG_ACTIONS_REASON,
    design: 'docs/design/data/platform.md',
    sql: auditLogActionsSql(false),
    params: AUDIT_LOG_ACTIONS_PARAMS,
    parseRow: parseAuditLogIdRow,
  },
  {
    id: 'platform.audit-subject-page',
    owner: 'platform',
    reason: AUDIT_SUBJECT_REASON,
    design: 'docs/design/data/platform.md',
    sql: AUDIT_SUBJECT_PAGE_SQL,
    params: [
      ...AUDIT_SUBJECT_PARAMS,
      { name: 'order', type: 'text' },
      { name: 'limit', type: 'text' },
      { name: 'offset', type: 'text' },
    ],
    parseRow: parseAuditLogIdRow,
  },
  {
    id: 'platform.audit-subject-count',
    owner: 'platform',
    reason: AUDIT_SUBJECT_REASON,
    design: 'docs/design/data/platform.md',
    sql: AUDIT_SUBJECT_COUNT_SQL,
    params: AUDIT_SUBJECT_PARAMS,
    parseRow: (raw): AuditSubjectCountRow => {
      const count = Number(text(asRecord(raw)['count']));
      if (!Number.isSafeInteger(count)) throw new Error('raw read row: count is not a number');
      return { count };
    },
  },
];
