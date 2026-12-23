import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { type PublicFailure, type PublishedAnswer, viewPublishedSystemPage } from '../public-flow';
import { PageSliderMemory } from '../slider/page-sliders';
import type { StorefrontDependencies } from '../storefront-dependencies';

/** `storefront.view-published-page`: A buyer with no session reads the published layout of a system page (home, cart, ...); an information page in the buyer's language when it has Reviewed translations. */
type Input = {
  readonly key: unknown;
  readonly language?: unknown;
  /** The category page's category, or the store page's store, by its address (PR 3.1). */
  readonly category?: unknown;
  readonly seller?: unknown;
};

export class ViewPublishedStorefrontPage extends UseCase<Input, PublishedAnswer, PublicFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-published-page',
    rule: { kind: 'anonymous' },
  };

  readonly #sliders: PageSliderMemory;

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
    this.#sliders = new PageSliderMemory(deps.clock);
  }

  protected handle(context: CallContext, input: Input) {
    return viewPublishedSystemPage(this.deps, context, input, false, this.#sliders);
  }
}

export type { PublicFailure, PublishedAnswer };
