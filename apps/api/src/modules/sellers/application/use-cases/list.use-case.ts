import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AuthorisationCheck,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLER_ACCESS_VIEW } from '../../../identity';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import {
  cursorText,
  isStateTab,
  listStatusOf,
  STATE_TABS,
  parseListRequest,
  SEARCH_CAP,
  type ListCursor,
  type ListFieldProblem,
  type ListKind,
  type ListRequest,
  type ListTab,
} from '../../domain/seller-list';
import { isAnswerLate } from '../../domain/review-due-time';
import { mayApplyAgainOf, type SellerStatus } from '../../domain/seller-status';
import {
  SellerAccountAccessRefused,
  type SellerAccountDirectory,
  type SellerAccountEntry,
  type SellerStateCounts,
} from '../ports/seller-account-directory';
import type {
  ListCounts,
  ListedSeller,
  ListPageQuery,
  SellerListRepository,
} from '../ports/seller-list.repository';
import type { OnboardingAreas } from '../ports/seller-market-formats';
import type { SellerHealthStore, SellerHealthSummary } from '../ports/seller-health.store';
import type { AreaNameSource, EditedNamesByArea } from '../ports/service-area-names.repository';

/** The request is the raw JSON body: the use case checks its shape itself (`parseListRequest`). */
export type SellerListInput = unknown;

/**
 * One row of the admin list (sellers design 7.8; Hassan M4): clear fields of `sellers` only, no
 * business name, phone, address or number; and, for an actor holding
 * `identity.seller-access.view`, the Seller Owner's name and sign-in address from `identity`
 * (slice 6b), which are personal data: the route answers `Cache-Control: no-store` and no log
 * line holds them.
 */
export interface SellerListRow {
  readonly sellerId: Id<'Seller'>;
  readonly storeName: string | null;
  /** The held slug, else the draft's; null before one is chosen. */
  readonly slug: string | null;
  /**
   * The status of design 3.3; null when `identity` does not know the seller; `hidden` when the
   * actor does not also hold `identity.seller-access.view` (the status reveals the access state
   * `identity` owns, so `sellers.seller.view` alone does not show it).
   */
  readonly status: SellerStatus | 'hidden' | null;
  /** Whether a rejected seller may apply again; null for any other seller, and when hidden. */
  readonly mayApplyAgain: boolean | null;
  /** The Seller Owner; null when hidden (as `status`), unknown to `identity`, or not yet one. */
  readonly owner: { readonly displayName: string | null; readonly email: string } | null;
  readonly origin: 'self' | 'invitation';
  /** The kind of the pending submission, or null when none is pending. */
  readonly kind: ListKind | null;
  /** ISO instant the pending submission was made, or null. */
  readonly submittedAt: string | null;
  /** ISO instant by which the pending submission is answered; null when none was promised. */
  readonly reviewDueAt: string | null;
  /** Whether that day is over in the seller's zone (`isAnswerLate`); false when none was promised. */
  readonly answerLate: boolean;
  readonly serviceAreaCode: string | null;
  /** The area's English display name, or null when no code or the area left the configuration. */
  readonly serviceAreaName: string | null;
  /** The main business activity (an id of catalog's activities), null when the seller has none. */
  readonly mainActivityId: string | null;
  /** How many business activities the seller carries. */
  readonly activityCount: number;
  /** IANA zone of the seller (ADR-0005), never an offset. */
  readonly timezone: string | null;
  readonly createdAt: string;
  readonly lastChangedAt: string;
  /**
   * The seller's latest stored health (seller health package 5b), or null when no night has
   * measured the seller or the health store could not answer: the list never fails for it.
   */
  readonly health: SellerListHealth | null;
}

/** The health column: the band and score only; the metrics are on the seller's own card. */
export interface SellerListHealth {
  readonly day: string;
  readonly kind: 'scored' | 'new' | 'no-data';
  readonly band: 'healthy' | 'at-risk' | 'unhealthy' | null;
  readonly score: number | null;
  /** The metric that set the score, shown next to the number; null unless `scored`. */
  readonly lowestMetric: string | null;
}

/** How many days back the health column looks for a seller's newest snapshot. */
export const SELLER_LIST_HEALTH_DAYS = 3;

/** The counts of the `identity` state tabs (R-6); null when the actor may not see states. */
export interface StateTabCounts {
  readonly notApproved: number;
  readonly approved: number;
  readonly suspended: number;
}

