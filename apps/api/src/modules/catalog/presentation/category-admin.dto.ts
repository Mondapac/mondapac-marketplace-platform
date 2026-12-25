import { ApiProperty } from '@nestjs/swagger';
import {
  CatalogueRequestRef,
  CatalogueReviewBody,
  NOTE_DESCRIPTION,
  REQUEST_DESCRIPTION,
} from './catalogue-review.dto';

// Answers of the admin category read routes (categories package C1). Ids, slugs, names and counts;
// never an account id of a seller or a permission key.

export class CategoryNameBody {
  @ApiProperty({ description: 'A BCP 47 locale code.' }) locale!: string;
  @ApiProperty() name!: string;
}

export class CategoryCountsBody {
  @ApiProperty({ description: 'Live products (published, with a listed Offer) in the subtree.' })
  liveProducts!: number;
  @ApiProperty({ description: 'Live products that name this category itself.' })
  liveProductsDirect!: number;
  @ApiProperty({ description: 'Non-deleted Offers on the products of the subtree.' })
  offers!: number;
}

export class CategoryRowBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) parentId!: string | null;
  @ApiProperty() slug!: string;
  @ApiProperty({ enum: ['active', 'hidden', 'merged', 'archived'] }) status!: string;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) mergedIntoId!: string | null;
  @ApiProperty({ type: [CategoryNameBody] }) names!: CategoryNameBody[];
  @ApiProperty({ description: '0 for a department.' }) depth!: number;
  @ApiProperty({ description: 'Place among the siblings, from 0, in the order the editor set.' })
  position!: number;
  @ApiProperty({ description: 'False: the category stays out of the main menu.' })
  showInMenu!: boolean;
  @ApiProperty({ description: 'The version of this category.' }) version!: number;
  @ApiProperty({ type: CategoryCountsBody }) counts!: CategoryCountsBody;
}

export class ActionAnswerDetailsBody {
  @ApiProperty({
    required: false,
    type: [String],
    description: 'access.permission-missing: the permission keys the caller lacks.',
  })
  missing?: string[];
  @ApiProperty({ required: false, description: "category.depth-exceeded: the Market's limit." })
  max?: number;
  @ApiProperty({
    required: false,
    description: 'category.parent-hidden: the category to show first.',
  })
  parentId?: string;
  @ApiProperty({
    required: false,
    type: [String],
    description: 'category.required-locale-missing: the required locales with no name.',
  })
  locales?: string[];
  @ApiProperty({ required: false, description: 'category.has-subcategories: live subcategories.' })
  count?: number;
  @ApiProperty({
    required: false,
    enum: ['not-hidden', 'seeded', 'shown', 'has-subcategories', 'has-products'],
    description: 'category.not-discardable: the first rule that keeps the category.',
  })
  because?: string;
}

export class ActionAnswerBody {
  @ApiProperty() allowed!: boolean;
  @ApiProperty({
    required: false,
    description:
      'Why it is not allowed: a missing key, an acting-as session, then the code the write itself ' +
      'would answer. Advisory: the write checks everything again.',
    enum: [
      'access.permission-missing',
      'access.acting-as-refused',
      'category.not-editable',
      'category.depth-exceeded',
      'category.already-hidden',
      'category.not-hidden',
      'category.parent-hidden',
      'category.required-locale-missing',
      'category.reorder-edge',
      'category.has-subcategories',
      'category.no-products',
      'category.move-in-progress',
      'category.not-discardable',
    ],
  })
  denial?: string;
  @ApiProperty({ required: false, type: ActionAnswerDetailsBody })
  details?: ActionAnswerDetailsBody;
}

/** A row of the admin list: the category and the feature set it ends up with (attributes A4). */
export class CategoryTreeRowBody extends CategoryRowBody {
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description:
      "The effective feature set: its own, else the nearest ancestor's; null when none holds one.",
  })
  featureSetId!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The code of that feature set; null with no feature set or when it is not readable.',
  })
  featureSetCode!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'The category that holds it: this one or an ancestor; null with no feature set.',
  })
  featureSetFromCategoryId!: string | null;
  @ApiProperty({
    description: 'True when the feature set comes from an ancestor; false when own or none.',
  })
  inherited!: boolean;
}

