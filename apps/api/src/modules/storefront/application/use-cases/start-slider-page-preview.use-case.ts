import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_READ, STOREFRONT_SLIDE_READ } from '../../contracts/permissions';
import type { PagePreviewDependencies } from '../page-preview-flow';
import type { SliderChange } from '../slider/slider-inputs';
import {
  startSliderPagePreview,
  type StartedSliderPagePreview,
  type StartSliderPagePreviewFailure,
} from '../slider/slider-page-preview-flow';

/**
 * `storefront.start-slider-page-preview`: an admin who may read sliders and pages makes a
 * one-time, 15-minute link to see a page that holds the slider on the buyer site, drawn with the
 * slider's newest saved version. Audited; the token is never stored or logged.
 */
export class StartStorefrontSliderPagePreview extends UseCase<
  SliderChange,
  StartedSliderPagePreview,
  StartSliderPagePreviewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.start-slider-page-preview',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key, STOREFRONT_PAGE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PagePreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SliderChange) {
    return startSliderPagePreview(this.deps, context, input);
  }
}
