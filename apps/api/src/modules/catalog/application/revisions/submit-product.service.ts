import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  ContentHash,
  Id,
  IdGenerator,
  Result,
  MarketContext,
  Temporal,
} from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { ProductPausedAudit, scopeCode } from '../../domain/audit';
import { brandValueOf } from '../../domain/brand';
import type { Product, ProductRefusal } from '../../domain/product';
import { classify, decideOutcome } from '../../domain/product-revision-policy';
import type { RevisionContent } from '../../domain/revision-content';
import { revisionTextsOf, summaryOf } from '../../domain/revision-texts';
import type { StoredRevision } from '../../domain/stored-revision';
import { MAX_COMPARED_SUGGESTIONS, provenanceOf } from '../ai/suggestion-fingerprint';
import type { AiListingSuggestionRepository } from '../ports/ai-listing-suggestion.repository';
import type { CheckClaimText } from '../claim-text/check-claim-text.service';
import type { BrandAssigner } from '../ports/brand-assigner';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import { STUDIO_ENGINE_VERSION, type UncheckedPhotoQueue } from '../ports/photo-studio.repository';
import type { ProductRepository } from '../ports/product.repository';
import type { ProductRevisionRepository } from '../ports/product-revision.repository';
import type { WorkingCopyRepository } from '../ports/working-copy.repository';
import type { OfferRepository } from '../ports/offer.repository';
import type { TagReevaluationRequestRepository } from '../ports/tag-reevaluation-requests';
import { markProductForReevaluation } from '../tags/publish-fan-out';
import { refusalOf, type RefusedField } from '../working-copy/save-draft.service';
import type { SellerCategoryScope } from '../business-activities/allowed-category-ids';
import type {
  FreezeOptions,
  FreezeRevision,
  FreezeRevisionFailure,
} from './freeze-revision.service';

export interface SubmitProductInput {
  readonly productId: Id<'Product'>;
  /** The client saw the warning that a pending revision is replaced (brief s4 d 1). */
  readonly replacePending: boolean;
  /**
   * The id the revision takes when it is stored, minted by the caller before its claim asks so
   * the queries name the frozen revision being submitted (design 5.1a point 1). Minted here when
   * absent.
   */
  readonly revisionId?: Id<'ProductRevision'>;
  /** A seller's claim asks of this submit (design 4.2 row 1, 5.1a); none for an admin. */
  readonly claims?: SubmitClaims;
  /**
   * An admin import that starts products Inactive (design 14a): the product is paused in the same
   * unit that publishes it, so it is never visible published. Refused for a seller; the caller has
   * checked the pause permission. A submit that would not publish (the revision policy asks for a
   * review) is refused with `product.not-published` before any write, never skipped silently.
   */
  readonly pauseOnPublish?: boolean;
}

/** The frozen revision being submitted, as the claim steps see it. */
export interface FrozenSubmission {
  readonly product: Product;
  readonly revisionId: Id<'ProductRevision'>;
  readonly content: RevisionContent;
}

/**
 * The claim steps of a seller's submit (design 4.2 rows 1, 4; 5.1a points 1, 3, 4, 6): `ask` runs
 * after the claim-text check, outside any unit (it opens its own read-only unit and calls the
 * facade); `settle` runs in the write unit, after the content was frozen again and found equal
 * and after the product row is written (lock order: product, then Offer), and learns whether
 * the revision publishes at once: then it is the publish re-ask of point 3 and settles the tags
 * against the revision being published. Either refuses the whole submit, which rolls the unit
 * back; `claim.inputs-changed` from `settle` means a lost race, and the caller submits again.
 */
export interface SubmitClaims {
  ask(frozen: FrozenSubmission): Promise<Result<void, SubmitProductFailure>>;
  settle(
    frozen: FrozenSubmission,
    outcome: { readonly published: boolean },
  ): Promise<Result<void, SubmitProductFailure>>;
}

/** Per type the `ClaimReason` code of its first refused variant (CUX 3.7). */
type TagReasons = readonly { readonly typeCode: string; readonly reason: string }[];

export interface SubmitProductOutput {
  readonly revisionId: Id<'ProductRevision'>;
  readonly revisionNo: number;
  readonly published: boolean;
}

