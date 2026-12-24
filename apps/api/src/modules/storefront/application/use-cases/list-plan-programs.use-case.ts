import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { STOREFRONT_PAGE_READ } from '../../contracts/permissions';
import { knownPrograms, type KnownPrograms } from '../page-programs';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.list-plan-programs`: The programs, plans and benefits an admin may pick for a page's
 * plan modules, by name. Names only, never a price; null when memberships cannot answer now.
 */
export class ListStorefrontPlanPrograms extends UseCase<
  Record<string, never>,
  KnownPrograms,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-plan-programs',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<KnownPrograms, AccessDenied>> {
    return ok(await knownPrograms(this.deps, context));
  }
}

export type { KnownPrograms };
