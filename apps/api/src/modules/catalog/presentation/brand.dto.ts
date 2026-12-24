import { ApiProperty } from '@nestjs/swagger';
import { BRAND_STATUSES } from '../domain/brand';
import { BRAND_SIMILARITIES } from '../domain/brand-similarity';
import { BulkDecideBody } from './queue-bulk.dto';

// Bodies and answers of the brand routes (catalog brand package). Ids, slugs and the text an
// admin or a seller typed; never an account id of a seller or a permission.

export class BrandSeoBody {
  @ApiProperty({ nullable: true, type: String, description: 'Null: the automatic title.' })
  title!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Null: the automatic description.' })
  description!: string | null;
  @ApiProperty({ description: 'True: the page asks search engines not to list it.' })
  noindex!: boolean;
}

export class BrandFocusBody {
  @ApiProperty({ minimum: 0, maximum: 100, description: 'Percent from the left edge.' })
  x!: number;
  @ApiProperty({ minimum: 0, maximum: 100, description: 'Percent from the top edge.' })
  y!: number;
}

/** How many further languages of the Market have an up-to-date translation. */
export class BrandTranslationCountsBody {
  @ApiProperty({ description: 'Translations made from the present source text.' }) done!: number;
  @ApiProperty({ description: 'Languages texts are written in, without the source language.' })
  total!: number;
}

export class BrandTextBody {
  @ApiProperty({ example: 'fa' }) locale!: string;
  @ApiProperty() summary!: string;
  @ApiProperty({
    enum: ['translated', 'needs-update'],
    description: 'needs-update: the source text changed since. A missing language has no entry.',
  })
  status!: string;
  @ApiProperty({ description: 'The source text it was made from.' }) sourceFingerprint!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class BrandBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'Lower case words joined by hyphens: the URL of the public page.' })
  slug!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String, description: 'In the language `summaryLocale`.' })
  summary!: string | null;
  @ApiProperty({ description: 'The source language of the translations.', example: 'en' })
  summaryLocale!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'When `summary` last changed; null when it has not since this is recorded.',
  })
  summaryChangedAt!: string | null;
  @ApiProperty({
    description:
      'Which source text this is, made by the server: send it back as `texts[].sourceFingerprint` ' +
      'to say that a translation matches this text.',
  })
  sourceFingerprint!: string;
  @ApiProperty({ type: BrandSeoBody, description: 'The search texts, in English.' })
  seo!: BrandSeoBody;
  @ApiProperty({ type: BrandFocusBody, description: 'The point of the header kept in view.' })
  headerFocus!: BrandFocusBody;
  @ApiProperty({ nullable: true, type: String, description: 'ISO 3166-1 alpha-2, upper case.' })
  originCountry!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) logoImageId!: string | null;
  @ApiProperty({ nullable: true, type: String }) logoAlt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) headerImageId!: string | null;
  @ApiProperty({ enum: ['draft', 'active', 'archived'] }) status!: string;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) proposedBySellerId!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) approvedBy!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'Set when a merge archived this brand: the brand that took its products.',
  })
  mergedIntoId!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
  @ApiProperty({ description: 'The version a change must name.' }) version!: number;
}

/** A spelling of a brand and how many published products typed it. */
export class BrandAliasProductsBody {
  @ApiProperty() alias!: string;
  @ApiProperty() productCount!: number;
}

/** A name under Unlinked names that is like the brand's name or a spelling. */
export class BrandUnlinkedNameBody {
  @ApiProperty({ description: 'The name as most products typed it.' }) name!: string;
  @ApiProperty() productCount!: number;
}

/** A brand picture with the public path of each size and format. */
export class BrandPictureBody {
  @ApiProperty({ format: 'uuid' }) imageId!: string;
  @ApiProperty({ description: 'Pixel width of the largest size.' }) width!: number;
  @ApiProperty({ description: 'Pixel height of the largest size.' }) height!: number;
  @ApiProperty({
    description:
      'Per size (l128, l256 for a logo; h800, h1600 for a header): per format (png, webp, avif ' +
      'for a logo; jpeg, webp, avif for a header) the path under the API.',
    type: 'object',
    additionalProperties: { type: 'object', additionalProperties: { type: 'string' } },
  })
  sizes!: Record<string, Record<string, string>>;
}