export type SubmitProductFailure =
  | FreezeRevisionFailure
  | ProductRefusal
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'product.not-found' }
  | { readonly code: 'working-copy.not-found' }
  | { readonly code: 'working-copy.invalid-content' }
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'claim-text.refused'; readonly fields: readonly RefusedField[] }
  | { readonly code: 'offer.handling-missing' }
  | { readonly code: 'claim.requested-tag-not-allowed'; readonly tags: TagReasons }
  | { readonly code: 'claim.tags-would-be-lost'; readonly tags: TagReasons }
  | { readonly code: 'claim.check-unavailable' }
  | { readonly code: 'claim.inputs-changed' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface SubmitProductDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly products: ProductRepository;
  readonly workingCopies: WorkingCopyRepository;
  readonly revisions: ProductRevisionRepository;
  readonly freeze: FreezeRevision;
  readonly check: CheckClaimText;
  readonly policy: CatalogMarketPolicy;
  readonly outbox: OutboxWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** The Offers of a PLATFORM product, marked `rechecking` at its publish (M1). */
  readonly offers: OfferRepository;
  /** The fan-out request a PLATFORM publish writes (design 5.4). */
  readonly requests: TagReevaluationRequestRepository;
  /** The audit of the pause of `pauseOnPublish`; the import wires it. */
  readonly audit?: AuditWriter;
  /**
   * Sets the product's `brand_id` from the published `brand` attribute (catalog brand package).
   * Optional so a caller that builds the service without brands still publishes as before.
   */
  readonly brandAssigner?: BrandAssigner;
  /**
   * A seller's activity scope (owner decision 2026-10-31): read before the first unit, then every
   * category of the seller's submit outside it is `category.not-in-activity`. A scope that cannot
   * be read refuses the submit with `access.unavailable`, and so does a seller's submit built
   * without it (fail closed: a missing wiring never skips the check). An admin's submit does not
   * use it. The module wires it.
   */
  readonly sellerCategories?: Pick<SellerCategoryScope, 'allowedCategoryIdsForSeller'>;
  /**
   * The AI writer's fingerprints for the product (catalog design 13.1 R6): read in the write unit
   * to build the revision's `fieldProvenance`. The module wires it; a service built without it
   * stores no provenance.
   */
  readonly aiSuggestions?: Pick<AiListingSuggestionRepository, 'forProduct'>;
  /**
   * Queues the photos a seller uploaded before its approval (ADR-0071 decision 2): the studio job
   * also finds the quality flags and the copied-photo hint the reviewer reads. The module wires it.
   */
  readonly photoStudio?: UncheckedPhotoQueue;
}

/** A PLATFORM publish marks every Offer of the product in its unit: room for a large product. */
const PLATFORM_PUBLISH_TIMEOUT_MS = 30_000;

/**
 * The submit of a product's working copy (catalog design 4.2 row 1; slice 6): an internal service
 * that `platform-product.submit` declares its access rule around (`own-product.submit` joins in
 * slice 7, with `sellingEligibility` and the owner's claim asks). Everything that decides what is
 * stored comes from stored state and Market configuration, never from the request.
 *
 * 1. Before the write unit, in a read-only unit (ADR-0025): load the product and its working copy,
 *    freeze them, and run the claim-text check over **every** text of the frozen content (not only
 *    what changed since the last save: the vocabulary can have grown). A text that matches, holds a
 *    hidden character or cannot be checked refuses the submit with the list of fields.
 * 2. In the write unit: load both again and freeze again; the frozen `contentHash` must equal the
 *    one that was checked, else `conflict.stale` (the draft changed in between). Then classify the
 *    revision against the published one, read `catalog.approval-required`, decide the outcome,
 *    store the revision and the product, and append the events, all in one unit. A lost race on
 *    the product or on the revision number is `conflict.stale`.
 *
 * The author is the actor's population: an admin submits PLATFORM products, a seller submits their
 * own SELLER products (`own-product.submit` adds eligibility and SEL-12 around this). A seller's
 * revision may wait for review (4.3). Images are refused by the revision store until slice 13.
 */
export class SubmitProduct {
  readonly #logger = new Logger('SubmitProduct');

  constructor(private readonly deps: SubmitProductDependencies) {}

