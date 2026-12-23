import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  moveSlidesToSliders,
  type SlidesMoveFailure,
  type SlidesMoveReport,
} from '../slider/move-slides-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.move-slides-to-sliders` (rule `system`): moves today's slides into sliders and puts
 * Home top first on the home page, once per Market, in one unit (slider PR 1.4).
 */
export class MoveStorefrontSlidesToSliders extends UseCase<
  Record<string, never>,
  SlidesMoveReport,
  SlidesMoveFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.move-slides-to-sliders',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return moveSlidesToSliders(this.deps, context);
  }
}