export class BrandDetailBody extends BrandBody {
  @ApiProperty({ type: [String], description: 'Other spellings that resolve to this brand.' })
  aliases!: string[];
  @ApiProperty({
    type: [String],
    description:
      'Spellings an archive set free, for a Restore; other brands may take them meanwhile.',
  })
  archivedAliases!: string[];
  @ApiProperty({
    type: [BrandAliasProductsBody],
    description: 'Per spelling, the published products with this brand that typed it.',
  })
  aliasProducts!: BrandAliasProductsBody[];
  @ApiProperty({
    type: [BrandUnlinkedNameBody],
    description:
      'Names under Unlinked names that differ from the name or a spelling only in spaces or ' +
      'punctuation, the most used first. Empty unless the brand is active.',
  })
  unlinkedNames!: BrandUnlinkedNameBody[];
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      "A proposal: the published products without a brand in the request's Market that typed its " +
      'name or a spelling, which an approval links. Null for any other brand.',
  })
  unbrandedProductCount!: number | null;
  @ApiProperty({ type: [BrandTextBody], description: 'The translations, by language code.' })
  texts!: BrandTextBody[];
  @ApiProperty({ type: BrandTranslationCountsBody }) translations!: BrandTranslationCountsBody;
  @ApiProperty({
    description: "Products of the request's Market that point at this brand, any status.",
  })
  productCount!: number;
  @ApiProperty({ description: "Published products of the request's Market with this brand." })
  publishedProductCount!: number;
  @ApiProperty({ description: 'Distinct sellers who own those published products.' })
  sellerCount!: number;
  @ApiProperty({ type: BrandPictureBody, nullable: true }) logo!: BrandPictureBody | null;
  @ApiProperty({ type: BrandPictureBody, nullable: true }) header!: BrandPictureBody | null;
  @ApiProperty({ nullable: true, type: String, description: 'Store name of the proposing seller.' })
  proposedBySellerName!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Name of the merge target.' })
  mergedIntoName!: string | null;
}

export class BrandImageUploadRequest {
  @ApiProperty({ enum: ['logo', 'header'] }) slot!: string;
  @ApiProperty({
    description:
      'The picture as base64: JPEG, PNG or WebP (read from the content). A logo: at most 2 MiB, ' +
      'at least 64 x 64 px, no wider or taller than 4 to 1. A header: at most 4 MiB, at least ' +
      '800 x 200 px; cropped to 4 to 1 at the centre.',
  })
  image!: string;
}

export class BrandImageUploadBody {
  @ApiProperty({ enum: ['logo', 'header'] }) slot!: string;
  @ApiProperty({
    type: BrandPictureBody,
    description: 'Save `picture.imageId` as the logoImageId or headerImageId of a brand.',
  })
  picture!: BrandPictureBody;
}

export class BrandLanguageBody {
  @ApiProperty({ example: 'fa' }) code!: string;
  @ApiProperty({ nullable: true, type: String }) nativeName!: string | null;
  @ApiProperty({ nullable: true, type: String }) englishName!: string | null;
  @ApiProperty({ nullable: true, enum: ['ltr', 'rtl'] }) direction!: string | null;
  @ApiProperty({
    enum: ['draft', 'published', 'turned-off'],
    description: 'published: buyers read it now; draft: written ahead; turned-off: not offered.',
  })
  state!: string;
  @ApiProperty({ description: "The Market's default language." }) isDefault!: boolean;
  @ApiProperty({ description: 'Whether a text may be saved in it now.' }) writable!: boolean;
}

export class BrandLanguagesBody {
  @ApiProperty({ type: [BrandLanguageBody], description: 'The default language first.' })
  languages!: BrandLanguageBody[];
}

