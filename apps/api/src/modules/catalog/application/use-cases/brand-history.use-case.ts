import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  AuditReadRefusedError,
  type AuditTrailReader,
  type AuditTrailRow,
} from '../../../../platform/audit/audit-trail-reader';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_READ } from '../../contracts/permissions';
import {
  BrandAliasesChangedAudit,
  BrandApprovedAudit,
  BrandArchivedAudit,
  BrandCreatedAudit,
  BrandEditedAudit,
  BrandMergeDismissedAudit,
  BrandMergedAudit,
  BrandMergedIntoAudit,
  BrandMergeUndoneAudit,
  BrandProposedAudit,
  BrandRestoredAudit,
} from '../../domain/audit';
import { brandIdOf, invalid, type ValidationFailure } from '../brands/brand-views';
import type { BrandReader } from '../ports/brand.reader';

/** The page size when the request names none, and the largest it may name. */
export const BRAND_HISTORY_PAGE = 20;
export const MAX_BRAND_HISTORY_PAGE = 50;
/** Identity names at most this many accounts a call. */
const ACTOR_BATCH = 100;

/** The brand's own audit actions, read as its history (at most 12, the audit reader's limit). */
export const BRAND_HISTORY_ACTIONS = {
  [BrandCreatedAudit.action]: 'created',
  [BrandProposedAudit.action]: 'proposed',
  [BrandEditedAudit.action]: 'edited',
  [BrandApprovedAudit.action]: 'approved',
  [BrandArchivedAudit.action]: 'archived',
  [BrandRestoredAudit.action]: 'restored',
  [BrandMergedAudit.action]: 'merged',
  [BrandAliasesChangedAudit.action]: 'aliases-changed',
  [BrandMergeDismissedAudit.action]: 'merge-dismissed',
  // Brands upgrade PR 2.1: the source's own row of a merge, and an Undo on both brands.
  [BrandMergedIntoAudit.action]: 'merged-into',
  [BrandMergeUndoneAudit.action]: 'merge-undone',
} as const;

export type BrandHistoryAction = (typeof BRAND_HISTORY_ACTIONS)[keyof typeof BRAND_HISTORY_ACTIONS];

/** The parts of a brand an edit can change, as the audit row says (never the text). */
export const BRAND_EDIT_PARTS = [
  'name',
  'slug',
  'summary',
  'originCountry',
  'pictures',
  // Brands upgrade PR 3.1.
  'seo',
  'headerFocus',
  'translations',
] as const;
export type BrandEditPart = (typeof BRAND_EDIT_PARTS)[number];

const EDIT_FLAGS: readonly (readonly [string, BrandEditPart])[] = [
  ['nameChanged', 'name'],
  ['slugChanged', 'slug'],
  ['summaryChanged', 'summary'],
  ['originCountryChanged', 'originCountry'],
  ['imagesChanged', 'pictures'],
  ['seoChanged', 'seo'],
  ['focusChanged', 'headerFocus'],
  ['textsChanged', 'translations'],
];

const STATUSES = new Set(['draft', 'active', 'archived']);

/**
 * Who made a change, as an admin may see it: `member` an admin (named when identity can, null for
 * a former one), `seller` the seller who proposed the brand (named by the page from the brand's own
 * "Proposed by"), `system` a job or the platform.
 */
export interface BrandHistoryActor {
  readonly kind: 'member' | 'seller' | 'system';
  readonly displayName: string | null;
}

/** One change of the brand: codes, flags and counts only, as its audit row holds them. */
export interface BrandHistoryItem {
  /** The audit row's id, also the cursor of the next page. */
  readonly id: string;
  readonly action: BrandHistoryAction;
  readonly at: string;
  readonly by: BrandHistoryActor;
  /** The status before and after, when the row says (null for a side it does not hold). */
  readonly status: { readonly before: string | null; readonly after: string | null } | null;
  /** The parts an edit changed; empty for any other action. */
  readonly changed: readonly BrandEditPart[];
  /**
   * The counts of a merge (`sourceCount`, `productsMoved`, `aliasesAdded`), an alias change
   * (`added`, `removed`, `productsLinked`) or a dismissed merge suggestion (`groupSize`).
   */
  readonly counts: Readonly<Record<string, number>>;
  /** An archive: whether a reason was given (its text is on the brand row). Null otherwise. */
  readonly reasonGiven: boolean | null;
  /** An approval: whether the brand was a seller's proposal. Null otherwise. */
  readonly proposedBySeller: boolean | null;
  /** An Undo of a merge: which side this brand was, and whether the source came back. */
  readonly undo: { readonly side: 'source' | 'target'; readonly brandBack: boolean } | null;
}

