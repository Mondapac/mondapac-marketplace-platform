import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_BUSINESS_ACTIVITY_MANAGE } from '../../contracts/permissions';
import { BusinessActivitiesChanged } from '../../domain/audit';
import {
  ACTIVITY_CHANGE_REASON_MAX,
  type StoredActivityAssignment,
} from '../../domain/seller-business-activities';
import type { BusinessActivityDirectory } from '../ports/business-activity-directory';
import type { SellerBusinessActivityRepository } from '../ports/seller-business-activity.repository';

/** The sellers moved in one unit; the use case repeats units until none is left. */
export const ACTIVITY_MOVE_BATCH = 200;
/** A safety stop: at most this many units in one call. */
const MAX_UNITS = 50;

export interface SellerActivityMoveInput {
  readonly fromActivityId?: unknown;
  /** Where a seller's MAIN activity goes; required when any seller has `from` as its main one. */
  readonly replacementActivityId?: unknown;
  readonly reason?: unknown;
}

export interface SellerActivityMoveResult {
  /** Sellers that no longer carry the activity. */
  readonly moved: number;
  /** Of those, sellers whose main activity became the replacement. */
  readonly mainMoved: number;
}

export type SellerActivityMoveFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'sellers.unavailable' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface SellerActivityMoveDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly businessActivities: SellerBusinessActivityRepository;
  readonly activityDirectory: BusinessActivityDirectory;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/**
 * `sellers.seller-activity-move` (business activities v2, phase 1): takes every seller off an
 * activity that an admin is retiring (made inactive). A seller that has it as an extra loses it; a
 * seller that has it as its MAIN one gets `replacementActivityId` as main (dropped from its extras
 * if it was one there). Each seller gets a row in its change log with the admin's reason and an
 * audit row, exactly as a direct admin change. Rule `permissions [sellers.business-activity.manage]`,
 * admin population only; the step-up code is checked on the catalog route that calls this. The
 * replacement must be ACTIVE (asked through catalog before any write) and is required when any
 * seller has the activity as main. Runs in units of 200 sellers, each seller row locked, so it
 * serialises with every other write of a seller's activities; a repeat finds nothing left.
 */
export class SellerActivityMove extends UseCase<
  SellerActivityMoveInput,
  SellerActivityMoveResult,
  SellerActivityMoveFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.seller-activity-move',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_ACTIVITY_MANAGE.key] },
  };

  readonly #logger = new Logger('SellerActivityMove');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerActivityMoveDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SellerActivityMoveInput,
  ): Promise<Result<SellerActivityMoveResult, SellerActivityMoveFailure>> {
    const result = await this.#move(context, input ?? {});
    this.#logger.log({
      msg: 'sellers.seller-activity-move',
      code: result.ok ? 'moved' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #move(
    context: CallContext,
    input: SellerActivityMoveInput,
  ): Promise<Result<SellerActivityMoveResult, SellerActivityMoveFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const fields: { path: string; code: string }[] = [];
    const from =
      typeof input.fromActivityId === 'string'
        ? parseId<'BusinessActivity'>(input.fromActivityId)
        : null;
    if (from === null || !from.ok) fields.push({ path: 'fromActivityId', code: 'format' });
    let replacement: Id<'BusinessActivity'> | null = null;
    if (input.replacementActivityId !== undefined && input.replacementActivityId !== null) {
      const parsed =
        typeof input.replacementActivityId === 'string'
          ? parseId<'BusinessActivity'>(input.replacementActivityId)
          : null;
      if (parsed === null || !parsed.ok)
        fields.push({ path: 'replacementActivityId', code: 'format' });
      else replacement = parsed.value;
    }
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (reason === '') fields.push({ path: 'reason', code: 'required' });
    else if ([...reason].length > ACTIVITY_CHANGE_REASON_MAX) {
      fields.push({ path: 'reason', code: 'length' });
    }
    if (fields.length > 0 || from === null || !from.ok) {
      return err({ code: 'validation.failed', fields });
    }
    const fromId = from.value;
    if (replacement === fromId) {
      return err({
        code: 'validation.failed',
        fields: [{ path: 'replacementActivityId', code: 'same-activity' }],
      });
    }
    if (replacement !== null) {
      // Catalog opens a read-only unit of its own, so no unit is open while asking.
      const active = await this.deps.activityDirectory.activeIds(context, [replacement]);
      if (!active.ok) return err({ code: 'sellers.unavailable' });
      if (!active.value.has(replacement)) {
        return err({
          code: 'validation.failed',
          fields: [{ path: 'replacementActivityId', code: 'not-active' }],
        });
      }
    }

    let moved = 0;
    let mainMoved = 0;
    let finished = false;
    for (let round = 0; round < MAX_UNITS; round += 1) {
      const unit = await this.deps.unitOfWork.run<
        { readonly count: number; readonly main: number },
        SellerActivityMoveFailure
      >(market, async () => {
        const { businessActivities, audit, ids, clock } = this.deps;
        const carriers = await businessActivities.carriers(market, fromId, ACTIVITY_MOVE_BATCH);
        let count = 0;
        let main = 0;
        for (const sellerId of carriers) {
          if (!(await businessActivities.lock(market, sellerId))) continue;
          const before: StoredActivityAssignment = (
            await businessActivities.find(market, [sellerId])
          ).get(sellerId) ?? { mainActivityId: null, extraActivityIds: [] };
          // Locked: a seller that no longer carries it was moved by someone else meanwhile.
          const isMain = before.mainActivityId === fromId;
          if (!isMain && !before.extraActivityIds.includes(fromId)) continue;
          let mainActivityId: Id<'BusinessActivity'>;
          if (isMain) {
            if (replacement === null) {
              return err({
                code: 'validation.failed' as const,
                fields: [{ path: 'replacementActivityId', code: 'required' }],
              });
            }
            mainActivityId = replacement;
          } else {
            mainActivityId = before.mainActivityId!;
          }
          const extraActivityIds = before.extraActivityIds
            .filter((id) => id !== fromId && id !== mainActivityId)
            .sort();
          const after = { mainActivityId, extraActivityIds };
          const at = clock.now();
          await businessActivities.replace(market, sellerId, { ...after, by: actor.accountId, at });
          await businessActivities.appendChange(market, {
            id: ids.next<'SellerActivityChange'>(),
            sellerId,
            by: actor.accountId,
            at,
            reason,
            before,
            after,
          });
          await audit.record(
            context,
            BusinessActivitiesChanged.entry(sellerId, {
              before: {
                mainActivityId: before.mainActivityId,
                extraActivityIds: before.extraActivityIds,
              },
              after,
            }),
          );
          count += 1;
          if (isMain) main += 1;
        }
        return ok({ count, main });
      });
      if (!unit.ok) return unit;
      moved += unit.value.count;
      mainMoved += unit.value.main;
      if (unit.value.count < ACTIVITY_MOVE_BATCH) {
        finished = true;
        break;
      }
    }
    // Stopped by the safety limit with sellers left: never report it as done. What moved stays
    // moved, and the caller may run it again.
    if (!finished) return err({ code: 'sellers.unavailable' });
    return ok({ moved, mainMoved });
  }
}
