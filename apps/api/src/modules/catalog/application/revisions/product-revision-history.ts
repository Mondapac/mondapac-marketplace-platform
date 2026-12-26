import type { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  ChangeActorsRefused,
  type ChangeActorSource,
} from '../../../../platform/audit/change-trail';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { ProductState } from '../../domain/product';
import type { RevisionKind } from '../../domain/stored-revision';
import { invalid, type ValidationFailure } from '../own-reads/own-reads.shared';
import type { ProductRepository } from '../ports/product.repository';
import type {
  ProductRevisionHistoryReader,
  ProductRevisionHistoryRecord,
} from '../ports/product-revision-history.reader';

// The revision history of one seller product (revision history design, phase 4): the shared read
// behind the admin version review's History card and the seller product page's History. Keyset
// paged by revision number, no silent cap. Account ids never leave the server: who sent or decided
// a revision is named through identity's change-actors rule, so who may be named is identity's.

/** The default and largest page of the history. */
export const PRODUCT_HISTORY_PAGE_DEFAULT = 20;
export const PRODUCT_HISTORY_PAGE_MAX = 50;

/**
 * Who sent or decided a revision, as the asking side may see it. `member`: a person of the asker's
 * own side, named when identity can (null: a former member). `platform`: Mondapac staff seen by a
 * seller, never named. `seller`: the shop, seen by an admin (the page shows the store name).
 * `system`: an automatic step. `team`: a member of the asking seller's own team whose name could
 * not be read (a seller not approved yet).
 */
export interface ProductRevisionActor {
  readonly kind: 'member' | 'platform' | 'seller' | 'system' | 'team';
  readonly displayName: string | null;
}

export interface ProductRevisionHistoryItem {
  readonly revisionId: string;
  readonly no: number;
  readonly kind: RevisionKind;
  readonly at: string;
  readonly by: ProductRevisionActor;
  /** An admin sent it while acting as the seller (IMP-06); only ever true for an admin asking. */
  readonly actingAs: boolean;
  /** The sensitive-change codes the submit derived (SENSITIVE_REASONS). */
  readonly reasons: readonly string[];
  /** What an admin's tax correction did and why (`kind` `tax-override`), else null. */
  readonly taxCorrection: ProductRevisionHistoryRecord['taxCorrection'];
  /** The product's published or pending revision now, else null. */
  readonly current: 'published' | 'pending' | null;
  readonly decision: {
    readonly outcome: 'published' | 'changes-requested' | 'superseded';
    readonly publishKind: string | null;
    readonly supersededCause: string | null;
    readonly reasonCode: string | null;
    readonly at: string;
    readonly by: ProductRevisionActor;
  } | null;
}

export interface ProductRevisionHistoryOutput {
  /** Newest first. */
  readonly items: readonly ProductRevisionHistoryItem[];
  /** The `before` of the next (older) page, or null on the last page. */
  readonly next: number | null;
  /** How many revisions the product has in all. */
  readonly total: number;
}

export type ProductRevisionHistoryFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'product.not-found' }
  | ValidationFailure;

export interface ProductRevisionHistoryDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly products: Pick<ProductRepository, 'findById'>;
  readonly revisionHistory: ProductRevisionHistoryReader;
  readonly actors: ChangeActorSource;
}

export interface HistoryRequest {
  readonly productId: Id<'Product'>;
  readonly before: number | null;
  readonly limit: number;
}

const INPUT_KEYS = new Set(['productId', 'before', 'limit']);

/** A closed request: the product id, an optional `before` revision number, an optional `limit`. */
export function parseHistoryRequest(
  input: unknown,
): Result<HistoryRequest, ValidationFailure | { readonly code: 'product.not-found' }> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return invalid('body', 'type');
  }
  const body = input as Record<string, unknown>;
  const unknown = Object.keys(body).find((key) => !INPUT_KEYS.has(key));
  if (unknown !== undefined) return invalid('query', 'unknown');
  const id = typeof body['productId'] === 'string' ? parseId<'Product'>(body['productId']) : null;
  if (id === null || !id.ok) return err({ code: 'product.not-found' });
  const before = wholeOf(body['before'], 2, Number.MAX_SAFE_INTEGER);
  if (before === undefined) return invalid('before', 'format');
  const limit = wholeOf(body['limit'], 1, PRODUCT_HISTORY_PAGE_MAX);
  if (limit === undefined) return invalid('limit', 'range');
  return ok({ productId: id.value, before, limit: limit ?? PRODUCT_HISTORY_PAGE_DEFAULT });
}

