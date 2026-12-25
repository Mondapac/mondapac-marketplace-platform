import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  campaignContentKey,
  type CampaignContentRef,
  type CampaignDisplaySource,
} from '../../storefront';
import type { ViewContentTimesSystem } from '../application/use-cases/view-content-times-system.use-case';
import type { ViewContentTimes } from '../application/use-cases/view-content-times.use-case';

type ContentId = Id<'CampaignContent'>;

/**
 * Marketing as the source of storefront's campaign display (marketing plan PR 4.2, part 2). The
 * caller's `CallContext` goes through unchanged; a refusal or a fault throws, so storefront hides
 * the content and asks again.
 */
export class StorefrontCampaignTimes implements CampaignDisplaySource {
  constructor(
    private readonly view: ViewContentTimes,
    private readonly viewSystem: ViewContentTimesSystem,
  ) {}

  async timesOf(context: CallContext, asked: readonly CampaignContentRef[]) {
    // Storefront's own ids, read from its rows.
    const refs = asked.map(({ kind, id, slideId }) => ({
      kind,
      id: id as ContentId,
      slideId: slideId as ContentId | null,
    }));
    const useCase = context.actor.kind === 'system' ? this.viewSystem : this.view;
    const read = await useCase.execute(context, { refs });
    if (!read.ok) throw new Error(read.error.code);
    return new Map(
      refs.flatMap((ref) => {
        const times = read.value.get(campaignContentKey(ref));
        return times === undefined ? [] : [[campaignContentKey(ref), times] as const];
      }),
    );
  }
}