export interface SellerListPage {
  readonly tab: ListTab;
  readonly items: readonly SellerListRow[];
  /** The `after` of the next page, or null after the last. */
  readonly next: string | null;
  readonly counts: ListCounts;
  /** Every area of the Market, for the area filter. */
  readonly areas: readonly { readonly code: string; readonly name: string }[];
  /** With the first page of a tab; null on a later page of a file tab, and when hidden. */
  readonly stateCounts: StateTabCounts | null;
  /**
   * True when the health of this page could not be read: every row's `health` is then null
   * because of the failure, not because the seller is unmeasured.
   */
  readonly healthUnavailable: boolean;
}

export type SellerListFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly ListFieldProblem[] }
  /** An `identity` state tab for an actor without `identity.seller-access.view`. */
  | { readonly code: 'access.denied' }
  /** The search names more sellers than the list reads safely: narrow it. */
  | { readonly code: 'search.too-broad' }
  | { readonly code: 'sellers.unavailable' };

export interface SellerListDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly list: SellerListRepository;
  readonly directory: SellerAccountDirectory;
  /** Asked once per call whether the actor may see the status column (fails closed to hidden). */
  readonly authorisation: AuthorisationCheck;
  readonly onboardingAreas: OnboardingAreas;
  readonly healthStore: SellerHealthStore;
  readonly clock: Clock;
  /** Edited area names (ADR-0041); the configured name shows when none is edited. */
  readonly areaNames: AreaNameSource;
}

/**
 * The second key of the list: the per-row `status` shows `identity`'s access state, so it needs
 * `identity.seller-access.view` besides the rule of the use case (Ali, slice 6 review). Checked
 * through the same `AuthorisationCheck` as the gate; not a use case of its own.
 */
export const LIST_STATUS_ACCESS: AccessDeclaration = {
  name: 'sellers.list-status',
  rule: { kind: 'permissions', allOf: [SELLER_ACCESS_VIEW.key] },
};

/**
 * `sellers.list` (sellers design 6.2, 7.8; slice 6; SEL-14): the admin's list of sellers, three
 * tabs read from `sellers`' own rows ("Awaiting review", "Incomplete", "All"), with a store-name
 * or slug prefix search, a kind filter on the first, the outside-area filter on the second, and
 * the counts the tabs show. Rule `permissions [sellers.seller.view]` (platform scope), clear
 * fields only: nothing is decrypted and no key is used. The Market comes from the context and is
 * named in every statement, so a seller of another Market is never listed (AC 1).
 *
 * The `status` and the owner of a row, the counts of the state tabs and the state tabs themselves
 * are only for an actor that also holds `identity.seller-access.view`; otherwise the status is
 * `hidden`, the owner and the state counts null, a state tab `access.denied`, and `identity` is
 * not called at all.
 *
 * A tab of `sellers` (slice 6): one read-only unit on `sellers`' tables (ADR-0025), then outside
 * any unit one `identity` call for the state counts and, when the page has rows, **one**
 * `sellerAccountSummaries` call for the state and owner of the whole page (no N+1; spike 2). A
 * state tab (slice 6b: Changes needed, Approved, Suspended; "Not approved" joins with 7b): one
 * `identity` call for a page of ids in the state, newest first, with the counts, then the unit
 * reads those sellers' files, then one `sellerAccountSummaries` call. If `identity` cannot answer,
 * the list is `sellers.unavailable`: a row is never shown with a guessed status. A seller
 * `identity` pages but `sellers` has no file for is left out of that page.
 *
 * The log line holds the tab, counts and codes: never the search term or a store name.
 */