export class BrandPageContentRequest {
  @ApiProperty() name!: string;
  @ApiProperty({ required: false, description: 'Changes only while the brand is a draft.' })
  slug?: string;
  @ApiProperty({ required: false, nullable: true, type: String }) summary?: string | null;
  @ApiProperty({ required: false, nullable: true, type: String }) originCountry?: string | null;
  @ApiProperty({ required: false, nullable: true, type: String }) logoImageId?: string | null;
  @ApiProperty({ required: false, nullable: true, type: String }) logoAlt?: string | null;
  @ApiProperty({ required: false, nullable: true, type: String }) headerImageId?: string | null;
}

export class BrandPageTextRequest {
  @ApiProperty({ description: 'A language the Market writes texts in, not the source language.' })
  locale!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'At most 1000 characters; null removes the translation.',
  })
  summary!: string | null;
  @ApiProperty({
    required: false,
    description:
      'The source text it was made from: the `sourceFingerprint` of the brand, or the one the ' +
      'translation has. Left out: a changed text is made from the source text of this save, an ' +
      'unchanged one stays as it is.',
  })
  sourceFingerprint?: string;
}

export class BrandPageSaveRequest {
  @ApiProperty({ description: 'The version of the brand the admin saw.' }) version!: number;
  @ApiProperty({
    required: false,
    type: BrandPageContentRequest,
    description: 'The whole content: a field left out is cleared.',
  })
  content?: BrandPageContentRequest;
  @ApiProperty({
    required: false,
    type: [BrandPageTextRequest],
    description: 'Only the languages named change.',
  })
  texts?: BrandPageTextRequest[];
  @ApiProperty({
    required: false,
    type: BrandSeoBody,
    description: 'All three: title at most 60 and description at most 160 characters, English.',
  })
  seo?: BrandSeoBody;
  @ApiProperty({ required: false, type: BrandFocusBody }) headerFocus?: BrandFocusBody;
  @ApiProperty({
    required: false,
    type: [String],
    description: 'The whole list of other spellings, as PUT /aliases reads it.',
  })
  aliases?: string[];
}

export class BrandAliasesRequest {
  @ApiProperty({ description: 'The version of the brand the admin saw.' }) version!: number;
  @ApiProperty({
    type: [String],
    description:
      'The whole list of other spellings (1 to 120 characters each, at most 100 sent, at most 20 ' +
      'kept when adding). Compared apart from case and spaces.',
  })
  aliases!: string[];
}

export class BrandAliasesBody {
  @ApiProperty({ type: BrandBody }) brand!: BrandBody;
  @ApiProperty({ type: [String], description: 'The stored spellings, A to Z.' }) aliases!: string[];
  @ApiProperty() added!: number;
  @ApiProperty() removed!: number;
  @ApiProperty({
    description:
      "Published products of the request's Market linked to the brand by the new spellings.",
  })
  productsLinked!: number;
  @ApiProperty({ description: 'More products may match; they link on their next publish.' })
  moreToLink!: boolean;
}

export class BrandPageSaveBody extends BrandAliasesBody {
  @ApiProperty({ type: [BrandTextBody], description: 'The translations, by language code.' })
  texts!: BrandTextBody[];
  @ApiProperty({ type: BrandTranslationCountsBody }) translations!: BrandTranslationCountsBody;
}

export class BrandWrapBody {
  @ApiProperty({ type: BrandBody }) brand!: BrandBody;
}

export class BrandArchiveBody extends BrandWrapBody {
  @ApiProperty({ description: "Products of the request's Market left without a brand." })
  productsUnlinked!: number;
  @ApiProperty({ description: 'Other spellings that are free for other brands now.' })
  spellingsFreed!: number;
}

export class BrandArchiveImpactRowBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: "Products of the request's Market, any status." }) products!: number;
  @ApiProperty({ description: 'Distinct sellers who own them.' }) sellers!: number;
}

export class BrandArchiveImpactTotalsBody {
  @ApiProperty() products!: number;
  @ApiProperty({ description: 'Each seller counted once.' }) sellers!: number;
}

export class BrandArchiveImpactBody {
  @ApiProperty({ type: [BrandArchiveImpactRowBody], description: 'In the order asked for.' })
  brands!: BrandArchiveImpactRowBody[];
  @ApiProperty({ type: BrandArchiveImpactTotalsBody }) totals!: BrandArchiveImpactTotalsBody;
}

