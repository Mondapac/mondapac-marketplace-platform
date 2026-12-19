import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_BUSINESS_ACTIVITY_EDIT } from '../../contracts/permissions';
import {
  adminAccountOf,
  closedInput,
  invalid,
  type ValidationFailure,
} from '../business-activities/business-activity-views';
import { BusinessActivityActivate } from './business-activity-activate.use-case';
import { BusinessActivityDeactivate } from './business-activity-deactivate.use-case';
import { BusinessActivityDelete } from './business-activity-delete.use-case';
import type { LifecycleDependencies } from '../business-activities/lifecycle-support';

/** The most activities one bulk call takes. */
export const BULK_ACTIVITY_MAX = 50;

export type BulkAction = 'activate' | 'deactivate' | 'delete';
const ACTIONS: readonly BulkAction[] = ['activate', 'deactivate', 'delete'];

export interface BulkInput {
  readonly action?: unknown;
  readonly ids?: unknown;
  readonly replacementActivityId?: unknown;
  readonly reason?: unknown;
}

export interface BulkItemResult {
  readonly id: string;
  readonly ok: boolean;
  /** The refusal code when the item failed; `validation.failed` also names `fields`. */
  readonly code?: string;
  readonly fields?: readonly { readonly path: string; readonly code: string }[];
}

export interface BulkOutput {
  readonly action: BulkAction;
  readonly results: readonly BulkItemResult[];
}

export type BulkFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' } | ValidationFailure;

/**
 * `business-activity.bulk` (business activities v2, phase 1): Activate, Deactivate or Delete up to
 * 50 activities. Each activity is checked and changed on its own, with the version read just now
 * (so a stale list never decides) and through the same single-activity use case as the row menu;
 * one failure never stops the others, and the answer names each activity's result. A deactivation
 * with sellers on it needs `replacementActivityId` (the same one for all) and `reason`. Rule
 * `catalog.business-activity.edit`; the routes of deactivate and delete ask for a fresh code.
 */
export class BusinessActivityBulk extends UseCase<BulkInput, BulkOutput, BulkFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.business-activity-bulk',
    rule: { kind: 'permissions', allOf: [CATALOG_BUSINESS_ACTIVITY_EDIT.key] },
  };

  readonly #deactivate: BusinessActivityDeactivate;
  readonly #activate: BusinessActivityActivate;
  readonly #delete: BusinessActivityDelete;

  constructor(
    gate: UseCaseGate,
    private readonly deps: LifecycleDependencies,
  ) {
    super(gate);
    this.#deactivate = new BusinessActivityDeactivate(gate, deps);
    this.#activate = new BusinessActivityActivate(gate, deps);
    this.#delete = new BusinessActivityDelete(gate, deps);
  }

  protected async handle(
    context: CallContext,
    input: BulkInput,
  ): Promise<Result<BulkOutput, BulkFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['action', 'ids', 'replacementActivityId', 'reason']);
    if (!body.ok) return body;
    const action = ACTIONS.find((a) => a === body.value['action']);
    if (action === undefined) return invalid('action', 'invalid');
    const raw = body.value['ids'];
    if (!Array.isArray(raw) || raw.length === 0) return invalid('ids', 'required');
    if (raw.length > BULK_ACTIVITY_MAX) return invalid('ids', 'too-many');
    const ids: Id<'BusinessActivity'>[] = [];
    for (const value of raw) {
      const parsed = typeof value === 'string' ? parseId<'BusinessActivity'>(value) : null;
      if (parsed === null || !parsed.ok) return invalid('ids', 'format');
      if (!ids.includes(parsed.value)) ids.push(parsed.value);
    }
    const { market } = context;
    const versions = await this.deps.unitOfWork.run<ReadonlyMap<string, number>, never>(
      market,
      async () => {
        const found = new Map<string, number>();
        for (const id of ids) {
          const row = await this.deps.activities.findById(market, id);
          if (row !== null) found.set(id, row.version);
        }
        return ok(found as ReadonlyMap<string, number>);
      },
      { readOnly: true },
    );
    if (!versions.ok) return err({ code: 'access.unavailable' });

    const results: BulkItemResult[] = [];
    for (const id of ids) {
      const version = versions.value.get(id);
      if (version === undefined) {
        results.push({ id, ok: false, code: 'business-activity.not-found' });
        continue;
      }
      let outcome: Result<
        unknown,
        { readonly code: string; readonly fields?: BulkItemResult['fields'] }
      >;
      if (action === 'deactivate') {
        outcome = await this.#deactivate.execute(context, {
          activityId: id,
          version,
          replacementActivityId: body.value['replacementActivityId'],
          reason: body.value['reason'],
        });
      } else if (action === 'activate') {
        outcome = await this.#activate.execute(context, { activityId: id, version });
      } else {
        outcome = await this.#delete.execute(context, { activityId: id });
      }
      if (outcome.ok) results.push({ id, ok: true });
      else if (
        outcome.error.code.startsWith('access.') &&
        outcome.error.code !== 'access.unavailable'
      ) {
        return err({ code: 'access.denied' });
      } else {
        const failure = outcome.error;
        results.push({
          id,
          ok: false,
          code: failure.code,
          ...('fields' in failure ? { fields: failure.fields } : {}),
        });
      }
    }
    return ok({ action, results });
  }
}
