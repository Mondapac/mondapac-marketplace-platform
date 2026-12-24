import type { CallContext } from '@mondapac/shared-kernel';
import { isRecord, type Problems } from '../domain/fields';
import type { Placements, ServedSlot } from '../domain/placements';
import {
  holdsPlanModule,
  planConfigProblems,
  planReferenceProblems,
  programIdsOf,
  type PageProgram,
  type PlanProgramChoice,
} from '../domain/plan-modules';
import type { PlanPrograms } from './ports/plan-programs';
import type { StorefrontDependencies } from './storefront-dependencies';

// The programs a page names (build PR 1.4), asked of memberships before or after the page's own
// unit, never inside it (units do not nest).

type Deps = Pick<StorefrontDependencies, 'planPrograms'>;

/** The programs an admin may name, read before the unit. Null: memberships cannot answer now. */
export type KnownPrograms = readonly PlanProgramChoice[] | null;

export const knownPrograms = async (deps: Deps, context: CallContext): Promise<KnownPrograms> =>
  (await deps.planPrograms?.choices(context)) ?? null;

/** {@link knownPrograms} when a module's new settings name a program; else nothing is asked. */
export const programsNamedIn = async (
  deps: Deps,
  context: CallContext,
  config: unknown,
): Promise<KnownPrograms> =>
  isRecord(config) && config.programId !== undefined ? knownPrograms(deps, context) : [];

/** What is wrong with the program and plans a module was just given. */
export const savedPlanProblems = (
  module: string,
  config: Readonly<Record<string, unknown>>,
  programs: KnownPrograms,
): Problems =>
  programs === null
    ? [{ path: 'config.programId', code: 'unavailable' }]
    : planConfigProblems(module, config, programs);

/** The same for every plan module of a page an admin publishes or schedules. */
export function publishedPlanProblems(placements: Placements, programs: KnownPrograms): Problems {
  if (!holdsPlanModule(placements)) return [];
  return programs === null
    ? [{ path: 'slots', code: 'programs-unavailable' }]
    : planReferenceProblems(placements, programs);
}

/** The live programs of a served page; one that is not live, or has no plan to show, is absent. */
export async function livePrograms(
  deps: Deps,
  context: CallContext,
  slots: readonly ServedSlot[],
  language: string | null,
): Promise<readonly PageProgram[]> {
  const { planPrograms } = deps;
  if (planPrograms === undefined) return [];
  const read = await Promise.all(
    programIdsOf(slots).map((id) => planPrograms.live(context, id, language)),
  );
  return read.flatMap((program) =>
    program === null || program.plans.length === 0 ? [] : [program],
  );
}

/** The programs of a previewed page, as the admin who opened the link may read them. */
export async function previewPrograms(
  deps: Deps,
  context: CallContext,
  admin: Parameters<PlanPrograms['preview']>[1],
  slots: readonly ServedSlot[],
): Promise<readonly (PageProgram & { readonly draft: boolean })[]> {
  const { planPrograms } = deps;
  if (planPrograms === undefined) return [];
  const read = await Promise.all(
    programIdsOf(slots).map((id) => planPrograms.preview(context, admin, id)),
  );
  return read.filter((program) => program !== null);
}
