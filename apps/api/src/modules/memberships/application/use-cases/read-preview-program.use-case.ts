import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PreviewProgram } from '../../contracts/memberships.facade';
import type { MembershipsDependencies } from '../memberships-dependencies';
import { readDraftProgram, readPublicProgram } from '../page-programs-flow';
import { ViewPlans } from './view-plans.use-case';

type Input = {
  readonly admin: { readonly accountId: Id<'Account'>; readonly sessionId: Id<'Session'> };
  readonly programId: unknown;
  readonly language: string | null;
};

/**
 * `memberships.read-preview-program`: a program in the preview of a page. The buyer site opens the
 * preview, so the caller is anonymous; `admin` is who made the link. Drafts are answered only while
 * that admin's session is live and still holds `memberships.plan.view`, asked on every read; an
 * admin who may edit pages but not see the plans gets what the public gets.
 */
export class ReadPreviewProgram extends UseCase<Input, PreviewProgram | null, never> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-preview-program',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, { admin, programId, language }: Input) {
    const mayReadPlans = await this.deps.liveAdmin
      .holds(context, admin, ViewPlans.access)
      .catch(() => false);
    if (mayReadPlans) return ok(await readDraftProgram(this.deps, context, programId, language));
    const program = await readPublicProgram(this.deps, context, programId, language);
    return ok(program === null ? null : { ...program, draft: false });
  }
}