export class BrandUnlinkedWaitingBody {
  @ApiProperty({ description: 'Published products with no brand that typed one of its names.' })
  products!: number;
  @ApiProperty({ description: 'The rows of Unlinked names they make.' }) names!: number;
}

export class BrandRestoreBody extends BrandWrapBody {
  @ApiProperty({ description: 'Other spellings that came back.' }) spellingsBack!: number;
  @ApiProperty({ type: BrandUnlinkedWaitingBody }) unlinked!: BrandUnlinkedWaitingBody;
}

export class BrandSimilarRowBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) logoImageId!: string | null;
  @ApiProperty({ nullable: true, type: String }) logoAlt!: string | null;
  @ApiProperty({ description: "Published products of the request's Market with this brand." })
  productCount!: number;
  @ApiProperty({
    enum: BRAND_SIMILARITIES,
    description:
      'same-name: the same letters apart from case, accents, spaces and punctuation; ' +
      'close-spelling: one or two letters differ (`lettersApart`); one-word: one word more or ' +
      'less; same-start: the same first word, or one name begins with the other.',
  })
  similarity!: string;
  @ApiProperty({ nullable: true, type: Number, description: 'close-spelling only: 1 or 2.' })
  lettersApart!: number | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The other spelling that is similar, when it is nearer than the name.',
  })
  matchedAlias!: string | null;
}

export class BrandSimilarBody {
  @ApiProperty({ type: [BrandSimilarRowBody], description: 'The nearest first, at most 5.' })
  items!: BrandSimilarRowBody[];
  @ApiProperty({ description: 'All similar brands, also those past `items`.' }) total!: number;
}

export class BrandSimilarSummaryBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ description: 'Similar brands besides this one.' }) others!: number;
}

export class BrandListItemBody extends BrandBody {
  @ApiProperty({
    type: [String],
    description:
      'The row actions of the Actions menu the caller may run: edit, merge, deactivate, restore.',
  })
  actions!: string[];
  @ApiProperty({ description: "Published products of the request's Market with this brand." })
  productCount!: number;
  @ApiProperty({ description: 'Distinct sellers who own those products.' }) sellerCount!: number;
  @ApiProperty({ description: 'Other spellings that resolve to this brand.' }) aliasCount!: number;
  @ApiProperty({ type: BrandTranslationCountsBody }) translations!: BrandTranslationCountsBody;
  @ApiProperty({
    nullable: true,
    type: BrandSimilarSummaryBody,
    description:
      'For a draft brand: the active brand nearest to its name. Null when none is similar, and ' +
      'for any other status.',
  })
  similar!: BrandSimilarSummaryBody | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "The proposing seller's store name; null for an admin brand or an unknown name.",
  })
  proposedBySellerName!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The name of the brand a merge moved this brand into; null if it was not merged.',
  })
  mergedIntoName!: string | null;
}

export class BrandBulkItemRequest {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'The row version the list showed; a changed row is skipped.' })
  version!: number;
}

export class BrandBulkRequest {
  @ApiProperty({ enum: ['approve', 'turn-down', 'archive', 'merge', 'set-origin'] })
  action!: string;
  @ApiProperty({
    required: false,
    type: [BrandBulkItemRequest],
    description: '1 to 50 rows, no id twice. Send this or `selector`.',
  })
  items?: BrandBulkItemRequest[];
  @ApiProperty({
    required: false,
    type: Object,
    description:
      'The list filter (status, originCountry, createdFrom, createdTo, onlyWithoutLogo, ' +
      'onlyWithoutProducts, onlyProposedBySellers, q); it must match at most 50 brands, else ' +
      'batch.too-large. Send this or `items`.',
  })
  selector?: Record<string, unknown>;
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description: 'turn-down and archive: the optional reason (as the single archive takes it).',
  })
  reason?: string | null;
  @ApiProperty({
    required: false,
    enum: ['unlink'],
    description:
      'turn-down and archive: what happens to the products of the rows (as the single archive).',
  })
  products?: string;
  @ApiProperty({ required: false, format: 'uuid', description: 'merge: the active target brand.' })
  targetBrandId?: string;
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description: 'set-origin: ISO 3166-1 alpha-2 upper case, or null to clear.',
  })
  originCountry?: string | null;
}