export class CategoryTreeBody {
  @ApiProperty({ description: 'The version of the Market tree.' }) treeVersion!: number;
  @ApiProperty({
    type: CatalogueReviewBody,
    description:
      'Whether a create, move or reorder is reviewed after and a discard, merge or archive waits ' +
      'for approval in this Market (Admin Inbox › System requests): the dialogs then ask for a note.',
  })
  review!: CatalogueReviewBody;
  @ApiProperty() defaultLocale!: string;
  @ApiProperty({ type: [String] }) supportedLocales!: string[];
  @ApiProperty({ type: [String], description: 'Locales every category needs a name in.' })
  requiredLocales!: string[];
  @ApiProperty({
    description:
      "The Market's deepest category level (a department is level 1). A move or merge may not pass it.",
  })
  maxDepth!: number;
  @ApiProperty({ description: 'False when the counts hit their time bound: they are "at least".' })
  complete!: boolean;
  @ApiProperty({
    type: [CategoryTreeRowBody],
    description:
      'Depth first, siblings in order. With the `featureSetId` query, only the categories whose ' +
      'effective feature set it is (parents are not added back).',
  })
  categories!: CategoryTreeRowBody[];
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'object' },
    description: 'Action code to { allowed, denial?, details? } for the page.',
  })
  actions!: Record<string, ActionAnswerBody>;
}

export class CategoryPathEntryBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ nullable: true, type: String }) name!: string | null;
}

export class CategoryRevisionBody {
  @ApiProperty() revisionNo!: number;
  @ApiProperty({ description: 'created, renamed, moved, merged or archived.' })
  changeKind!: string;
  @ApiProperty({ enum: ['seed', 'admin'] }) authorKind!: string;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) authorAccountId!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) parentId!: string | null;
  @ApiProperty({ type: [CategoryNameBody] }) names!: CategoryNameBody[];
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class CategoryTextBody {
  @ApiProperty({ description: 'A BCP 47 locale code.' }) locale!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) shortDescription!: string | null;
  @ApiProperty({ type: [String] }) keywords!: string[];
}

export class CategorySeoBody {
  @ApiProperty({ nullable: true, type: String, description: 'English only, at most 60.' })
  title!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'English only, at most 160.' })
  description!: string | null;
  @ApiProperty() noindex!: boolean;
}

export class CategoryEditDetailsBody {
  @ApiProperty({
    type: [CategoryTextBody],
    description: 'Per locale; a locale not listed is Missing.',
  })
  texts!: CategoryTextBody[];
  @ApiProperty({ type: CategorySeoBody }) seo!: CategorySeoBody;
  @ApiProperty() showInMenu!: boolean;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) imageId!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'The category whose Hide hid this one; null when hidden on its own.',
  })
  hiddenById!: string | null;
}

export class CategoryDetailBody {
  @ApiProperty({ type: CategoryRowBody }) category!: CategoryRowBody;
  @ApiProperty({ type: [CategoryPathEntryBody], description: 'Root first, the category last.' })
  path!: CategoryPathEntryBody[];
  @ApiProperty({ type: [String] }) requiredLocales!: string[];
  @ApiProperty({ type: [String], description: 'Required locales with no name yet.' })
  missingLocales!: string[];
  @ApiProperty({ type: [CategoryRevisionBody], description: 'Newest first, at most 200.' })
  revisions!: CategoryRevisionBody[];
  @ApiProperty() complete!: boolean;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'object' },
    description:
      'Action code to { allowed, denial?, details? } for this category: create-child, rename, ' +
      'change-slug, reorder, hide, show, discard, move, merge, archive and move-products, each ' +
      'with the exact reason it is refused.',
  })
  actions!: Record<string, ActionAnswerBody>;
  @ApiProperty({ type: CategoryEditDetailsBody, description: 'What the edit form starts from.' })
  details!: CategoryEditDetailsBody;
  @ApiProperty({ description: 'The tree version a structural change of this category must name.' })
  treeVersion!: number;
  @ApiProperty({
    type: CatalogueReviewBody,
    description:
      'Whether a details save is reviewed in this Market: the form then asks for a note.',
  })
  review!: CatalogueReviewBody;
}

export class ImpactBlockerBody {
  @ApiProperty({
    description: 'The refusal code the change would answer.',
    enum: [
      'category.not-editable',
      'category.has-subcategories',
      'category.only-platform-category',
      'category.referenced-by-policy',
      'category.check-unavailable',
      'category.impact-too-large',
      'category.cycle',
      'category.depth-exceeded',
      'category.sibling-name-taken',
      'category.products-on-upper-level',
      'category.move-unchanged',
      'category.parent-not-found',
      'category.target-not-found',
    ],
  })
  code!: string;
  @ApiProperty({
    required: false,
    type: Object,
    description:
      'Its numbers, as on the refusal: total, max, typeCodes (certificate types) or fields.',
  })
  details?: Record<string, unknown>;
}

