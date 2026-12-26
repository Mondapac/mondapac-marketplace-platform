import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import {
  StaleAggregateError,
  TransactionConflictError,
} from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { ProductTaxCategoryOverriddenAudit } from '../../domain/audit';
import { moveNoticeRetryAt } from '../../domain/category-move-notice';
import { taxDiffers } from '../../domain/product-tax';
import {
  TAX_CORRECTION_ATTEMPTS,
  type TaxCorrectionSkip,
} from '../../domain/product-tax-correction';
import { buildTaxOverrideContent } from '../../domain/revision-freeze';
import type { StoredRevision } from '../../domain/stored-revision';
import { readTaxDefaults, type TaxDefaultsDependencies } from '../categories/category-tax-rules';
import type { OfferRepository } from '../ports/offer.repository';
import type { OfferOwnerContact, OfferOwnerMailSettings } from '../ports/offer-owner-notices';
import type { ProductRepository } from '../ports/product.repository';
import type { ProductRevisionRepository } from '../ports/product-revision.repository';
import type { ProductTaxAcceptanceStore } from '../ports/product-tax-acceptance.store';
import type {
  ProductTaxCorrectionStore,
  TaxCorrectionBatch,
  TaxCorrectionItem,
} from '../ports/product-tax-correction.store';
import type { TagReevaluationRequestRepository } from '../ports/tag-reevaluation-requests';
import type { WorkingCopyRepository } from '../ports/working-copy.repository';
import { revisionContentHash } from '../revisions/revision-content-hash';
import { taxCorrectionMail } from '../seller-mails';
import { taxCorrectionDigest } from '../products/product-tax-corrections';
import { markProductForReevaluation } from '../tags/publish-fan-out';

/** The lease a runner holds on a batch; renewed after every product and mail. */
export const TAX_CORRECTION_LEASE_MS = 2 * 60_000;
/** One turn works at most this long; the job's lock is longer, so a turn ends inside it. */
export const TAX_CORRECTION_TURN_MS = 8 * 60_000;
/** A product unit publishes a revision and marks the product's Offers. */
const PRODUCT_UNIT_TIMEOUT_MS = 30_000;

export interface ProductTaxCorrectionsRunInput {
  readonly budgetMs: number;
}

type TurnOutcome = 'done' | 'budget' | 'lease-lost' | 'products-pending' | 'notices-pending';

export type ProductTaxCorrectionsRunOutput =
  | { readonly ran: false }
  | {
      readonly ran: true;
      readonly correctionId: Id<'ProductTaxCorrection'>;
      /**
       * `products-pending`: a product whose unit failed is tried again when the lease ran out.
       * `notices-pending`: every product is handled, a seller's mail is tried again later.
       */
      readonly outcome: TurnOutcome;
      readonly corrected: number;
      readonly skipped: number;
      readonly failed: number;
    };

export interface ProductTaxCorrectionsRunDependencies extends TaxDefaultsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly taxCorrections: ProductTaxCorrectionStore;
  readonly products: ProductRepository;
  readonly revisions: ProductRevisionRepository;
  readonly taxAcceptances: Pick<ProductTaxAcceptanceStore, 'facts' | 'accept'>;
  readonly workingCopies: WorkingCopyRepository;
  readonly policy: TaxDefaultsDependencies['policy'] & {
    locales(market: CallContext['market']): { readonly default: string };
  };
  readonly offers: OfferRepository;
  readonly requests: TagReevaluationRequestRepository;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly ownerContacts: OfferOwnerContact;
  readonly mailSettings: OfferOwnerMailSettings;
  readonly mailTransport: MailTransport;
  readonly mailTexts: MailTextsReader;
}

/** `handled`: another runner settled it. `again`: its unit failed and is tried again next turn. */
type ItemOutcome = 'corrected' | 'skipped' | 'failed' | 'handled' | 'again';

/**
 * `catalog.run-product-tax-corrections` (catalog design 4.3; tax section PR 1.6): the job behind
 * "Correct tax". Rule `system`, one call per hosted Market. A turn takes the batch confirmed first
 * and works its waiting products, one unit each: the product is locked at the version read; when its
 * published revision is no longer the one the admin saw it is skipped (`product.changed`), so the
 * code never covers something else. Else a `tax-override` revision (the published content with only
 * the tax category changed, in the name of the admin who confirmed) is published at once, with the
 * admin's reason on its decision row; a pending seller revision stays pending and has to be sent
 * again. In the same unit: the seller's draft follows when it still held the replaced tax category
 * (else their next edit would bring it back); a product that now differs from its category on purpose
 * is accepted as such, for the category value the admin saw; the Offers' tags are asked again; the
 * audit entry and the events are stored; the item is settled. A product whose unit fails is
 * tried again in the next turns, a lease apart, and recorded as failed at its last attempt; the
 * others go on. Orders keep what they were placed with.
 *
 * Then each seller gets one mail that lists their corrected products. A failed send is tried again
 * with a back-off and given up at its last attempt; at-least-once, because the mark is written after
 * the send. The batch is done when no product and no mail waits.
 */
