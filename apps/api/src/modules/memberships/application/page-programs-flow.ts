import { Logger } from '@nestjs/common';
import { ok, parseId, pickText } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { PreviewProgram, ProgramChoice, PublicProgram } from '../contracts/memberships.facade';
import { publicBenefits, publicPlan } from '../domain/public-plans';
import type { MembershipsDependencies } from './memberships-dependencies';
import type { PagePlan, ProgramRecord } from './ports/plan-builder.repository';

// What the pages of the store may know of a program (membership plan v5.2 section 13; build PR
// 1.4). Three readers: anyone (a program that is on, published versions), the preview of a page
// (drafts too, for an admin who may read the plans) and the page editor (names, to choose from).

const logger = new Logger('MembershipsPagePrograms');

function failed(context: CallContext, error: unknown): null {
  logger.error({
    msg: 'memberships.page-programs-unreadable',
    error: error instanceof Error ? error.name : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return null;
}

/** The program and its plans in one read-only unit; null when there is none or it cannot be read. */
async function readProgram(
  deps: MembershipsDependencies,
  context: CallContext,
  programId: unknown,
  drafts: boolean,
): Promise<{ readonly program: ProgramRecord; readonly plans: readonly PagePlan[] } | null> {
  const id = typeof programId === 'string' ? parseId<'MembershipProgram'>(programId) : null;
  if (id === null || !id.ok) return null;
  try {
    const read = await deps.unitOfWork.run(
      context.market,
      async () => {
        const [program] = await deps.planBuilder.programsForPages(context.market, id.value);
        if (program === undefined || (!drafts && program.status !== 'on')) return ok(null);
        const plans = await deps.planBuilder.plansForPages(context.market, [program.id], drafts);
        return ok({ program, plans });
      },
      { readOnly: true },
    );
    return read.ok ? read.value : null;
  } catch (error) {
    return failed(context, error);
  }
}

/** The program when it is on; its plans are those with a live version the public may read. */
export async function readPublicProgram(
  deps: MembershipsDependencies,
  context: CallContext,
  programId: unknown,
  language: string | null,
): Promise<PublicProgram | null> {
  const read = await readProgram(deps, context, programId, false);
  if (read === null) return null;
  const market = deps.marketFacts.of(context.market);
  return {
    id: read.program.id,
    audience: read.program.audience,
    plans: read.plans.flatMap((plan) =>
      plan.live === null ? [] : (publicPlan(plan, plan.live, language, market) ?? []),
    ),
  };
}

/** The program with its drafts, also while it is off: the draft of a plan, else its live version. */
export async function readDraftProgram(
  deps: MembershipsDependencies,
  context: CallContext,
  programId: unknown,
  language: string | null,
): Promise<PreviewProgram | null> {
  const read = await readProgram(deps, context, programId, true);
  if (read === null) return null;
  const market = deps.marketFacts.of(context.market);
  return {
    id: read.program.id,
    audience: read.program.audience,
    draft: read.program.status !== 'on' || read.plans.some((plan) => plan.draft !== null),
    plans: read.plans.flatMap((plan) => {
      const version = plan.draft ?? plan.live;
      return version === null ? [] : (publicPlan(plan, version, language, market) ?? []);
    }),
  };
}

/** The Market's programs that are not retired, with the names of their plans (panels are English). */
export async function listProgramChoices(
  deps: MembershipsDependencies,
  context: CallContext,
): Promise<readonly ProgramChoice[] | null> {
  try {
    const read = await deps.unitOfWork.run(
      context.market,
      async () => {
        const programs = await deps.planBuilder.programsForPages(context.market);
        const ids: readonly Id<'MembershipProgram'>[] = programs.map((program) => program.id);
        const plans =
          ids.length === 0 ? [] : await deps.planBuilder.plansForPages(context.market, ids, true);
        return ok({ programs, plans });
      },
      { readOnly: true },
    );
    if (!read.ok) return null;
    const { currency, defaultLocale } = deps.marketFacts.of(context.market);
    return read.value.programs.map((program) => {
      const plans = read.value.plans.filter((plan) => plan.programId === program.id);
      return {
        id: program.id,
        name: program.name,
        audience: program.audience,
        status: program.status === 'on' ? 'on' : 'off',
        plans: plans.map((plan) => ({
          id: plan.id,
          name:
            pickText((plan.live ?? plan.draft)?.content.presentation?.names, 'en', defaultLocale) ??
            plan.key,
          published: plan.live !== null,
        })),
        benefits: [
          ...new Set(
            plans.flatMap((plan) =>
              plan.live === null
                ? []
                : publicBenefits(plan.live.content.benefits, currency).map(
                    (benefit) => benefit.key,
                  ),
            ),
          ),
        ],
      };
    });
  } catch (error) {
    return failed(context, error);
  }
}
