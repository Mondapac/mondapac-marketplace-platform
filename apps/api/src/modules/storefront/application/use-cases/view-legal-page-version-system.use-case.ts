import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LegalPageVersion } from '../../../legal';
import { legalPageVersion } from '../legal-page-version-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.view-legal-page-version-system`: the same read for the system actor, which the
 * `anonymous` rule never admits: legal asks for the jobs that follow a new version, and for the version of an earlier instant. In-process only.
 */
export class ViewLegalPageVersionSystem extends UseCase<
  { readonly key: string; readonly at?: Temporal.Instant },
  LegalPageVersion | null
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-legal-page-version-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly key: string; readonly at?: Temporal.Instant },
  ) {
    return legalPageVersion(this.deps, context, input);
  }
}
