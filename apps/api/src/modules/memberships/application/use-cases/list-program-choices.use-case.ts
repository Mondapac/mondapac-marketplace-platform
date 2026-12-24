import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ProgramChoice } from '../../contracts/memberships.facade';
import type { MembershipsDependencies } from '../memberships-dependencies';
import { listProgramChoices } from '../page-programs-flow';

/**
 * `memberships.list-program-choices`: the names an admin chooses from when a page shows a program.
 * Admins only (null for anyone else): the page editor's own permission is checked by storefront,
 * and an admin who edits pages need not hold the key of the plans, so prices and values stay out.
 */
export class ListProgramChoices extends UseCase<
  Record<string, never>,
  readonly ProgramChoice[] | null,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.list-program-choices',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext) {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') return ok(null);
    return ok(await listProgramChoices(this.deps, context));
  }
}
