import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  isPlatformAdminActor,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { SELLERS_TAX_REGISTRATION_VIEW } from '../../contracts/permissions';

/**
 * `sellers.tax-check-view-probe`: whether the caller may see the open tax checks (tax section PR 1.2), for
 * the Sellers list. It asks the gate for `sellers.tax-registration.view` and reads nothing.
 */
export class TaxCheckViewProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.tax-check-view-probe',
    rule: { kind: 'permissions', allOf: [SELLERS_TAX_REGISTRATION_VIEW.key] },
  };

  constructor(gate: UseCaseGate) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<{ readonly held: true }, { readonly code: 'access.denied' }>> {
    // As the GST card and the Inbox count: never in an acting-as session.
    return Promise.resolve(
      isPlatformAdminActor(context.actor) ? ok({ held: true }) : err({ code: 'access.denied' }),
    );
  }
}
