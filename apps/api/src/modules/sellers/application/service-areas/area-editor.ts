import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result, Temporal } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { StepUpProofConsumer, StepUpRefusal } from '../../../../platform/authz';
import type {
  AreaBoundary,
  BoundarySource,
} from '../../../../platform/market-config/service-area-boundaries';
import { MAX_OUTLINE_POINTS } from '../../../../platform/market-config/service-area-outline';
import type {
  ServiceAreaOutlineWrite,
  ServiceAreaStore,
  StoredServiceArea,
} from '../../../../platform/market-config/service-area-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_SERVICE_AREA_SAVE_STEP_UP } from '../../contracts/step-up';
import { ServiceAreaSellerMoved } from '../../domain/audit';
import type { AreaSellerCounts } from '../ports/area-seller-counts';
import type { SellerAreaStamps } from '../ports/seller-area-stamps';
import type { ServiceAreaSetLock } from '../ports/service-area-set-lock';
import type { ServiceAreaOutlineBuilder, ServiceAreaRuleSource } from '../ports/service-area-rules';
import {
  checkAreaDraft,
  holdsAll,
  type AreaEntryProblem,
  type AreaFormInput,
  type FieldProblem,
} from './area-draft';
import {
  planSellerMoves,
  summaryOf,
  type SellerMovePlan,
  type SellerMoveSummary,
} from './seller-moves';

/** The route's area code and the body as it came. */
export interface ServiceAreaEditInput {
  readonly code?: unknown;
  readonly body?: unknown;
}

/** An outline built for the form's preview (never stored by the check). */
export interface ServiceAreaOutlinePreview {
  readonly boundary: AreaBoundary;
  readonly source: BoundarySource;
  /** How many postal areas of the bundled file the entries cover. */
  readonly postalAreas: number;
  readonly points: number;
  /** Over the map's cap of 20 000 points: the area cannot be saved with these postcodes. */
  readonly tooLarge: boolean;
}

/** What the Check button answers: nothing is written. */
export interface ServiceAreaCheckResult {
  /** The valid entries as they will be stored (overlaps in the list merged). */
  readonly entries: readonly string[];
  readonly postcodeCount: number;
  readonly problems: readonly AreaEntryProblem[];
  /** For an edit: sellers whose stored area is this area. Zero for a new area. */
  readonly sellerCount: number;
  /** For an edit: the new list drops at least one postcode the area holds now. */
  readonly shrinks: boolean;
  /**
   * The save moves sellers in or out of the area (ADR-0060 decision 7): their stored area code
   * follows their postcode, and the save asks for a reason (`note`).
   */
  readonly movesSellers: boolean;
  /** The sellers the save moves, and those of the area whose postcode is not known yet. */
  readonly sellers: SellerMoveSummary;
  /** Null when the Market has no postal-area file or no valid entry has a postal area. */
  readonly outline: ServiceAreaOutlinePreview | null;
}

export interface ServiceAreaSaved {
  readonly code: string;
  /** The area's version after the save (the one to send next time). */
  readonly version: number;
  /** False when nothing differed: nothing written, no audit row, no code spent. */
  readonly changed: boolean;
}

export type ServiceAreaEditFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'service-area.not-found' }
  | { readonly code: 'service-area.code-taken' }
  | { readonly code: 'conflict.stale' }
  | {
      readonly code: 'service-area.postcodes-refused';
      readonly problems: readonly AreaEntryProblem[];
    }
  /** The save moves sellers and the body has no reason (`note`) for it. */
  | { readonly code: 'service-area.reason-required'; readonly moveCount: number }
  | {
      readonly code: 'service-area.outline-too-large';
      readonly points: number;
      readonly postalAreas: number;
    }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] };

export interface ServiceAreaEditorDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly serviceAreaStore: ServiceAreaStore;
  readonly serviceAreaLock: ServiceAreaSetLock;
  readonly sellerCounts: AreaSellerCounts;
  readonly areaStamps: SellerAreaStamps;
  readonly serviceAreaRules: ServiceAreaRuleSource;
  readonly serviceAreaOutlines: ServiceAreaOutlineBuilder;
  readonly audit: AuditWriter;
  readonly stepUp: StepUpProofConsumer;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export type ServiceAreaCheckDependencies = Pick<
  ServiceAreaEditorDependencies,
  | 'unitOfWork'
  | 'serviceAreaStore'
  | 'sellerCounts'
  | 'areaStamps'
  | 'serviceAreaRules'
  | 'serviceAreaOutlines'
>;