/** A whole number in range from a query value, null when absent, undefined when malformed. */
function wholeOf(raw: unknown, min: number, max: number): number | null | undefined {
  if (raw === undefined) return null;
  if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
  const text = String(raw);
  if (!/^[0-9]{1,16}$/.test(text)) return undefined;
  const value = Number(text);
  return value >= min && value <= max ? value : undefined;
}

/**
 * Reads one page of a product's revisions in one read-only unit, after `allowed` says the product
 * is one the asker may read (a product it may not read answers `product.not-found`, exactly like a
 * missing one), then names the people outside the unit.
 */
export async function readProductHistory(
  deps: ProductRevisionHistoryDependencies,
  context: CallContext,
  request: HistoryRequest,
  allowed: (state: ProductState) => boolean,
  name: (
    records: readonly ProductRevisionHistoryRecord[],
  ) => Promise<Result<Namer, { readonly code: 'access.unavailable' }>>,
): Promise<Result<ProductRevisionHistoryOutput, ProductRevisionHistoryFailure>> {
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const product = await deps.products.findById(market, request.productId);
      if (product === null || !allowed(product.state)) return ok(null);
      const page = await deps.revisionHistory.page(
        market,
        request.productId,
        request.before,
        request.limit + 1,
      );
      return ok({ state: product.state, page });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'access.unavailable' });
  if (read.value === null) return err({ code: 'product.not-found' });
  const { state, page } = read.value;
  const records = page.records.slice(0, request.limit);
  const namer = await name(records);
  if (!namer.ok) return namer;
  const items = records.map((record) => itemOf(record, state, namer.value));
  const last = records.at(-1);
  return ok({
    items,
    next: page.records.length > request.limit && last !== undefined ? last.revisionNo : null,
    // Counted in the same read-only unit as the page (READ COMMITTED, ADR-0025): a revision
    // submitted between the two statements can make the total one ahead of the pages; the next
    // read agrees again. Revisions are never deleted, so the total never runs behind.
    total: page.total,
  });
}

/** How one page names its people, for the side that asks. */
export interface Namer {
  readonly author: (record: ProductRevisionHistoryRecord) => {
    readonly by: ProductRevisionActor;
    readonly actingAs: boolean;
  };
  readonly decider: (
    decision: NonNullable<ProductRevisionHistoryRecord['decision']>,
  ) => ProductRevisionActor;
}

function itemOf(
  record: ProductRevisionHistoryRecord,
  state: ProductState,
  namer: Namer,
): ProductRevisionHistoryItem {
  const { by, actingAs } = namer.author(record);
  const { decision } = record;
  return {
    revisionId: record.revisionId,
    no: record.revisionNo,
    kind: record.kind,
    at: record.submittedAt.toString(),
    by,
    actingAs,
    reasons: [...record.sensitiveReasons],
    taxCorrection: record.taxCorrection,
    current:
      state.publishedRevisionId === record.revisionId
        ? 'published'
        : state.pendingRevisionId === record.revisionId
          ? 'pending'
          : null,
    decision:
      decision === null
        ? null
        : {
            outcome: decision.outcome,
            publishKind: decision.publishKind,
            supersededCause: decision.supersededCause,
            reasonCode: decision.reasonCode,
            at: decision.decidedAt.toString(),
            by: namer.decider(decision),
          },
  };
}

/** The most accounts one identity name lookup takes (MAX_CHANGE_ACTOR_IDS). */
const ACTOR_BATCH = 100;

/** The names identity gives the asker for these accounts; absent ones are not named. */
export async function labelsFor(
  actors: ChangeActorSource,
  context: CallContext,
  ids: readonly string[],
): Promise<ReadonlyMap<string, { kind: 'member' | 'platform'; displayName: string | null }>> {
  const unique = [...new Set(ids)];
  const labels = new Map<string, { kind: 'member' | 'platform'; displayName: string | null }>();
  for (let start = 0; start < unique.length; start += ACTOR_BATCH) {
    const batch = await actors.labelsOf(context, unique.slice(start, start + ACTOR_BATCH));
    for (const [id, label] of batch) labels.set(id, label);
  }
  return labels;
}

