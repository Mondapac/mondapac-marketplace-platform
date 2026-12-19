import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_SERVICE_AREA_MANAGE } from '../../contracts/permissions';

/**
 * `sellers.service-area-manage-probe`: asks the gate whether the caller holds the protected key
 * `sellers.service-area.manage` (ADR-0060 decision 4). It reads and writes nothing. The Service
 * areas page calls it to say whether the switches may be used; `access.denied` means "no". The
 * switch checks the key again when it runs.
 */
export class ServiceAreaManageProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.service-area-manage-probe',
    rule: { kind: 'permissions', allOf: [SELLERS_SERVICE_AREA_MANAGE.key] },
  };

  constructor(gate: UseCaseGate) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<{ readonly held: true }, { readonly code: 'access.denied' }>> {
    void context;
    return Promise.resolve(ok({ held: true }));
  }
}