  async execute(
    context: CallContext,
    input: SubmitProductInput,
  ): Promise<Result<SubmitProductOutput, SubmitProductFailure>> {
    const { actor } = context;
    // The author is the actor's population and nothing else (an admin or a seller with a seller id).
    const author: Author | null =
      actor.kind !== 'authenticated'
        ? null
        : actor.population === 'admin'
          ? { kind: 'admin' }
          : actor.population === 'seller' && actor.sellerId !== null
            ? { kind: 'seller', sellerId: actor.sellerId }
            : null;
    if (actor.kind !== 'authenticated' || author === null) {
      return err({ code: 'access.denied' });
    }
    const { market } = context;
    const { unitOfWork, products, revisions, freeze, check, policy } = this.deps;
    if (
      input.pauseOnPublish === true &&
      (author.kind !== 'admin' || this.deps.audit === undefined)
    ) {
      return err({ code: 'access.denied' });
    }

    let locales: { readonly default: string; readonly supported: readonly string[] };
    let maxVariants: number;
    let sensitiveChanges: ReturnType<CatalogMarketPolicy['sensitiveChanges']>;
    try {
      locales = policy.locales(market);
      maxVariants = policy.maxVariantsPerProduct(market);
      sensitiveChanges = policy.sensitiveChanges(market);
    } catch {
      return err({ code: 'access.unavailable' });
    }

    // The seller's activity scope, before any unit: it asks `sellers` and opens a unit of its own.
    // Fail closed: a seller's submit without the scope dependency is refused, never unchecked.
    // Accepted TOCTOU window: the scope is read once, here, and both freezes (the read-only one and
    // the one inside the write unit) use that same set. A change of the seller's business
    // activities between this read and the commit is not seen by this submit; the next submit
    // reads it afresh (the scope gates new submits only, never a stored revision).
    let freezeOptions: FreezeOptions = {};
    if (author.kind === 'seller') {
      if (this.deps.sellerCategories === undefined) return err({ code: 'access.unavailable' });
      const allowed = await this.deps.sellerCategories.allowedCategoryIdsForSeller(
        context,
        author.sellerId,
      );
      if (!allowed.ok) return err({ code: 'access.unavailable' });
      freezeOptions = { allowedCategoryIds: allowed.value };
    }

    // 1. Freeze, in a read-only unit. The claim check below runs after this unit has closed:
    // units do not nest and the matcher opens its own (certification's note on #197).
    const first = await unitOfWork.run<
      {
        readonly product: Product;
        readonly content: RevisionContent;
        readonly contentHash: ContentHash;
      },
      SubmitProductFailure
    >(
      market,
      async () => {
        const loaded = await this.#load(context, input, author);
        if (!loaded.ok) return loaded;
        const frozen = await freeze.freeze(
          market,
          loaded.value.product,
          loaded.value.copy,
          freezeOptions,
        );
        if (!frozen.ok) return frozen;
        return ok({
          product: loaded.value.product,
          content: frozen.value.content,
          contentHash: frozen.value.contentHash,
        });
      },
      { readOnly: true },
    );
    if (!first.ok) return first;

    // Check every text of the frozen content, outside any unit.
    const texts = revisionTextsOf(first.value.content, locales.supported, locales.default);
    if (!texts.ok) return err(texts.error);
    const checked = await check.execute(
      context,
      texts.value.map(({ field, ref, locale, text }) => ({ field, ref, locale, text })),
    );
    if (!checked.ok) {
      return err(
        checked.error.code === 'validation.failed'
          ? { code: 'working-copy.invalid-content' as const }
          : checked.error.code === 'request.throttled'
            ? { code: 'access.unavailable' as const }
            : checked.error,
      );
    }
    // Anything that is not plainly clean refuses, so an unknown verdict can never pass.
    const refused = checked.value.flatMap((verdict) =>
      verdict.code === 'clean' ? [] : (refusalOf(verdict) ?? []),
    );
    if (checked.value.some((verdict) => verdict.code !== 'clean') && refused.length === 0) {
      return err({ code: 'working-copy.invalid-content' });
    }
    if (refused.length > 0) {
      this.#logger.warn({
        msg: 'catalog.submit-product.claim-text-refused',
        refusedFields: refused.length,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'claim-text.refused', fields: refused });
    }
    const checkedHash = first.value.contentHash;
    const revisionId = input.revisionId ?? this.deps.ids.next<'ProductRevision'>();

    // The seller's claim asks against the frozen revision, outside any unit (design 5.1a).
    if (input.claims !== undefined) {
      const asked = await input.claims.ask({
        product: first.value.product,
        revisionId,
        content: first.value.content,
      });
      if (!asked.ok) return asked;
    }

    // 2. Freeze again and store, in one unit.
    try {
      const stored = await unitOfWork.run<SubmitProductOutput, SubmitProductFailure>(
        market,
        async () => {
          const loaded = await this.#load(context, input, author);
          if (!loaded.ok) return loaded;
          const { product, copy } = loaded.value;
          const frozen = await freeze.freeze(market, product, copy, freezeOptions);
          if (!frozen.ok) return frozen;
          if (frozen.value.contentHash !== checkedHash) return err({ code: 'conflict.stale' });
          const now = this.deps.clock.now();
          const publishedId = product.state.publishedRevisionId;
          const published =
            publishedId === null
              ? null
              : await revisions.find(market, product.state.id, publishedId);
          if (publishedId !== null && published === null) return err({ code: 'conflict.stale' });
          const classification = classify(
            published === null ? null : summaryOf(published.content),
            summaryOf(frozen.value.content),
            sensitiveChanges,
          );
          let approvalRequired: boolean;
          try {
            approvalRequired = await policy.approvalRequired(market);
          } catch {
            return err({ code: 'access.unavailable' });
          }
          let sensitiveRevisionPending = false;
          if (author.kind === 'seller' && product.state.pendingRevisionId !== null) {
            const pending = await revisions.find(
              market,
              product.state.id,
              product.state.pendingRevisionId,
            );
            if (pending === null) return err({ code: 'conflict.stale' });
            sensitiveRevisionPending = pending.sensitive;
          }
          const outcome = decideOutcome({
            classification,
            approvalRequired,
            sensitiveRevisionPending,
            author: author.kind === 'seller' ? 'seller' : 'admin-platform',
          });
          const revisionNo = await revisions.nextRevisionNo(market, product.state.id);
          const submitted = product.submitRevision({
            revisionId,
            baseRevisionId: publishedId,
            outcome,
            authorKind: author.kind,
            familyCode: frozen.value.familyCode,
            replacePending: input.replacePending,
            revisionVariantIds: frozen.value.content.variants.map(
              (variant) => variant.variantId as Id<'Variant'>,
            ),
            maxVariants,
            now,
          });
          if (!submitted.ok) return err(submitted.error);
          // Inactive start: the pause is part of the publish, in this unit and with its events.
          const pausedAtPublish = input.pauseOnPublish === true && submitted.value.published;
          // Fail closed (Hassan L-585-2): an Inactive start that does not publish would leave a
          // pending revision that a later approval publishes active, unpaused. Nothing is written
          // yet, so the refusal leaves no trace.
          if (input.pauseOnPublish === true && !submitted.value.published) {
            return err({ code: 'product.not-published' });
          }
          if (pausedAtPublish) {
            const paused = product.pause({ accountId: actor.accountId, now });
            if (!paused.ok) return err(paused.error);
          }
          const revision: StoredRevision = {
            id: revisionId,
            productId: product.state.id,
            revisionNo,
            typeCode: frozen.value.typeCode,
            kind: 'submission',
            baseRevisionId: publishedId,
            revertedFromRevisionId: null,
            sensitive: outcome.sensitive,
            sensitiveReasons: outcome.reasons,
            contentHash: frozen.value.contentHash,
            authorKind: author.kind,
            authorAccountId: actor.accountId,
            actingAdminAccountId: null,
            submittedAt: now,
            fieldProvenance:
              this.deps.aiSuggestions === undefined
                ? null
                : provenanceOf(
                    frozen.value.content.texts,
                    await this.deps.aiSuggestions.forProduct(
                      market,
                      product.state.id,
                      'description',
                      MAX_COMPARED_SUGGESTIONS,
                    ),
                  ),
            taxDefault: frozen.value.taxDefault,
            content: frozen.value.content,
          };
          await revisions.add(market, revision);
          await products.save(market, product);
          if (author.kind === 'seller') {
            await this.#queueUnchecked(
              market,
              product.state.id,
              frozen.value.content.imageIds,
              now,
            );
          }
          const publishedAtOnce = submitted.value.published;
          if (publishedAtOnce) {
            // The brand entity follows the published `brand` text (it stays readable meanwhile).
            await this.deps.brandAssigner?.assignFromPublished(
              market,
              product.state.id,
              brandValueOf(frozen.value.content.attributeValues),
            );
          }
          if (input.claims !== undefined) {
            // After the product row: a tag write locks the product before its Offer (slice 11).
            const settled = await input.claims.settle(
              { product, revisionId, content: frozen.value.content },
              { published: publishedAtOnce },
            );
            if (!settled.ok) return settled;
          }
          if (publishedAtOnce && product.state.scope === 'PLATFORM') {
            // Rule M1 (design 5.4): every PLATFORM publish marks the tags of the product's
            // Offers `rechecking` in this unit and asks the fan-out to re-ask them.
            await markProductForReevaluation(this.deps, market, {
              productId: product.state.id,
              revisionId,
              actor: { kind: 'admin', accountId: actor.accountId },
              now,
            });
          }
          await this.deps.outbox.append(context, product.pendingEvents);
          if (pausedAtPublish) {
            // A product published in this unit has no Offer yet, so no Offer cause is added.
            await this.deps.audit!.record(
              context,
              ProductPausedAudit.entry(product.state.id, {
                before: { paused: false },
                after: { paused: true, scope: scopeCode(product.state.scope), offerCount: 0 },
              }),
            );
          }
          return ok({ revisionId, revisionNo, published: publishedAtOnce });
        },
        author.kind === 'admin' ? { timeoutMs: PLATFORM_PUBLISH_TIMEOUT_MS } : undefined,
      );
      this.#logger.log({
        msg: 'catalog.submit-product',
        code: stored.ok ? (stored.value.published ? 'published' : 'pending') : stored.error.code,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return stored;
    } catch (error) {
      if (error instanceof StaleAggregateError) {
        this.#logger.warn({
          msg: 'catalog.submit-product.stale',
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        return err({ code: 'conflict.stale' });
      }
      throw error;
    }
  }

  /** One ordinary upload job for every photo of the revision that never had one; none while off. */
  async #queueUnchecked(
    market: MarketContext,
    productId: Id<'Product'>,
    imageIds: readonly string[],
    createdAt: Temporal.Instant,
  ): Promise<void> {
    const { photoStudio, ids } = this.deps;
    if (photoStudio === undefined || imageIds.length === 0) return;
    const photos = await photoStudio.photosWithoutJob(market, productId, imageIds);
    if (photos.length === 0) return;
    const settings = await photoStudio.currentSettings(market);
    if (settings?.enabled !== true) return;
    for (const imageId of photos) {
      await photoStudio.enqueue(market, {
        id: ids.next<'PhotoStudioJob'>(),
        imageId,
        productId,
        settingsVersion: settings.version,
        engineVersion: STUDIO_ENGINE_VERSION,
        priority: 0,
        createdAt,
      });
    }
  }

  async #load(context: CallContext, input: SubmitProductInput, author: Author) {
    const { market } = context;
    const product = await this.deps.products.findById(market, input.productId);
    if (product === null) return err({ code: 'product.not-found' as const });
    if (author.kind === 'seller') {
      // A seller submits their own SELLER products; another seller's, a PLATFORM one and a
      // missing one answer alike, so the answer reveals nothing.
      if (product.state.scope !== 'SELLER' || product.state.ownerSellerId !== author.sellerId) {
        return err({ code: 'product.not-found' as const });
      }
    } else if (product.state.scope !== 'PLATFORM') {
      // An admin submits PLATFORM products only; the aggregate says so again at the submit.
      return err({ code: 'product.platform-admin-only' as const });
    }
    const copy = await this.deps.workingCopies.find(market, product.state.id);
    if (copy === null) return err({ code: 'working-copy.not-found' as const });
    return ok({ product, copy });
  }
}

type Author =
  { readonly kind: 'admin' } | { readonly kind: 'seller'; readonly sellerId: Id<'Seller'> };
