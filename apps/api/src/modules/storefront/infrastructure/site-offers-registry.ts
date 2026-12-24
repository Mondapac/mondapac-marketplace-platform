import type { CallContext } from '@mondapac/shared-kernel';
import type {
  SiteOfferList,
  SiteOfferReadOptions,
  SiteOfferSource,
  SiteOffersRegistry,
} from '../application/ports/site-offers';
import { refsByKind, UNAVAILABLE_OFFER, type SiteOfferAnswer } from '../domain/slider-offers';
import { slideOfferKey, type SlideOfferRef } from '../domain/sliders';

/** {@link SiteOffersRegistry}: one source per kind; a kind with none, or a source that throws, is `unavailable`. */
export class OfferSourcesRegistry implements SiteOffersRegistry {
  readonly #sources = new Map<SlideOfferRef['kind'], SiteOfferSource>();

  bound(kind: SlideOfferRef['kind']): boolean {
    return this.#sources.has(kind);
  }

  register(kinds: readonly SlideOfferRef['kind'][], source: SiteOfferSource): void {
    for (const kind of kinds) this.#sources.set(kind, source);
  }

  async list(context: CallContext, ask: { readonly text: string | null }): Promise<SiteOfferList> {
    try {
      const listed = await this.#sources.get('promotion')?.list?.(context, ask);
      return listed ?? { status: 'unavailable' };
    } catch {
      return { status: 'unavailable' };
    }
  }

  async describeMany(
    context: CallContext,
    refs: readonly SlideOfferRef[],
    options?: SiteOfferReadOptions,
  ): Promise<ReadonlyMap<string, SiteOfferAnswer>> {
    const answers = new Map<string, SiteOfferAnswer>();
    // Every ref starts unavailable: what a source does not answer stays so.
    for (const ref of refs) answers.set(slideOfferKey(ref), UNAVAILABLE_OFFER);
    await Promise.all(
      [...refsByKind(refs)].map(async ([kind, ofKind]) => {
        const source = this.#sources.get(kind);
        if (source === undefined) return;
        try {
          const read = await source.describeMany(context, ofKind, options);
          for (const ref of ofKind) {
            const key = slideOfferKey(ref);
            const answer = read.get(key);
            if (answer !== undefined) answers.set(key, answer);
          }
        } catch {
          // A failed read is not "no offer": the slide hides and the next read asks again.
        }
      }),
    );
    return answers;
  }
}