export class CategoryTaxChangeBody {
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null: the seller must choose.' })
  from!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Null: the seller must choose.' })
  to!: string | null;
}

export class CategoryTaxEffectBody {
  @ApiProperty({ description: 'Live categories whose new products would start with another tax.' })
  categoriesChanged!: number;
  @ApiProperty({ type: [CategoryTaxChangeBody], description: 'The first 50 of them.' })
  changes!: CategoryTaxChangeBody[];
  @ApiProperty({
    description:
      'Published products there that carry another tax category than the new value. They keep it.',
  })
  productsDiffer!: number;
}

export class CategoryImpactBody {
  @ApiProperty({ enum: ['move', 'merge', 'archive'] }) action!: string;
  @ApiProperty({ description: 'Published products in the subtree.' }) products!: number;
  @ApiProperty({ description: 'Published products that name the category itself.' })
  directProducts!: number;
  @ApiProperty({ description: 'Non-deleted Offers on those products.' }) offers!: number;
  @ApiProperty({ description: 'Listed Offers on those products.' }) listedOffers!: number;
  @ApiProperty({ description: 'Offers with an active certification tag.' })
  offersWithActiveTag!: number;
  @ApiProperty({ description: 'Categories under this one, any status.' }) descendants!: number;
  @ApiProperty({ description: 'False when the time bound ran out: every count is "at least".' })
  complete!: boolean;
  @ApiProperty({
    required: false,
    description: 'With `targetId`: published products whose feature set would change.',
  })
  featureSetChanges?: number;
  @ApiProperty({
    required: false,
    type: CategoryTaxEffectBody,
    description:
      'A move with `targetId`: what it changes of inherited tax. With `categoriesChanged` above 0 ' +
      'the move needs a tax draft and a two-step code. Absent when the tree refuses the move.',
  })
  tax?: CategoryTaxEffectBody;
  @ApiProperty({
    required: false,
    type: [ImpactBlockerBody],
    description:
      'For an archive, and a move or merge with `targetId`: what would refuse the change now, as ' +
      'the change checks it before writing (subcategories, depth, sibling names, products on an ' +
      'upper level or with no other category, too many products, certificate rules that name a ' +
      'category it retires). Empty when nothing does. Advisory: the change checks again.',
  })
  blockers?: ImpactBlockerBody[];
}

// Requests and answers of the tree editor (categories package C3a).

export class CategoryTextRequest {
  @ApiProperty({ description: '1 to 120 characters.' }) name!: string;
  @ApiProperty({ required: false, nullable: true, description: 'At most 300 characters.' })
  shortDescription?: string | null;
  @ApiProperty({ required: false, type: [String], description: 'At most 20, each 1 to 40.' })
  keywords?: string[];
}

export class CategorySeoRequest {
  @ApiProperty({ required: false, nullable: true, description: 'English only, at most 60.' })
  title?: string | null;
  @ApiProperty({ required: false, nullable: true, description: 'English only, at most 160.' })
  description?: string | null;
  @ApiProperty({ required: false }) noindex?: boolean;
}

export class CategoryCreateRequest {
  @ApiProperty({
    required: false,
    nullable: true,
    format: 'uuid',
    description: 'Null: a department.',
  })
  parentId?: string | null;
  @ApiProperty({ description: 'English URL name: lower-case words with hyphens, 2 to 80.' })
  slug!: string;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'object' },
    description:
      'Locale to { name, shortDescription?, keywords? }. The default locale is required.',
  })
  texts!: Record<string, CategoryTextRequest>;
  @ApiProperty({ required: false, type: CategorySeoRequest }) seo?: CategorySeoRequest;
  @ApiProperty({ required: false }) showInMenu?: boolean;
  @ApiProperty({ description: 'The tree version the page read.' }) treeVersion!: number;
  @ApiProperty({ required: false, description: NOTE_DESCRIPTION }) note?: string;
}

export class CategoryEditDetailsRequest {
  @ApiProperty({ description: 'The category version the admin saw.' }) version!: number;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'object' },
    description: 'The whole content per locale; a locale or field left out is cleared.',
  })
  texts!: Record<string, CategoryTextRequest>;
  @ApiProperty({ required: false, type: CategorySeoRequest }) seo?: CategorySeoRequest;
  @ApiProperty({ required: false }) showInMenu?: boolean;
  @ApiProperty({
    required: false,
    nullable: true,
    description:
      'Null or left out. The image has its own routes (`PUT :categoryId/image`, ' +
      '`POST :categoryId/image/remove`); a details save never changes it. A value is refused.',
  })
  imageId?: string | null;
  @ApiProperty({ required: false, description: NOTE_DESCRIPTION }) note?: string;
}