/** The check as a save uses it: the answer, and the writes the move of sellers makes. */
export type CheckedInUnit = Omit<ServiceAreaCheckResult, 'outline'> & {
  readonly plan: SellerMovePlan;
};

/** True for an acting-as (Login as Seller) session: the reserved marker (identity design 3.4). */
export function isActingAs(actor: CallContext['actor']): boolean {
  if (!Object.hasOwn(actor, 'actingAs')) return false;
  const marker = (actor as { readonly actingAs?: unknown }).actingAs;
  return marker !== null && marker !== undefined;
}

export function adminOnly(context: CallContext): string | null {
  const { actor } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin' || isActingAs(actor)) {
    return null;
  }
  return actor.accountId;
}

export function stepUpFailure(refusal: StepUpRefusal): ServiceAreaEditFailure {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey };
  }
  return { code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied' };
}

/** The outline of the valid entries, built outside the unit (it reads a large file). */
const outlineLogger = new Logger('ServiceAreaOutline');

export function previewOf(
  deps: Pick<ServiceAreaEditorDependencies, 'serviceAreaOutlines'>,
  context: CallContext,
  entries: readonly string[],
): ServiceAreaOutlinePreview | null {
  if (entries.length === 0) return null;
  let built: ReturnType<ServiceAreaOutlineBuilder['build']>;
  try {
    built = deps.serviceAreaOutlines.build(context.market.marketId, entries);
  } catch (error) {
    // The postal-area file is missing, unreadable or malformed: the caller answers
    // `access.unavailable`; the log names the error kind only, never the file's content.
    outlineLogger.error({
      msg: 'sellers.service-area-outline-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
      error: error instanceof Error ? error.name : typeof error,
    });
    throw error;
  }
  if (built === null || built.postalAreas === 0) return null;
  return { ...built, tooLarge: built.points > MAX_OUTLINE_POINTS };
}

export const outlineWrite = (
  preview: ServiceAreaOutlinePreview | null,
  entries: readonly string[],
): ServiceAreaOutlineWrite | null =>
  preview === null
    ? null
    : { boundary: preview.boundary, source: preview.source, postcodes: entries };

export const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((entry, index) => entry === b[index]);

/**
 * The form against the store in the caller's unit: the check every route shares. `code` is the
 * area's code (the edited one, or the one a new area takes; `NEW_AREA` while it is not known).
 * The sellers it moves are planned from every file's clear postcode against the areas as they
 * will stand (ADR-0060 decision 7); nothing is planned while an entry is refused.
 */
export async function checkInUnit(
  deps: ServiceAreaCheckDependencies,
  context: CallContext,
  form: AreaFormInput,
  editing: StoredServiceArea | null,
  code: string,
): Promise<CheckedInUnit> {
  const { market } = context;
  const areas = await deps.serviceAreaStore.listAreas(market);
  const others = areas.filter((area) => area.code !== editing?.code);
  const check = checkAreaDraft(
    form.postcodes,
    form.region,
    deps.serviceAreaRules.rulesOf(market),
    others,
  );
  const sellerCount =
    editing === null ? 0 : ((await deps.sellerCounts.countsOf(market)).get(editing.code) ?? 0);
  const shrinks = editing !== null && !holdsAll(editing.postcodes, check.entries);
  const plan =
    check.problems.length > 0
      ? { moves: [], unplaced: [], changes: [] }
      : planSellerMoves(
          await deps.areaStamps.stampsOf(market),
          [
            ...others
              .filter((area) => !area.archived)
              .map((area) => ({ code: area.code, postcodes: area.postcodes })),
            { code, postcodes: check.entries },
          ],
          { code, dropsPostcodes: shrinks },
        );
  return {
    ...check,
    sellerCount,
    shrinks,
    movesSellers: plan.moves.length > 0,
    sellers: summaryOf(plan),
    plan,
  };
}

/**
 * The sellers archiving `code` moves (ADR-0060 decision 7): the area leaves the set, so each of its
 * sellers with a clear postcode goes to no area (no other area holds its postcode), and those
 * without one are unplaced. Read in the caller's unit.
 */
export async function archivePlanInUnit(
  deps: Pick<ServiceAreaEditorDependencies, 'serviceAreaStore' | 'areaStamps'>,
  context: CallContext,
  code: string,
): Promise<SellerMovePlan> {
  const { market } = context;
  const areas = await deps.serviceAreaStore.listAreas(market);
  return planSellerMoves(
    await deps.areaStamps.stampsOf(market),
    areas
      .filter((area) => !area.archived && area.code !== code)
      .map((area) => ({ code: area.code, postcodes: area.postcodes })),
    { code, dropsPostcodes: true },
  );
}