export class BrandListBody {
  @ApiProperty({ type: [BrandListItemBody] }) items!: BrandListItemBody[];
  @ApiProperty({ nullable: true, type: String, description: 'The `afterId` of the next page.' })
  nextAfterId!: string | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Brands matching over all pages; null in prev-next mode and on a cursor read.',
  })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty({ description: 'Whether a page after this one exists.' }) hasNext!: boolean;
}

export class BrandCreateRequest {
  @ApiProperty({ description: 'The brand name, 1 to 120 characters.' }) name!: string;
  @ApiProperty({
    required: false,
    description: 'Optional URL slug; derived from the name if absent.',
  })
  slug?: string;
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description: 'Up to 1000 characters.',
  })
  summary?: string | null;
  @ApiProperty({ required: false, nullable: true, type: String, example: 'JP' })
  originCountry?: string | null;
  @ApiProperty({ required: false, nullable: true, type: String, format: 'uuid' })
  logoImageId?: string | null;
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description: 'Required with a logo.',
  })
  logoAlt?: string | null;
  @ApiProperty({ required: false, nullable: true, type: String, format: 'uuid' })
  headerImageId?: string | null;
}

export class BrandEditRequest extends BrandCreateRequest {
  @ApiProperty({ description: 'The version the admin saw.' }) version!: number;
}

export class BrandVersionRequest {
  @ApiProperty({ description: 'The version the admin saw.' }) version!: number;
}

export class BrandArchiveRequest extends BrandVersionRequest {
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    maxLength: 500,
    description:
      'Optional: why the brand is archived (a seller proposal turned down or a live brand retired). ' +
      'Trimmed; at most 500 characters; no control characters or line breaks; empty or null means ' +
      "none. Kept on the brand for the proposing seller's notice, never in the audit log.",
  })
  reason?: string | null;
  @ApiProperty({
    required: false,
    enum: ['unlink'],
    description:
      "Required when products of the request's Market point at the brand: `unlink` leaves them " +
      'without a brand. To move them to another brand, merge instead.',
  })
  products?: string;
}

export class BrandMergeRequest {
  @ApiProperty({
    required: false,
    type: [String],
    description:
      'Brands that are merged into the brand of the path, at most 10. Each is archived; its name ' +
      'and aliases become aliases of the target.',
  })
  sourceBrandIds?: string[];
  @ApiProperty({
    required: false,
    type: [String],
    description: 'Extra spellings that should resolve to the target, at most 20.',
  })
  aliases?: string[];
}

export class BrandMergedSource {
  @ApiProperty({ format: 'uuid' }) brandId!: string;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description:
      'The merge record, which POST catalog/admin/brands/merges/{mergeId}/undo takes for 30 days; ' +
      'null for a repeat of a merge made before merges were recorded (no Undo).',
  })
  mergeId!: string | null;
  @ApiProperty({ description: "Products of the request's Market that now point at the target." })
  productsMoved!: number;
  @ApiProperty({
    description:
      'Published products without a brand that the merge of a seller proposal or of an archived ' +
      'brand linked to the target (their text is one of its spellings); 0 for any other merge.',
  })
  productsLinked!: number;
}

export class BrandMergeBody {
  @ApiProperty({ type: BrandBody }) brand!: BrandBody;
  @ApiProperty({ type: [BrandMergedSource] }) merged!: BrandMergedSource[];
  @ApiProperty({ type: [String], description: 'The aliases that were new.' })
  aliasesAdded!: string[];
}

export class BrandBulkBody extends BulkDecideBody {
  @ApiProperty({
    required: false,
    type: [String],
    description:
      'merge only: the merge records it made, each for POST catalog/admin/brands/merges/{mergeId}/undo.',
  })
  mergeIds?: string[];
  @ApiProperty({
    required: false,
    type: Number,
    description: 'merge only: the products that moved or were linked to the target, in all.',
  })
  productsMoved?: number;
}

export class BrandMergeImpactBrandBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ enum: ['draft', 'active', 'archived'] }) status!: string;
}

export class BrandMergeRedirectBody {
  @ApiProperty({ description: 'The slug whose public page would forward.' }) from!: string;
  @ApiProperty({ description: "The target's slug." }) to!: string;
}

export class BrandContentItemBody {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'The name admins gave it.' }) name!: string;
}

export class BrandMergeImpactContentBody {
  @ApiProperty({ description: 'How many sliders name the source.' }) sliderCount!: number;
  @ApiProperty({
    type: [BrandContentItemBody],
    description: 'Them by name; empty without storefront.slide.read.',
  })
  sliders!: BrandContentItemBody[];
  @ApiProperty({ description: 'How many showcases name the source.' }) showcaseCount!: number;
  @ApiProperty({
    type: [BrandContentItemBody],
    description: 'Them by name; empty without storefront.showcase.read.',
  })
  showcases!: BrandContentItemBody[];
  @ApiProperty({ description: "Whether the brand page's own mega menu goes to the target's page." })
  menuPage!: boolean;
}

export class BrandMergeImpactSourceBody extends BrandMergeImpactBrandBody {
  @ApiProperty({ description: "Products of the request's Market that point at the source." })
  products!: number;
  @ApiProperty({ description: 'Distinct sellers who own them.' }) sellers!: number;
  @ApiProperty({
    description:
      'Published products without a brand that typed one of its spellings and would be linked: ' +
      'for a seller proposal or an archived brand; 0 for any other.',
  })
  productsLinked!: number;
  @ApiProperty({
    type: [String],
    description: 'Spellings the target would answer to from now on (the name and own aliases).',
  })
  spellings!: string[];
  @ApiProperty({ description: "The source's own open Duplicates rows that would be resolved." })
  duplicatesClosed!: number;
  @ApiProperty({ type: BrandMergeRedirectBody, nullable: true })
  redirect!: BrandMergeRedirectBody | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Why the merge would refuse this source (brand.merge-into-itself, ' +
      'brand.merge-source-archived); null when it may go ahead, as for an archived brand whose ' +
      'name or spelling the target took.',
  })
  refusal!: string | null;
  @ApiProperty({
    description: 'True when the source was already merged into this target (another Market).',
  })
  repeat!: boolean;
  @ApiProperty({
    type: BrandMergeImpactContentBody,
    nullable: true,
    description:
      "The site's sliders and showcases that name the source, in what buyers see or in a draft, " +
      'and would name the target. Null when they cannot be read now.',
  })
  content!: BrandMergeImpactContentBody | null;
}

export class BrandMergeImpactContentTotalsBody {
  @ApiProperty() sliders!: number;
  @ApiProperty() showcases!: number;
  @ApiProperty() menuPages!: number;
}

export class BrandMergeImpactTotalsBody {
  @ApiProperty() products!: number;
  @ApiProperty({ description: 'Distinct sellers over all sources.' }) sellers!: number;
  @ApiProperty({ description: 'Products without a brand that would be linked, each once.' })
  productsLinked!: number;
  @ApiProperty() spellings!: number;
  @ApiProperty({
    description: "The sources' Duplicates rows, and the target's own when it is left alone.",
  })
  duplicatesClosed!: number;
  @ApiProperty() redirects!: number;
  @ApiProperty({
    type: BrandMergeImpactContentTotalsBody,
    nullable: true,
    description: 'Each slider and showcase counted once. Null when they cannot be read now.',
  })
  content!: BrandMergeImpactContentTotalsBody | null;
}

export class BrandMergeImpactBody {
  @ApiProperty({ type: BrandMergeImpactBrandBody }) target!: BrandMergeImpactBrandBody;
  @ApiProperty({ type: [BrandMergeImpactSourceBody] }) sources!: BrandMergeImpactSourceBody[];
  @ApiProperty({ type: BrandMergeImpactTotalsBody }) totals!: BrandMergeImpactTotalsBody;
  @ApiProperty({ description: 'How many days the merge can be undone (30).' }) undoDays!: number;
}

