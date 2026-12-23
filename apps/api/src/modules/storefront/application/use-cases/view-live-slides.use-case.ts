import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LiveSlider } from '../../contracts/storefront.facade';
import { liveSlides } from '../slider/live-slides';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.view-live-slides`: for up to 6 sliders, the slides buyers may be shown now, for
 * engagement to count only real slides (slider PR 4.1). Rule `anonymous`: only what buyers can be
 * shown now; a slider that is a draft, paused, archived, unknown or of another Market is left out,
 * never told apart. Ids only. In-process only.
 */
export class ViewLiveSlides extends UseCase<
  { readonly ids: readonly string[] },
  readonly LiveSlider[],
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-live-slides',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly ids: readonly string[] }) {
    return liveSlides(this.deps, context, input);
  }
}