/**
 * Whether a save that moves sellers has its reason: the admin's `note` (ADR-0060 decision 7: a
 * change that moves sellers asks for a reason).
 */
export function reasonMissing(
  plan: SellerMovePlan,
  note: string | null,
): ServiceAreaEditFailure | null {
  if (plan.moves.length === 0 || (note !== null && note.trim().length > 0)) return null;
  return { code: 'service-area.reason-required', moveCount: plan.moves.length };
}

/**
 * Moves the sellers a save planned (ADR-0060 decision 7), in the save's unit after the area is
 * written: each stored code is replaced in seller id order, and each moved seller gets one audit
 * row. Answers how many moved. The caller holds the exclusive area-set lock.
 */
export async function moveSellers(
  deps: Pick<ServiceAreaEditorDependencies, 'areaStamps' | 'audit'>,
  context: CallContext,
  plan: SellerMovePlan,
  areaVersion: number,
): Promise<number> {
  if (plan.changes.length === 0) return 0;
  const moved = await deps.areaStamps.restamp(context.market, plan.changes);
  for (const move of plan.moves) {
    await deps.audit.record(
      context,
      ServiceAreaSellerMoved.entry(move.sellerId, {
        after: { direction: move.direction, areaVersion },
      }),
    );
  }
  return moved;
}

/**
 * The steps every save shares (log line, admin check, outline, two-step code), held by each save
 * use case: a use case extends `UseCase` directly, never another one.
 */
export class AreaSaveSteps {
  readonly #logger: Logger;

  constructor(
    private readonly deps: ServiceAreaEditorDependencies,
    private readonly name: string,
  ) {
    this.#logger = new Logger(name);
  }

  async run(
    context: CallContext,
    save: (by: string) => Promise<Result<ServiceAreaSaved, ServiceAreaEditFailure>>,
  ): Promise<Result<ServiceAreaSaved, ServiceAreaEditFailure>> {
    const by = adminOnly(context);
    const result =
      by === null ? err<ServiceAreaEditFailure>({ code: 'access.denied' }) : await save(by);
    this.#logger.log({
      msg: this.name,
      code: result.ok ? (result.value.changed ? 'changed' : 'unchanged') : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  /**
   * The outline of the entries that pass the Market's rules, built before the unit so the lock is
   * not held while the file is read. Its entries equal the stored ones whenever the save goes on
   * (a refused entry refuses the save).
   */
  outlineFor(
    context: CallContext,
    form: AreaFormInput,
  ): Result<
    { readonly preview: ServiceAreaOutlinePreview | null; readonly entries: readonly string[] },
    ServiceAreaEditFailure
  > {
    const rules = this.deps.serviceAreaRules.rulesOf(context.market);
    const alone = checkAreaDraft(form.postcodes, form.region, rules, []);
    if (alone.problems.length > 0) {
      return err({ code: 'service-area.postcodes-refused', problems: alone.problems });
    }
    let preview: ServiceAreaOutlinePreview | null;
    try {
      preview = previewOf(this.deps, context, alone.entries);
    } catch {
      return err({ code: 'access.unavailable' });
    }
    if (preview?.tooLarge === true) {
      return err({
        code: 'service-area.outline-too-large',
        points: preview.points,
        postalAreas: preview.postalAreas,
      });
    }
    return ok({ preview, entries: alone.entries });
  }

  /**
   * A read-only look before the save (ADR-0025: no transaction), so a refused or empty save never
   * reads the postal-area file; the write unit checks everything again under the lock.
   */
  async preflight<T>(
    context: CallContext,
    work: () => Promise<Result<T, ServiceAreaEditFailure>>,
  ): Promise<Result<T, ServiceAreaEditFailure>> {
    try {
      return await this.deps.unitOfWork.run<T, ServiceAreaEditFailure>(context.market, work, {
        readOnly: true,
      });
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }

  /** Spends the admin's fresh two-step proof (a refusal commits nothing). */
  async spend(
    context: CallContext,
  ): Promise<Result<{ readonly verifiedAt: Temporal.Instant }, ServiceAreaEditFailure>> {
    const spent = await this.deps.stepUp.consume(context, SELLERS_SERVICE_AREA_SAVE_STEP_UP);
    if (!spent.ok) return err(stepUpFailure(spent.error));
    return ok({ verifiedAt: spent.value.verifiedAt });
  }
}