export class BrandMergeUndoBody {
  @ApiProperty({ format: 'uuid' }) mergeId!: string;
  @ApiProperty({ description: "Products of the request's Market that went back." })
  productsBack!: number;
  @ApiProperty({
    description:
      'Products that did not go back: published again since with another text, moved on, or left ' +
      'without a brand by an archive of the target.',
  })
  productsKept!: number;
  @ApiProperty({
    description: 'Whether the source came back (the last Market that had not undone the merge).',
  })
  brandBack!: boolean;
  @ApiProperty({ type: BrandBody }) source!: BrandBody;
  @ApiProperty({ type: BrandBody }) target!: BrandBody;
}

export class BrandMergeActorBody {
  @ApiProperty({ enum: ['member'] }) kind!: string;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
}

export class BrandMergeReturnableBody {
  @ApiProperty() back!: number;
  @ApiProperty() total!: number;
}

export class BrandMergeHereBody {
  @ApiProperty({ format: 'date-time' }) mergedAt!: string;
  @ApiProperty({ format: 'date-time', description: 'The last moment Undo is allowed here.' })
  undoUntil!: string;
  @ApiProperty() productsMoved!: number;
  @ApiProperty() productsLinked!: number;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) undoneAt!: string | null;
  @ApiProperty({ nullable: true, type: Number }) productsBack!: number | null;
  @ApiProperty({ nullable: true, type: Number }) productsKept!: number | null;
  @ApiProperty({
    type: BrandMergeReturnableBody,
    nullable: true,
    description: 'For an open run: moved products that would go back now, of how many.',
  })
  returnable!: BrandMergeReturnableBody | null;
}

export class BrandMergeBlockedBody {
  @ApiProperty({ format: 'uuid' }) mergeId!: string;
  @ApiProperty({ format: 'uuid', description: 'The brand the target was merged into.' })
  brandId!: string;
}

export class BrandMergeItemBody {
  @ApiProperty({ format: 'uuid' }) mergeId!: string;
  @ApiProperty({ enum: ['source', 'target'] }) role!: string;
  @ApiProperty({ type: BrandMergeImpactBrandBody }) source!: BrandMergeImpactBrandBody;
  @ApiProperty({ type: BrandMergeImpactBrandBody }) target!: BrandMergeImpactBrandBody;
  @ApiProperty({
    enum: BRAND_STATUSES,
    description: 'What the source was before the merge, and is again after its Undo.',
  })
  sourcePriorStatus!: string;
  @ApiProperty({ format: 'date-time' }) mergedAt!: string;
  @ApiProperty({ type: BrandMergeActorBody }) mergedBy!: BrandMergeActorBody;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) undoneAt!: string | null;
  @ApiProperty({ type: BrandMergeHereBody, nullable: true }) here!: BrandMergeHereBody | null;
  @ApiProperty({ description: 'Whether Undo is offered now in this Market.' }) canUndo!: boolean;
  @ApiProperty({ type: BrandMergeBlockedBody, nullable: true })
  undoBlockedBy!: BrandMergeBlockedBody | null;
}

export class BrandMergesBody {
  @ApiProperty({ type: [BrandMergeItemBody] }) items!: BrandMergeItemBody[];
}

export class MergeQueueBrandBody extends BrandBody {
  @ApiProperty({ description: "Products of the request's Market that use this brand." })
  productCount!: number;
  @ApiProperty({
    description: 'Distinct sellers who own its published products in the Market.',
  })
  sellerCount!: number;
}

export class MergeQueueGroupBody {
  @ApiProperty({ description: 'The shared name key; what a dismissal names.' }) groupKey!: string;
  @ApiProperty({ type: [MergeQueueBrandBody] }) brands!: MergeQueueBrandBody[];
}

export class MergeQueueBody {
  @ApiProperty({ type: [MergeQueueGroupBody] }) groups!: MergeQueueGroupBody[];
}

export class MergeQueueDismissRequest {
  @ApiProperty({ description: 'The `groupKey` of the group whose brands stay apart.' })
  groupKey!: string;
}

export class MergeQueueDismissedBody {
  @ApiProperty({ description: 'The brands of the group that stay apart.' }) resolved!: number;
}