export interface BrandHistoryOutput {
  /** Newest first. */
  readonly items: readonly BrandHistoryItem[];
  /** The `after` of the next page, or null when this page was the last. */
  readonly next: string | null;
}

export interface BrandHistoryInput {
  readonly brandId: unknown;
  readonly after?: unknown;
  readonly limit?: unknown;
}

export type BrandHistoryFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' }
  | ValidationFailure;

export interface BrandHistoryDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brandReader: Pick<BrandReader, 'byIds'>;
  readonly auditTrail: AuditTrailReader;
  readonly actors: ChangeActorSource;
}

const objectOf = (side: unknown): Readonly<Record<string, unknown>> =>
  typeof side === 'object' && side !== null && !Array.isArray(side)
    ? (side as Readonly<Record<string, unknown>>)
    : {};

const statusOf = (side: Readonly<Record<string, unknown>>): string | null => {
  const value = side['status'];
  return typeof value === 'string' && STATUSES.has(value) ? value : null;
};

const countsOf = (
  side: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): Record<string, number> =>
  Object.fromEntries(
    keys.flatMap((key) => {
      const value = side[key];
      return Number.isSafeInteger(value) && (value as number) >= 0 ? [[key, value as number]] : [];
    }),
  );

const flagOf = (side: Readonly<Record<string, unknown>>, key: string): boolean | null => {
  const value = side[key];
  return typeof value === 'boolean' ? value : null;
};

/** One audit row as the history words it: only the keys its catalogue entry declares. */
export function brandHistoryFacts(
  row: Pick<AuditTrailRow, 'action' | 'before' | 'after'>,
): Omit<BrandHistoryItem, 'id' | 'at' | 'by'> | null {
  const action = (BRAND_HISTORY_ACTIONS as Readonly<Record<string, BrandHistoryAction>>)[
    row.action
  ];
  if (action === undefined) return null;
  const before = objectOf(row.before);
  const after = objectOf(row.after);
  const status =
    statusOf(before) === null && statusOf(after) === null
      ? null
      : { before: statusOf(before), after: statusOf(after) };
  const counts =
    action === 'merged'
      ? countsOf(after, ['sourceCount', 'productsMoved', 'aliasesAdded'])
      : action === 'merged-into'
        ? countsOf(after, ['productsMoved'])
        : action === 'merge-undone'
          ? countsOf(after, ['productsBack', 'productsKept'])
          : action === 'aliases-changed'
            ? countsOf(after, ['added', 'removed', 'productsLinked'])
            : action === 'merge-dismissed'
              ? countsOf(after, ['groupSize'])
              : action === 'archived'
                ? countsOf(after, ['productsUnlinked', 'spellingsFreed'])
                : action === 'restored'
                  ? countsOf(after, ['spellingsBack'])
                  : {};
  return {
    action,
    status,
    changed:
      action === 'edited'
        ? EDIT_FLAGS.filter(([flag]) => after[flag] === true).map(([, p]) => p)
        : [],
    counts,
    reasonGiven: action === 'archived' ? flagOf(after, 'reasonGiven') : null,
    proposedBySeller: action === 'approved' ? flagOf(after, 'proposedBySeller') : null,
    undo:
      action === 'merge-undone' && (after['side'] === 'source' || after['side'] === 'target')
        ? { side: after['side'], brandBack: after['brandBack'] === true }
        : null,
  };
}

/**
 * `brand.history` (brands v2 phase 5): the History card of the brand page, newest first, read
 * from the brand's own audit rows in the request's Market (created or proposed, edited, approved,
 * archived or turned down, merged into, aliases changed, merge suggestion dismissed). The rows hold
 * codes, flags and counts only, never a name or a spelling, so the history says which parts
 * changed, not their text. Keyset paged by `after` (the last row's id), `limit` 1 to 50 (default
 * 20). The author is named through identity's change-actors rule (an admin by display name); a
 * seller's proposal is `seller`, named by the page. Rule: the key `catalog.brand.read` and the
 * admin population. The log line carries the outcome and counts, never a name.
 */
