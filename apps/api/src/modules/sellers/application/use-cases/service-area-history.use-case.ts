import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  ServiceAreaChangeKind,
  ServiceAreaStore,
} from '../../../../platform/market-config/service-area-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';

/** The most rows the History answers: the newest changes; older ones stay in the store. */
export const SERVICE_AREA_HISTORY_LIMIT = 50;

const CODE = /^[a-z0-9][a-z0-9-]{0,63}$/u;

/** One change of an area as the admin History shows it. */
export interface ServiceAreaHistoryEntry {
  readonly code: string;
  readonly version: number;
  readonly change: ServiceAreaChangeKind;
  readonly before: Readonly<Record<string, unknown>> | null;
  readonly after: Readonly<Record<string, unknown>>;
  readonly changedAt: Temporal.Instant;
  /** The admin's display name; null for the platform's seed or a name identity does not give. */
  readonly changedBy: string | null;
  /** True for the platform's own seed from configuration (no admin). */
  readonly bySystem: boolean;
  readonly note: string | null;
}

export type ServiceAreaHistoryFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface ServiceAreaHistoryDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly serviceAreaStore: ServiceAreaStore;
  /** identity's names of the admins who made the changes. */
  readonly actors: ChangeActorSource;
}

/**
 * `sellers.service-area-history` (ADR-0060 decision 3, phase 2): the newest changes of the
 * Market's service areas (of one area when `area` names it), newest first, at most
 * {@link SERVICE_AREA_HISTORY_LIMIT}, with who made each. Rule `permissions
 * [sellers.seller.view]`, admin population. One read-only unit; the names come from identity
 * after it. A read error is `access.unavailable`; a name identity cannot give shows as none.
 */
export class ServiceAreaHistory extends UseCase<
  { readonly area?: unknown },
  readonly ServiceAreaHistoryEntry[],
  ServiceAreaHistoryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.service-area-history',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key] },
  };

  readonly #logger = new Logger('ServiceAreaHistory');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ServiceAreaHistoryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly area?: unknown },
  ): Promise<Result<readonly ServiceAreaHistoryEntry[], ServiceAreaHistoryFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const area = input?.area;
    if (area !== undefined && (typeof area !== 'string' || !CODE.test(area))) {
      return err({ code: 'validation.failed', fields: [{ path: 'area', code: 'value' }] });
    }
    const { unitOfWork, serviceAreaStore, actors } = this.deps;
    let rows;
    try {
      const read = await unitOfWork.run(
        market,
        async () =>
          ok(
            await serviceAreaStore.listHistory(market, {
              code: area ?? null,
              limit: SERVICE_AREA_HISTORY_LIMIT,
            }),
          ),
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'access.unavailable' });
      rows = read.value;
    } catch {
      return err({ code: 'access.unavailable' });
    }
    let names: ReadonlyMap<string, { readonly displayName: string | null }> = new Map();
    const accountIds = [
      ...new Set(rows.flatMap((row) => (row.changedBy === null ? [] : [row.changedBy]))),
    ];
    try {
      names = await actors.labelsOf(context, accountIds);
    } catch (error) {
      // The rows still show, without names.
      this.#logger.warn({
        msg: 'sellers.service-area-history names unavailable',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return ok(
      rows.map((row) => ({
        code: row.code,
        version: row.version,
        change: row.change,
        before: row.before,
        after: row.after,
        changedAt: row.changedAt,
        changedBy: row.changedBy === null ? null : (names.get(row.changedBy)?.displayName ?? null),
        bySystem: row.changedBy === null,
        note: row.note,
      })),
    );
  }
}