export class BrandProposeRequest {
  @ApiProperty({ description: 'The brand name, 1 to 120 characters.' }) name!: string;
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description: 'Up to 1000 characters.',
  })
  summary?: string | null;
  @ApiProperty({ required: false, nullable: true, type: String, example: 'JP' })
  originCountry?: string | null;
}

export class BrandProposedBody {
  @ApiProperty({ format: 'uuid' }) brandId!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ enum: ['draft'], description: 'Inactive until an admin approves it.' })
  status!: string;
}

export class PublicBrandTextBody {
  @ApiProperty({ example: 'fa' }) locale!: string;
  @ApiProperty() summary!: string;
}

export class PublicBrandBody {
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The short description in `summaryLocale`: shown when `texts` lacks the language.',
  })
  summary!: string | null;
  @ApiProperty({ example: 'en' }) summaryLocale!: string;
  @ApiProperty({
    type: [PublicBrandTextBody],
    description: "Translations of the short description in the Market's published languages.",
  })
  texts!: PublicBrandTextBody[];
  @ApiProperty({ type: BrandSeoBody, description: 'The search texts, English only.' })
  seo!: BrandSeoBody;
  @ApiProperty({ nullable: true, type: String }) originCountry!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) logoImageId!: string | null;
  @ApiProperty({ nullable: true, type: String }) logoAlt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) headerImageId!: string | null;
  @ApiProperty({
    type: BrandFocusBody,
    description: 'The point of the header picture to keep in view when it is cut.',
  })
  headerFocus!: BrandFocusBody;
  @ApiProperty({
    description:
      "Live products of the brand in the request's Market: published, with an Offer on sale.",
  })
  productCount!: number;
}

export class PublicBrandRedirectBody {
  @ApiProperty({ description: 'The slug of the active brand this one was merged into.' })
  redirectTo!: string;
  @ApiProperty({
    description:
      'False while the merge can still be undone (30 days): answer 307, never 308, which browsers keep.',
  })
  permanent!: boolean;
}

export class PublicBrandAzEntryBody {
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) logoImageId!: string | null;
  @ApiProperty({ nullable: true, type: String }) logoAlt!: string | null;
}

export class PublicBrandAzSectionBody {
  @ApiProperty({ description: '`A` to `Z`, or `#` for any other first character.' })
  letter!: string;
  @ApiProperty({ type: [PublicBrandAzEntryBody] }) brands!: PublicBrandAzEntryBody[];
}

export class PublicBrandAzBody {
  @ApiProperty({ type: [PublicBrandAzSectionBody] }) sections!: PublicBrandAzSectionBody[];
  @ApiProperty({ description: 'True when there are more brands than one answer lists.' })
  truncated!: boolean;
}

/** One active brand the Brand field of a product form offers (brands v2 phase 4). */
export class BrandPickItemBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() name!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The other spelling the text was found in, when the name does not hold it.',
  })
  matchedAlias!: string | null;
}

/** The brand a typed text would be linked to when the product is published. */
export class BrandPickMatchBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
}

export class BrandPickBody {
  @ApiProperty({ type: [BrandPickItemBody] }) items!: BrandPickItemBody[];
  @ApiProperty({
    type: BrandPickMatchBody,
    nullable: true,
    description:
      'The active brand the text names by the publish rule (exact name, slug, name apart from ' +
      'case, alias); null when it names none, and with no text.',
  })
  match!: BrandPickMatchBody | null;
}

/** One brand the seller proposed (brands v2 phase 4). */
export class OwnBrandProposalBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['waiting', 'approved', 'turned-down', 'merged', 'archived'] })
  status!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The admin note, only for a proposal turned down.',
  })
  reason!: string | null;
  @ApiProperty({ format: 'date-time' }) proposedAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class OwnBrandProposalsBody {
  @ApiProperty({ type: [OwnBrandProposalBody] }) items!: OwnBrandProposalBody[];
  @ApiProperty() openCount!: number;
  @ApiProperty() maxOpen!: number;
  @ApiProperty() hasOwnBrandProduct!: boolean;
}