export class CategoryTreeVersionRequest {
  @ApiProperty({ description: 'The tree version the page read.' }) treeVersion!: number;
}

export class CategoryReorderRequest extends CategoryTreeVersionRequest {
  @ApiProperty({ required: false, enum: ['up', 'down'], description: 'One step; or give `index`.' })
  direction?: string;
  @ApiProperty({
    required: false,
    description: 'The place to go to, 0-based among the live siblings; or give `direction`.',
  })
  index?: number;
  @ApiProperty({ required: false, description: NOTE_DESCRIPTION }) note?: string;
}

export class CategoryDiscardRequest extends CategoryTreeVersionRequest {
  @ApiProperty({ required: false, description: NOTE_DESCRIPTION }) note?: string;
}

export class CategoryChangeSlugRequest extends CategoryTreeVersionRequest {
  @ApiProperty({ description: 'The new English URL name. The old one redirects.' }) slug!: string;
}

const REASON = {
  description: 'Why (10 to 500 characters, kept on the category revision; never audited as text).',
  minLength: 10,
  maxLength: 500,
};

export class CategoryArchiveRequest extends CategoryTreeVersionRequest {
  @ApiProperty(REASON) reason!: string;
  @ApiProperty({
    required: false,
    description: `${NOTE_DESCRIPTION} The reason note when left out.`,
  })
  note?: string;
}

export class CategoryMoveRequest extends CategoryArchiveRequest {
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'The new parent; null makes the category a department.',
  })
  parentId!: string | null;
  @ApiProperty({
    required: false,
    format: 'uuid',
    description: 'The draft of POST move/tax-draft, when the move changes inherited tax.',
  })
  taxDraftId?: string;
}

export class CategoryMergeRequest extends CategoryArchiveRequest {
  @ApiProperty({ format: 'uuid', description: 'The category this one is merged into.' })
  targetId!: string;
}

export class CategoryWriteBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ enum: ['active', 'hidden', 'merged', 'archived'] }) status!: string;
  @ApiProperty() version!: number;
  @ApiProperty() revisionNo!: number;
  @ApiProperty({ description: 'The tree version after the write.' }) treeVersion!: number;
}

export class CategoryWriteWrapBody {
  @ApiProperty({ type: CategoryWriteBody }) category!: CategoryWriteBody;
  @ApiProperty({
    type: CatalogueRequestRef,
    nullable: true,
    required: false,
    description: REQUEST_DESCRIPTION,
  })
  request?: CatalogueRequestRef | null;
}

/**
 * The answer (202) of an action that waits for a second admin's approval (Admin Inbox › System
 * requests): the proposal it filed; nothing was changed.
 */
export class CatalogueProposalBody {
  @ApiProperty({ type: CatalogueRequestRef, description: 'The proposal, shown as SR-<number>.' })
  request!: CatalogueRequestRef;
}

export class CategoryEditDetailsWrapBody extends CategoryWriteWrapBody {
  @ApiProperty({ type: CatalogueRequestRef, nullable: true, description: REQUEST_DESCRIPTION })
  override request: CatalogueRequestRef | null = null;
}

export class CategoryImageSetRequest {
  @ApiProperty({ description: 'The category version the admin saw.' }) version!: number;
  @ApiProperty({
    description:
      'The picture as standard base64 text: JPEG, PNG or WebP, at most 4 MiB of bytes. The panel ' +
      'shrinks it before sending. The type is read from the content.',
  })
  data!: string;
}

export class CategoryVersionRequest {
  @ApiProperty({ description: 'The category version the admin saw.' }) version!: number;
}

export class CategoryImageBody {
  @ApiProperty({ format: 'uuid' }) imageId!: string;
  @ApiProperty({ description: 'The width of the largest rendition in pixels.' }) width!: number;
  @ApiProperty({ description: 'The height of the largest rendition in pixels.' }) height!: number;
}

export class CategoryImageWriteBody {
  @ApiProperty({ type: CategoryWriteBody }) category!: CategoryWriteBody;
  @ApiProperty({ type: CategoryImageBody, nullable: true }) image!: CategoryImageBody | null;
}

