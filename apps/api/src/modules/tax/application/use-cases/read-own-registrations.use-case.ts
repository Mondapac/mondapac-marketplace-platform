import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { OwnRegistrationSince } from '../../contracts/own-tax-status.contract';
import { readOwnRegistrations } from '../own-registration-flow';
import type { TaxDependencies } from '../tax-dependencies';

/**
 * `tax.read-own-registrations`: the days on which Mondapac was registered, for the tax report an admin
 * opens. The report's own protected key is checked by its use case. Not exposed over HTTP.
 */
export class ReadOwnRegistrations extends UseCase<
  Record<string, never>,
  readonly OwnRegistrationSince[],
  AccessDenied | { readonly code: 'tax.unavailable' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.read-own-registrations',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<
    Result<readonly OwnRegistrationSince[], AccessDenied | { readonly code: 'tax.unavailable' }>
  > {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    return readOwnRegistrations(this.deps, context);
  }
}