export class BrandHistory extends UseCase<
  BrandHistoryInput,
  BrandHistoryOutput,
  BrandHistoryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-history',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_READ.key] },
  };

  readonly #logger = new Logger('BrandHistory');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandHistoryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandHistoryInput,
  ): Promise<Result<BrandHistoryOutput, BrandHistoryFailure>> {
    const result = await this.#read(context, input ?? { brandId: undefined });
    this.#logger.log({
      msg: 'catalog.brand-history',
      code: result.ok ? 'read' : result.error.code,
      rows: result.ok ? result.value.items.length : 0,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #read(
    context: CallContext,
    input: BrandHistoryInput,
  ): Promise<Result<BrandHistoryOutput, BrandHistoryFailure>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const id = brandIdOf(input.brandId, 'brandId');
    if (!id.ok) return err({ code: 'brand.not-found' });
    const limit = input.limit ?? BRAND_HISTORY_PAGE;
    if (
      typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_BRAND_HISTORY_PAGE
    ) {
      return invalid('limit', 'range');
    }
    let after: string | null = null;
    if (input.after !== undefined && input.after !== null) {
      const parsed = typeof input.after === 'string' ? parseId(input.after) : null;
      if (parsed === null || !parsed.ok) return invalid('after', 'format');
      after = parsed.value;
    }
    const { market } = context;

    let rows: readonly AuditTrailRow[];
    try {
      const read = await this.deps.unitOfWork.run<readonly AuditTrailRow[], BrandHistoryFailure>(
        market,
        async () => {
          const [brand] = await this.deps.brandReader.byIds(market, [id.value]);
          if (brand === undefined) return err({ code: 'brand.not-found' } as const);
          // One row more than the page tells whether another page exists.
          const history = await this.deps.auditTrail.historyOf(market, {
            actions: Object.keys(BRAND_HISTORY_ACTIONS),
            targetId: id.value,
            after,
            limit: limit + 1,
          });
          return history.ok ? history : invalid('after', 'unknown');
        },
        { readOnly: true },
      );
      if (!read.ok) return read;
      rows = read.value;
    } catch (error) {
      // A refused scope (AuditReadRefusedError) is a programming error: named in the log so it is
      // found, while the card says the history could not be loaded.
      this.#logger.error({
        msg: 'catalog.brand-history.read-failed',
        error: error instanceof Error ? error.name : 'unknown',
        reason: error instanceof AuditReadRefusedError ? error.reason : undefined,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }

    const page = rows.slice(0, limit);
    const accountIds = [
      ...new Set(
        page.flatMap((row) =>
          row.actorType === 'USER' &&
          row.actorId !== null &&
          row.action !== BrandProposedAudit.action
            ? [row.actorId]
            : [],
        ),
      ),
    ];
    const labels = new Map<
      string,
      { readonly kind: string; readonly displayName: string | null }
    >();
    try {
      for (let start = 0; start < accountIds.length; start += ACTOR_BATCH) {
        const batch = await this.deps.actors.labelsOf(
          context,
          accountIds.slice(start, start + ACTOR_BATCH),
        );
        for (const [accountId, label] of batch) labels.set(accountId, label);
      }
    } catch {
      return err({ code: 'access.unavailable' });
    }

    const items = page.flatMap((row): BrandHistoryItem[] => {
      const facts = brandHistoryFacts(row);
      if (facts === null) return [];
      return [{ id: row.id, at: row.occurredAt.toString(), by: whoOf(row, labels), ...facts }];
    });
    return ok({ items, next: rows.length > limit ? page[page.length - 1]!.id : null });
  }
}

function whoOf(
  row: AuditTrailRow,
  labels: ReadonlyMap<string, { readonly displayName: string | null }>,
): BrandHistoryActor {
  if (row.actorType !== 'USER' || row.actorId === null) {
    return { kind: 'system', displayName: null };
  }
  // A proposal is the seller's own act: an admin viewer never gets a seller account named by
  // identity, so the page names the proposing store from the brand itself.
  if (row.action === BrandProposedAudit.action) return { kind: 'seller', displayName: null };
  return { kind: 'member', displayName: labels.get(row.actorId)?.displayName ?? null };
}