/** The admin's view: admins named, the shop as `seller`, an acting admin named and flagged. */
export function adminNamer(
  actors: ChangeActorSource,
  context: CallContext,
): (
  records: readonly ProductRevisionHistoryRecord[],
) => Promise<Result<Namer, { readonly code: 'access.unavailable' }>> {
  return async (records) => {
    const ids = records.flatMap((record) => [
      ...(record.authorKind === 'admin' ? [record.authorAccountId] : []),
      ...(record.actingAdminAccountId === null ? [] : [record.actingAdminAccountId]),
      ...(record.decision?.decidedByKind === 'admin' && record.decision.decidedByAccountId !== null
        ? [record.decision.decidedByAccountId]
        : []),
    ]);
    let labels: Awaited<ReturnType<typeof labelsFor>>;
    try {
      labels = await labelsFor(actors, context, ids);
    } catch {
      return err({ code: 'access.unavailable' });
    }
    const admin = (id: string | null): ProductRevisionActor => {
      const label = id === null ? undefined : labels.get(id);
      return label?.kind === 'member'
        ? { kind: 'member', displayName: label.displayName }
        : { kind: 'member', displayName: null };
    };
    return ok({
      author: (record) =>
        record.authorKind === 'admin'
          ? { by: admin(record.authorAccountId), actingAs: false }
          : record.actingAdminAccountId !== null
            ? { by: admin(record.actingAdminAccountId), actingAs: true }
            : { by: { kind: 'seller', displayName: null }, actingAs: false },
      decider: (decision) =>
        decision.decidedByKind === 'admin'
          ? admin(decision.decidedByAccountId)
          : decision.decidedByKind === 'seller'
            ? { kind: 'seller', displayName: null }
            : { kind: 'system', displayName: null },
    });
  };
}

/**
 * The seller's view: members of its own team named, any admin (an author, an acting admin, a
 * reviewer) as `platform` with no name or id (PA 10). A seller that is not approved yet may not
 * read its team's names (identity refuses it): its team's people show as `team` and the history
 * still opens. Any other failure to read the names answers `access.unavailable`, never a guess.
 */
export function sellerNamer(
  actors: ChangeActorSource,
  context: CallContext,
): (
  records: readonly ProductRevisionHistoryRecord[],
) => Promise<Result<Namer, { readonly code: 'access.unavailable' }>> {
  return async (records) => {
    const ids = records.flatMap((record) => [
      ...(record.authorKind === 'seller' && record.actingAdminAccountId === null
        ? [record.authorAccountId]
        : []),
      ...(record.decision?.decidedByKind === 'seller' && record.decision.decidedByAccountId !== null
        ? [record.decision.decidedByAccountId]
        : []),
    ]);
    let labels: Awaited<ReturnType<typeof labelsFor>> | null;
    try {
      labels = await labelsFor(actors, context, ids);
    } catch (error) {
      if (!(error instanceof ChangeActorsRefused && error.code === 'access.seller-not-approved')) {
        return err({ code: 'access.unavailable' });
      }
      labels = null;
    }
    const member = (id: string | null): ProductRevisionActor => {
      if (labels === null) return { kind: 'team', displayName: null };
      const label = id === null ? undefined : labels.get(id);
      if (label === undefined) return { kind: 'member', displayName: null };
      return label.kind === 'platform'
        ? { kind: 'platform', displayName: null }
        : { kind: 'member', displayName: label.displayName };
    };
    const platform: ProductRevisionActor = { kind: 'platform', displayName: null };
    return ok({
      author: (record) => ({
        by:
          record.authorKind === 'admin' || record.actingAdminAccountId !== null
            ? platform
            : member(record.authorAccountId),
        actingAs: false,
      }),
      decider: (decision) =>
        decision.decidedByKind === 'admin'
          ? platform
          : decision.decidedByKind === 'seller'
            ? member(decision.decidedByAccountId)
            : { kind: 'system', displayName: null },
    });
  };
}

/** Logs the outcome of one history read: codes and counts, never a name. */
export function logged(
  logger: Logger,
  name: string,
  context: CallContext,
  result: Result<ProductRevisionHistoryOutput, ProductRevisionHistoryFailure>,
): Result<ProductRevisionHistoryOutput, ProductRevisionHistoryFailure> {
  logger.log({
    msg: name,
    outcome: result.ok ? 'read' : result.error.code,
    ...(result.ok ? { rows: result.value.items.length } : {}),
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return result;
}