export class SellerList extends UseCase<SellerListInput, SellerListPage, SellerListFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.list',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key] },
  };

  readonly #logger = new Logger('SellerList');
  private readonly log = new ListLog(this.#logger, 'sellers.list');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerListDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SellerListInput,
  ): Promise<Result<SellerListPage, SellerListFailure>> {
    const result = await this.list(context, input);
    this.#logger.log({
      msg: 'sellers.list',
      outcome: result.ok ? 'listed' : result.error.code,
      ...(result.ok ? { tab: result.value.tab, rows: result.value.items.length } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private async list(
    context: CallContext,
    input: SellerListInput,
  ): Promise<Result<SellerListPage, SellerListFailure>> {
    const parsed = parseListRequest(input);
    if (!parsed.ok) return err(parsed.error);
    const request = parsed.value;
    const { directory } = this.deps;
    const showStatus = await this.mayShowStatus(context);
    const edited = await this.deps.areaNames.edited(context.market);

    if (isStateTab(request.tab)) {
      if (!showStatus) return err({ code: 'access.denied' });
      const before = request.after?.tab === request.tab ? request.after.sellerId : null;
      let idPage;
      try {
        idPage = await directory.idsByState(context, {
          state: STATE_TABS[request.tab],
          before,
          limit: request.limit,
          reapplyLimitReached: null,
        });
      } catch (error) {
        return this.identityFailed(context, error);
      }
      const read = await this.readFiles(context, request, idPage.sellerIds);
      if (!read.ok) return read;
      const page = read.value.rows ?? [];
      const decorated = await this.decorate(context, page, true, edited);
      if (!decorated.ok) return decorated;
      return ok({
        tab: request.tab,
        items: decorated.value.rows,
        healthUnavailable: decorated.value.healthUnavailable,
        next: idPage.next === null ? null : cursorText({ tab: request.tab, sellerId: idPage.next }),
        counts: read.value.counts,
        areas: await this.areasOf(context, edited),
        stateCounts: stateTabCounts(idPage),
      });
    }

    const read = await this.readFiles(context, request, null);
    if (!read.ok) return read;
    const { counts, rows } = read.value;
    if (rows === null) return err({ code: 'search.too-broad' });

    const more = rows.length > request.limit;
    const page = more ? rows.slice(0, request.limit) : rows;

    // The state counts with the first page only: a later page does not group the Market again.
    let stateCounts: StateTabCounts | null = null;
    if (showStatus && request.after === null) {
      try {
        const answer = await directory.idsByState(context, {
          state: null,
          before: null,
          limit: 0,
          reapplyLimitReached: null,
        });
        stateCounts = stateTabCounts(answer);
      } catch (error) {
        return this.identityFailed(context, error);
      }
    }
    const decorated = await this.decorate(context, page, showStatus, edited);
    if (!decorated.ok) return decorated;
    const last = page[page.length - 1];
    return ok({
      tab: request.tab,
      items: decorated.value.rows,
      healthUnavailable: decorated.value.healthUnavailable,
      next: more && last !== undefined ? cursorText(cursorOf(request, last)) : null,
      counts,
      areas: await this.areasOf(context, edited),
      stateCounts,
    });
  }

  /**
   * The one read-only unit on `sellers`' tables: the counts and either the page of a `sellers`
   * tab (`rows` null when the search is too broad) or, for a state tab, the files of `stateIds`
   * in their order (newest first, as `identity` pages them).
   */
  private async readFiles(
    context: CallContext,
    request: ListRequest,
    stateIds: readonly Id<'Seller'>[] | null,
  ): Promise<
    Result<{ counts: ListCounts; rows: readonly ListedSeller[] | null }, SellerListFailure>
  > {
    const { market } = context;
    const { unitOfWork, list, onboardingAreas } = this.deps;
    const openAreaCodes = await onboardingAreas.openCodes(market);
    const query = (onlyIds: readonly Id<'Seller'>[] | null, take: number): ListPageQuery => ({
      kind: request.kind,
      outsideArea: request.outsideArea,
      openAreaCodes,
      areaCode: request.areaCode,
      onlyIds,
      after: stateIds === null ? request.after : null,
      take,
    });
    try {
      const read = await unitOfWork.run<
        { counts: ListCounts; rows: readonly ListedSeller[] | null },
        never
      >(
        market,
        async () => {
          const counts = await list.counts(market);
          if (stateIds !== null) {
            const files =
              stateIds.length === 0 ? [] : await list.all(market, query(stateIds, stateIds.length));
            // In `identity`'s order, whatever the order of the read.
            const byId = new Map(files.map((file) => [file.sellerId, file]));
            const rows = stateIds.flatMap((sellerId) => byId.get(sellerId) ?? []);
            return ok({ counts, rows });
          }
          let onlyIds: readonly Id<'Seller'>[] | null = null;
          if (request.search !== null) {
            const found = await list.searchCandidates(market, request.search, SEARCH_CAP);
            if (found.overflow) return ok({ counts, rows: null });
            if (found.ids.length === 0) return ok({ counts, rows: [] as readonly ListedSeller[] });
            onlyIds = found.ids;
          }
          const pageQuery = query(onlyIds, request.limit + 1);
          const rows =
            request.tab === 'awaiting-review'
              ? await list.awaitingReview(market, pageQuery)
              : request.tab === 'changes-needed'
                ? await list.changesNeeded(market, pageQuery)
                : request.tab === 'incomplete'
                  ? await list.incomplete(market, pageQuery)
                  : await list.all(market, pageQuery);
          return ok({ counts, rows });
        },
        { readOnly: true },
      );
      if (!read.ok) throw new Error('the read unit failed');
      return read;
    } catch (error) {
      this.fail(context, 'read-failed', error);
      return err({ code: 'sellers.unavailable' });
    }
  }

  private decorate(
    context: CallContext,
    page: readonly ListedSeller[],
    showStatus: boolean,
    edited: EditedNamesByArea,
  ) {
    return decorateListRows(this.deps, this.log, context, page, showStatus, edited);
  }

  private areasOf(context: CallContext, edited: EditedNamesByArea) {
    return listAreasOf(this.deps, context, edited);
  }

  private async mayShowStatus(context: CallContext): Promise<boolean> {
    try {
      return (await this.deps.authorisation.check(context, LIST_STATUS_ACCESS)).allowed;
    } catch (error) {
      this.fail(context, 'status-check-failed', error);
      return false;
    }
  }

  private identityFailed(context: CallContext, error: unknown): Result<never, SellerListFailure> {
    return listIdentityFailed(this.log, context, error);
  }

  private fail(context: CallContext, reason: string, error: unknown): void {
    this.log.fail(context, reason, error);
  }
}

/**
 * Where a list's reads report a failure: `<prefix>.<reason>` with the error's name, the Market and
 * the correlation id only (never a term, a name or an address).
 */
export class ListLog {
  constructor(
    private readonly logger: Logger,
    private readonly prefix: string,
  ) {}

  fail(context: CallContext, reason: string, error: unknown): void {
    this.logger.error({
      msg: `${this.prefix}.${reason}`,
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }

  refused(context: CallContext): void {
    this.logger.warn({
      msg: `${this.prefix}.access-refused`,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}

/** What the rows of a page read besides `sellers`' own list (the older list and list 15 alike). */
export type ListRowDependencies = Pick<
  SellerListDependencies,
  'unitOfWork' | 'directory' | 'onboardingAreas' | 'healthStore' | 'clock'
>;

/**
 * The rows of a page, with state and owner from one `identity` call when the actor may see them
 * (at most 100 sellers, the contract's batch), and the health of the page in one read.
 */
export async function decorateListRows(
  deps: ListRowDependencies,
  log: ListLog,
  context: CallContext,
  page: readonly ListedSeller[],
  showStatus: boolean,
  edited: EditedNamesByArea,
): Promise<
  Result<
    { readonly rows: readonly SellerListRow[]; readonly healthUnavailable: boolean },
    { readonly code: 'access.denied' } | { readonly code: 'sellers.unavailable' }
  >
> {
  let accounts: ReadonlyMap<Id<'Seller'>, SellerAccountEntry> = new Map();
  if (showStatus && page.length > 0) {
    try {
      accounts = await deps.directory.accountsOf(
        context,
        page.map((row) => row.sellerId),
      );
    } catch (error) {
      return listIdentityFailed(log, context, error);
    }
  }
  const now = deps.clock.now();
  const openCodes = new Set(await deps.onboardingAreas.openCodes(context.market));
  const areaNames = await deps.onboardingAreas.namesOf(context.market);
  const health = await listHealthOf(
    deps,
    log,
    context,
    page.map((row) => row.sellerId),
  );
  return ok({
    healthUnavailable: health.unavailable,
    rows: page.map((row) =>
      rowOf(
        row,
        showStatus ? (accounts.get(row.sellerId) ?? null) : 'hidden',
        openCodes,
        row.serviceAreaCode === null
          ? null
          : (edited.get(row.serviceAreaCode)?.['en'] ?? areaNames.get(row.serviceAreaCode) ?? null),
        health.byId.get(row.sellerId) ?? null,
        now,
      ),
    ),
  });
}

/**
 * The health of a page in one read-only unit and one query. A failure is logged and answers an
 * empty map with `unavailable`: the column shows nothing and the page says why, the list still
 * answers (the column is not a gate).
 */
async function listHealthOf(
  deps: ListRowDependencies,
  log: ListLog,
  context: CallContext,
  ids: readonly Id<'Seller'>[],
): Promise<{
  readonly byId: ReadonlyMap<Id<'Seller'>, SellerHealthSummary>;
  readonly unavailable: boolean;
}> {
  if (ids.length === 0) return { byId: new Map(), unavailable: false };
  const { market } = context;
  const today = deps.clock.now().toZonedDateTimeISO('UTC').toPlainDate();
  // The newest local date on Earth is at most one day ahead of UTC.
  const last = today.add({ days: 1 });
  const first = today.subtract({ days: SELLER_LIST_HEALTH_DAYS - 1 });
  try {
    const read = await deps.unitOfWork.run<ReadonlyMap<Id<'Seller'>, SellerHealthSummary>, never>(
      market,
      async () => ok(await deps.healthStore.latest(market, ids, first, last)),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('the health read unit failed');
    return { byId: read.value, unavailable: false };
  } catch (error) {
    log.fail(context, 'health-failed', error);
    return { byId: new Map(), unavailable: true };
  }
}

/** Every area of the Market for the filter, with the edited English name when there is one. */
export async function listAreasOf(
  deps: Pick<SellerListDependencies, 'onboardingAreas'>,
  context: CallContext,
  edited: EditedNamesByArea,
): Promise<readonly { readonly code: string; readonly name: string }[]> {
  // The area filter's choices only: unreadable areas offer none.
  const areas = await deps.onboardingAreas.all(context.market).catch(() => []);
  return areas.map((area) => ({
    code: area.code,
    name: edited.get(area.code)?.['en'] ?? area.name,
  }));
}

/** `identity` refused the actor (403, a warning), or could not answer (503, an error). */
export function listIdentityFailed(
  log: ListLog,
  context: CallContext,
  error: unknown,
): Result<never, { readonly code: 'access.denied' } | { readonly code: 'sellers.unavailable' }> {
  if (error instanceof SellerAccountAccessRefused) {
    log.refused(context);
    return err({ code: 'access.denied' });
  }
  log.fail(context, 'access-failed', error);
  return err({ code: 'sellers.unavailable' });
}

export const stateTabCounts = ({
  counts,
}: {
  readonly counts: SellerStateCounts;
}): StateTabCounts => ({
  notApproved: counts[STATE_TABS['not-approved']],
  approved: counts[STATE_TABS.approved],
  suspended: counts[STATE_TABS.suspended],
});

export function rowOf(
  row: ListedSeller,
  account: SellerAccountEntry | null | 'hidden',
  openCodes: ReadonlySet<string>,
  areaName: string | null,
  health: SellerHealthSummary | null,
  now: Temporal.Instant,
): SellerListRow {
  const dueAt = row.pending?.reviewDueAt ?? null;
  const outside = row.hasAddress
    ? !(row.serviceAreaCode !== null && openCodes.has(row.serviceAreaCode))
    : null;
  return {
    sellerId: row.sellerId,
    storeName: row.storeName,
    slug: row.heldSlug ?? row.draftSlug,
    status:
      account === 'hidden'
        ? 'hidden'
        : listStatusOf({
            access: account?.state ?? null,
            reapplyLimitReached: account?.reapplyLimitReached ?? null,
            hasApprovedRevision: row.hasApprovedRevision,
            changesRequested: row.changesRequested,
            pendingKind: row.pending?.kind ?? null,
            draftComplete: row.draftComplete,
            outsideServiceArea: outside,
          }),
    mayApplyAgain:
      account === 'hidden' || account === null
        ? null
        : mayApplyAgainOf({
            access: account.state,
            reapplyLimitReached: account.reapplyLimitReached,
          }),
    owner: account === 'hidden' || account === null ? null : account.owner,
    origin: row.origin,
    kind: row.pending?.kind ?? null,
    submittedAt: row.pending?.submittedAt.toString() ?? null,
    reviewDueAt: dueAt?.toString() ?? null,
    answerLate: dueAt !== null && isAnswerLate(dueAt, row.operatingTimezone ?? 'UTC', now),
    serviceAreaCode: row.serviceAreaCode,
    serviceAreaName: areaName,
    mainActivityId: row.mainActivityId ?? null,
    activityCount: row.activityCount ?? 0,
    timezone: row.operatingTimezone,
    createdAt: row.createdAt.toString(),
    lastChangedAt: row.lastChangedAt.toString(),
    health:
      health === null
        ? null
        : {
            day: health.day.toString(),
            kind: health.kind,
            band: health.band,
            score: health.score,
            lowestMetric: health.lowestMetric,
          },
  };
}

/** Where the next page starts: after the last row kept, in the order of its tab. */
function cursorOf(request: ListRequest, last: ListedSeller): ListCursor {
  switch (request.tab) {
    case 'all':
    case 'changes-needed':
    case 'not-approved':
    case 'approved':
    case 'suspended':
      return { tab: request.tab, sellerId: last.sellerId };
    case 'incomplete':
      return { tab: 'incomplete', changedAt: last.lastChangedAt, sellerId: last.sellerId };
    case 'awaiting-review':
      // An awaiting-review row always has its pending submission.
      return {
        tab: 'awaiting-review',
        createdAt: last.pending!.submittedAt,
        revisionId: last.pending!.revisionId,
      };
  }
}