export class CategoryMoveProductsRequest {
  @ApiProperty({
    format: 'uuid',
    description:
      'The category the products go to: level 3 up to the Market depth, active or hidden.',
  })
  targetId!: string;
  @ApiProperty(REASON) reason!: string;
  @ApiProperty({
    required: false,
    description: `${NOTE_DESCRIPTION} The reason note when left out.`,
  })
  note?: string;
}

export class CategoryMoveProductsStartedBody {
  @ApiProperty({ format: 'uuid' }) jobId!: string;
  @ApiProperty({ description: 'Published products the job will move (a preview).' })
  products!: number;
}

export class CategoryMoveJobBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) sourceCategoryId!: string;
  @ApiProperty({ format: 'uuid' }) targetCategoryId!: string;
  @ApiProperty({ enum: ['queued', 'running', 'done', 'failed'] }) state!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) startedAt!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) finishedAt!: string | null;
  @ApiProperty() total!: number;
  @ApiProperty() moved!: number;
  @ApiProperty() skipped!: number;
  @ApiProperty() failed!: number;
}

export class CategoryMoveProductsProgressBody {
  @ApiProperty({ type: [CategoryMoveJobBody], description: 'The newest jobs, newest first.' })
  jobs!: CategoryMoveJobBody[];
}

export class CategoryAgeRuleSetRequest {
  @ApiProperty({
    nullable: true,
    required: false,
    description:
      'The region (state) code the rule is for, one of `regions` of the read answer. Null or ' +
      'absent: the whole Market.',
  })
  regionCode?: string | null;
  @ApiProperty({ enum: [16, 18, 21], description: 'The minimum buyer age.' }) minimumAge!: number;
}

export class CategoryAgeRuleRemoveRequest {
  @ApiProperty({
    nullable: true,
    required: false,
    description: 'The region code of the rule to remove. Null or absent: the whole-Market rule.',
  })
  regionCode?: string | null;
}

export class CategoryAgeRuleBody {
  @ApiProperty({ nullable: true, description: 'The region code; null is the whole Market.' })
  regionCode!: string | null;
  @ApiProperty({ enum: [16, 18, 21] }) minimumAge!: number;
  @ApiProperty({ format: 'uuid', description: 'The category that carries the rule.' })
  categoryId!: string;
  @ApiProperty({ description: 'True when an ancestor of this category carries the rule.' })
  inherited!: boolean;
}

export class CategoryAgeRulesBody {
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty({ type: [String], description: 'The region codes a rule may name.' })
  regions!: string[];
  @ApiProperty({ type: [CategoryAgeRuleBody], description: 'The rules the category carries.' })
  own!: CategoryAgeRuleBody[];
  @ApiProperty({
    type: [CategoryAgeRuleBody],
    description:
      'The rules a product here is under: own and inherited, the highest age per region.',
  })
  effective!: CategoryAgeRuleBody[];
}

export class CategoryAllergenPresetSetRequest {
  @ApiProperty({
    type: [String],
    description: "Allergen codes of the Market's active list that the category marks Contains.",
  })
  contains!: string[];
  @ApiProperty({
    type: [String],
    description: 'Allergen codes marked May contain. No code may be in both lists.',
  })
  mayContain!: string[];
}

export class CategoryAllergenPresetListBody {
  @ApiProperty({ type: [String] }) contains!: string[];
  @ApiProperty({ type: [String] }) mayContain!: string[];
}

export class CategoryEffectiveAllergenPresetBody extends CategoryAllergenPresetListBody {
  @ApiProperty({ format: 'uuid', description: 'The category that carries the preset.' })
  categoryId!: string;
  @ApiProperty({ description: 'True when an ancestor of this category carries it.' })
  inherited!: boolean;
}

export class CategoryAllergenPresetBody {
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty({
    type: [String],
    description: "The Market's allergen codes a preset may name, in the Market's order.",
  })
  offered!: string[];
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string' } },
    description:
      'Shortcut groups (for example tree-nuts) with the members the Market offers. A group is ' +
      'never stored; each member is saved by its own code. Empty when the Market offers none.',
  })
  groups!: Record<string, string[]>;
  @ApiProperty({ type: CategoryAllergenPresetListBody, description: 'What the category holds.' })
  own!: CategoryAllergenPresetListBody;
  @ApiProperty({
    type: CategoryEffectiveAllergenPresetBody,
    nullable: true,
    description:
      'The preset a product here starts from: own, else the nearest ancestor. Null: none.',
  })
  effective!: CategoryEffectiveAllergenPresetBody | null;
}
