import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { PageProgram, PlanProgramChoice } from '../../domain/plan-modules';

/**
 * The programs of the plan builder, for the pages that show them (memberships' facade). Asked
 * outside any unit. A fault reads as "no such program" (or null for the choices): a page never
 * fails because of its plans.
 */
export interface PlanPrograms {
  /** What an admin may put on a page; null: not an admin, or memberships cannot answer. */
  choices(context: CallContext): Promise<readonly PlanProgramChoice[] | null>;
  /**
   * The program as buyers may read it now, in `language` (null: the Market's); null when it is not
   * live.
   */
  live(
    context: CallContext,
    programId: string,
    language: string | null,
  ): Promise<PageProgram | null>;
  /** The program for the preview the admin opened; `draft`: buyers do not see this now. */
  preview(
    context: CallContext,
    admin: { readonly accountId: Id<'Account'>; readonly sessionId: Id<'Session'> },
    programId: string,
  ): Promise<(PageProgram & { readonly draft: boolean }) | null>;
}

export const PLAN_PROGRAMS = Symbol('STOREFRONT_PLAN_PROGRAMS');