export class ProductTaxCorrectionsRun extends UseCase<
  ProductTaxCorrectionsRunInput,
  ProductTaxCorrectionsRunOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-tax-corrections-run',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('ProductTaxCorrectionsRun');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductTaxCorrectionsRunDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ProductTaxCorrectionsRunInput,
  ): Promise<Result<ProductTaxCorrectionsRunOutput, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { deps } = this;
    const { market } = context;
    const holder = randomUUID();
    const started = deps.clock.now();
    const lease = () => deps.clock.now().add({ milliseconds: TAX_CORRECTION_LEASE_MS });
    const batch = await this.#write(context, () =>
      deps.taxCorrections.claim(market, holder, started, lease()),
    );
    if (batch === null) return ok({ ran: false });

    const totals = { corrected: 0, skipped: 0, failed: 0 };
    const end = (outcome: TurnOutcome) => {
      this.#logger.log({
        msg: 'catalog.run-product-tax-corrections',
        code: outcome,
        correctionId: batch.id,
        ...totals,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return ok({ ran: true as const, correctionId: batch.id, outcome, ...totals });
    };
    const overBudget = (): boolean =>
      deps.clock.now().epochMilliseconds - started.epochMilliseconds >= input.budgetMs;
    const keep = () =>
      this.#write(context, () => deps.taxCorrections.renew(market, batch.id, holder, lease()));

    const items = await this.#read(context, () => deps.taxCorrections.items(market, batch.id));
    // The code covered exactly what the digest says; a batch that says something else now is given up.
    const intact = taxCorrectionDigest(batch.reason, items) === batch.digest;
    if (!intact) {
      this.#logger.error({
        msg: 'catalog.run-product-tax-corrections.digest-mismatch',
        correctionId: batch.id,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    let again = false;
    for (const item of items) {
      if (item.state !== 'waiting') continue;
      if (overBudget()) return end('budget');
      const outcome = intact
        ? await this.#correct(context, batch, item)
        : await this.#failed(context, batch, item, 1);
      if (outcome === 'again') again = true;
      else if (outcome !== 'handled') totals[outcome] += 1;
      if (!(await keep())) return end('lease-lost');
    }
    // One mail per seller: it waits until every product has its outcome.
    if (again) return end('products-pending');

    const locale = deps.policy.locales(market).default;
    for (;;) {
      if (overBudget()) return end('budget');
      const notice = await this.#read(context, () =>
        deps.taxCorrections.dueNotice(market, batch.id, locale, deps.clock.now()),
      );
      if (notice === null) break;
      const sent = await this.#mail(context, notice.sellerId, notice.products);
      const now = deps.clock.now();
      const nextAttemptAt = sent ? null : moveNoticeRetryAt(notice.attempts, now);
      await this.#write(context, () =>
        deps.taxCorrections.noticeSettled(
          market,
          batch.id,
          notice.sellerId,
          sent ? { sent } : { sent, attempts: notice.attempts + 1, nextAttemptAt },
          now,
        ),
      );
      if (!sent) {
        this.#logger[nextAttemptAt === null ? 'error' : 'warn']({
          msg: `catalog.run-product-tax-corrections.notice-${nextAttemptAt === null ? 'failed' : 'deferred'}`,
          correctionId: batch.id,
          attempts: notice.attempts + 1,
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
      }
      if (!(await keep())) return end('lease-lost');
    }
    if (await this.#read(context, () => deps.taxCorrections.hasOpenNotices(market, batch.id))) {
      return end('notices-pending');
    }
    const finished = await this.#write(context, () =>
      deps.taxCorrections.finish(market, batch.id, holder, deps.clock.now()),
    );
    return end(finished ? 'done' : 'lease-lost');
  }

  async #correct(
    context: CallContext,
    batch: TaxCorrectionBatch,
    item: TaxCorrectionItem,
  ): Promise<ItemOutcome> {
    const { deps } = this;
    for (let attempt = 0; ; attempt += 1) {
      try {
        const done = await deps.unitOfWork.run<ItemOutcome, never>(
          context.market,
          async () => ok(await this.#correctInUnit(context, batch, item)),
          { timeoutMs: PRODUCT_UNIT_TIMEOUT_MS },
        );
        if (!done.ok) throw new Error('product-tax-corrections: the product unit failed');
        return done.value;
      } catch (error) {
        // Another write of the product won, or held it too long: read it again once.
        const contended =
          error instanceof StaleAggregateError || error instanceof TransactionConflictError;
        if (contended && attempt === 0) continue;
        this.#logger.error({
          msg: 'catalog.run-product-tax-corrections.item-failed',
          error: error instanceof Error ? error.name : 'unknown',
          correctionId: batch.id,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
        });
        return this.#failed(context, batch, item, TAX_CORRECTION_ATTEMPTS);
      }
    }
  }

  async #failed(
    context: CallContext,
    batch: TaxCorrectionBatch,
    item: TaxCorrectionItem,
    attempts: number,
  ): Promise<ItemOutcome> {
    const { taxCorrections, clock } = this.deps;
    const givenUp = await this.#write(context, () =>
      taxCorrections.attemptFailed(context.market, batch.id, item.productId, attempts, clock.now()),
    );
    return givenUp ? 'failed' : 'again';
  }

  async #correctInUnit(
    context: CallContext,
    batch: TaxCorrectionBatch,
    item: TaxCorrectionItem,
  ): Promise<ItemOutcome> {
    const { deps } = this;
    const { market } = context;
    const { productId, fromRevisionId } = item;
    const now = deps.clock.now();
    const skip = async (code: TaxCorrectionSkip): Promise<ItemOutcome> =>
      (await deps.taxCorrections.settle(
        market,
        batch.id,
        productId,
        { state: 'skipped', skip: code },
        now,
      ))
        ? 'skipped'
        : 'handled';

    const product = await deps.products.findById(market, productId);
    if (product === null || product.state.status !== 'published') {
      return skip('product.not-published');
    }
    if (product.state.scope !== 'SELLER' || product.state.ownerSellerId !== item.sellerId) {
      return skip('product.seller-only');
    }
    if (product.state.publishedRevisionId !== fromRevisionId) return skip('product.changed');
    // The product row first (lock order: product, draft, Offers): a save of the seller's draft or a
    // publish that is running is waited for and then read.
    const version = product.persistedVersion!;
    if (!(await deps.products.lockAtVersion(market, productId, version))) {
      throw new StaleAggregateError('product', productId);
    }
    const published = await deps.revisions.find(market, productId, fromRevisionId);
    if (published === null) throw new Error('product-tax-corrections: no published revision');
    const built = buildTaxOverrideContent(
      published.content,
      item.toTaxCode,
      deps.policy.taxCategoryCodes(market),
    );
    if (!built.ok) {
      return skip(
        built.error.code === 'tax-category.unknown' ? 'tax.not-offered' : 'tax.unchanged',
      );
    }

    const revisionId = deps.ids.next<'ProductRevision'>();
    const overridden = product.publishTaxOverride({
      revisionId,
      fromRevisionId,
      revisionTypeCode: published.typeCode,
      now,
    });
    if (!overridden.ok) throw new Error('product-tax-corrections: the publish was refused');
    const revision: StoredRevision = {
      id: revisionId,
      productId,
      revisionNo: await deps.revisions.nextRevisionNo(market, productId),
      // The override copies the base revision's own type (M-9).
      typeCode: published.typeCode,
      kind: 'tax-override',
      baseRevisionId: fromRevisionId,
      revertedFromRevisionId: null,
      sensitive: false,
      sensitiveReasons: [],
      contentHash: revisionContentHash(built.value),
      authorKind: 'admin',
      authorAccountId: batch.createdByAccountId,
      actingAdminAccountId: null,
      submittedAt: now,
      content: built.value,
    };
    await deps.revisions.add(market, revision);
    await deps.products.save(market, product);
    await deps.revisions.recordDecision(market, {
      revisionId,
      outcome: 'published',
      publishKind: 'admin-authored',
      reasonCode: null,
      taxReason: batch.reason,
      requiredChecks: [],
      confirmedChecks: [],
      decidedByAccountId: batch.createdByAccountId,
      productVersion: version,
      decidedAt: now,
    });
    await this.#followDraft(context, item, revisionId);
    const accepted = await this.#acceptDifference(context, batch, item, revisionId);
    // The tax category is no fact of a claim, but every badge rests on the published revision: the
    // Offers' tags are asked again, as after "Move products".
    await markProductForReevaluation(deps, market, {
      productId,
      revisionId,
      actor: { kind: 'system', accountId: null },
      now,
    });
    await deps.outbox.append(context, product.pendingEvents);
    await deps.audit.record(
      context,
      ProductTaxCategoryOverriddenAudit.entry(productId, {
        before: { revisionId: fromRevisionId },
        after: {
          revisionId,
          correctionId: batch.id,
          requestedBy: batch.createdByAccountId,
          differenceAccepted: accepted,
        },
      }),
    );
    if (
      !(await deps.taxCorrections.settle(
        market,
        batch.id,
        productId,
        { state: 'corrected', revisionId },
        now,
      ))
    ) {
      // Another runner settled it: nothing of this unit may stay.
      throw new Error('product-tax-corrections: the product was handled already');
    }
    return 'corrected';
  }

  /** The seller's draft takes the new tax category when it still held the replaced one. */
  async #followDraft(
    context: CallContext,
    item: TaxCorrectionItem,
    revisionId: Id<'ProductRevision'>,
  ): Promise<void> {
    const { deps } = this;
    const copy = await deps.workingCopies.find(context.market, item.productId);
    if (copy === null || copy.content['taxCategoryCode'] !== item.fromTaxCode) return;
    // Its reason explained the tax category that goes away.
    const { taxReason: _dropped, ...rest } = copy.content;
    void _dropped;
    await deps.workingCopies.save(context.market, {
      ...copy,
      content: { ...rest, taxCategoryCode: item.toTaxCode },
      baseRevisionId:
        copy.baseRevisionId === item.fromRevisionId ? revisionId : copy.baseRevisionId,
    });
  }

  /**
   * An admin who gives a product another tax category than its category's has judged that difference:
   * it is accepted, unless the category gives another value by now than the one they saw.
   */
  async #acceptDifference(
    context: CallContext,
    batch: TaxCorrectionBatch,
    item: TaxCorrectionItem,
    revisionId: Id<'ProductRevision'>,
  ): Promise<boolean> {
    const { deps } = this;
    const { market } = context;
    const { productId, toTaxCode, categoryTaxCode } = item;
    if (categoryTaxCode === null || !taxDiffers(toTaxCode, categoryTaxCode)) return false;
    const [facts] = await deps.taxAcceptances.facts(market, [productId]);
    const defaultOf = await readTaxDefaults(deps, market);
    const categoryId = facts?.published?.categoryId ?? null;
    if (defaultOf === null || categoryId === null || defaultOf(categoryId) !== categoryTaxCode) {
      return false;
    }
    await deps.taxAcceptances.accept(
      market,
      [
        {
          id: deps.ids.next<'ProductTaxAcceptance'>(),
          productId,
          revisionId,
          taxCategoryCode: toTaxCode,
          categoryTaxCode,
          reason: batch.reason,
          source: 'correction',
          replaces: facts?.accepted?.id ?? null,
        },
      ],
      batch.createdByAccountId,
      deps.clock.now(),
    );
    return true;
  }

  /** True when the mail went out, or the seller has no address to send to. */
  async #mail(
    context: CallContext,
    sellerId: Id<'Seller'>,
    products: Parameters<typeof taxCorrectionMail>[0]['products'],
  ): Promise<boolean> {
    const { deps } = this;
    const { market } = context;
    try {
      const to = await deps.ownerContacts.emailOf(context, sellerId);
      if (to === null) return true;
      const mail = taxCorrectionMail({ products }, await deps.mailTexts.inForce(market));
      await deps.mailTransport.send({
        ...mail,
        to,
        from: deps.mailSettings.sender(market),
        marketId: market.marketId,
      });
      return true;
    } catch {
      return false;
    }
  }

  async #read<T>(context: CallContext, work: () => Promise<T>): Promise<T> {
    const done = await this.deps.unitOfWork.run(context.market, async () => ok(await work()), {
      readOnly: true,
    });
    if (!done.ok) throw new Error('product-tax-corrections: the read unit failed');
    return done.value;
  }

  async #write<T>(context: CallContext, work: () => Promise<T>): Promise<T> {
    const done = await this.deps.unitOfWork.run(context.market, async () => ok(await work()));
    if (!done.ok) throw new Error('product-tax-corrections: the unit failed');
    return done.value;
  }
}
