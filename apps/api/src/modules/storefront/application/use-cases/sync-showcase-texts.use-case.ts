import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  syncShowcaseTexts,
  type ShowcaseTextsFailure,
  type ShowcaseTextsOutcome,
} from '../showcase-texts-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.sync-showcase-texts`: after a showcase's words may have changed (a never-published showcase saved or copied, a publish, an archive), its own title, subtitle and fallback title become translatable texts of the languages module (`showcase.<id>.*`): the live version's once published, else the draft's; none once archived. Re-reads the showcase, so a late or repeated delivery converges. Rule `system` (storefront's subscriber). */
export class SyncShowcaseTexts extends UseCase<
  { readonly showcaseId: unknown },
  ShowcaseTextsOutcome,
  ShowcaseTextsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.sync-showcase-texts',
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
    input: { readonly showcaseId: unknown },
  ): Promise<Result<ShowcaseTextsOutcome, ShowcaseTextsFailure>> {
    return syncShowcaseTexts(this.deps, context, input);
  }
}
