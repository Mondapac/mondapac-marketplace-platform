import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PublicProgram } from '../../contracts/memberships.facade';
import type { MembershipsDependencies } from '../memberships-dependencies';
import { readPublicProgram } from '../page-programs-flow';

/**
 * `memberships.read-public-program`: anyone reads what a program that is on offers the public.
 * Every other program answers null, so nobody can tell one that is off from one that is not there.
 */
export class ReadPublicProgram extends UseCase<
  { readonly programId: unknown; readonly language: string | null },
  PublicProgram | null,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-public-program',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly programId: unknown; readonly language: string | null },
  ) {
    return ok(await readPublicProgram(this.deps, context, input.programId, input.language));
  }
}
