import type { CallContext } from '@mondapac/shared-kernel';
import type { ChangeSetTarget, ChangeSource } from '../domain/change-set';

export type { ChangeSetTarget, ChangeSource } from '../domain/change-set';

/**
 * Where a value a seller saved came from (seller assistant design section 10, build phase 1): the
 * module that saved it (pricing, inventory, catalog) passes the `X-Change-Set-Id` tag of the
 * request, the value's target and the saved value, AFTER its own unit committed (never inside a
 * unit). `assistant` when the user's own open change set suggested exactly that value,
 * `assistant-edited` when the seller changed it first, `manual` otherwise or on any failure. The
 * suggestion's row is used once: a second save of the same row is `manual`.
 */
export interface SellerChangeSetSourcesFacade {
  sourceOf(
    context: CallContext,
    input: {
      readonly changeSetId: unknown;
      readonly target: ChangeSetTarget;
      readonly saved: bigint;
    },
  ): Promise<ChangeSource>;
}

export const SELLER_CHANGE_SET_SOURCES_FACADE = Symbol('SELLER_CHANGE_SET_SOURCES_FACADE');
