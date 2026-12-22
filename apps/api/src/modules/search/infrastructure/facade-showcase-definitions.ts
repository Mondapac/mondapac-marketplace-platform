import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { LiveShowcase, ShowcaseHealthReport, StorefrontFacade } from '../../storefront';
import type { ShowcaseDefinitions } from '../application/ports/showcase-sources';

/**
 * {@link ShowcaseDefinitions} over storefront's showcase reads (`liveShowcases`, rule `anonymous`
 * with a `-system` twin; `liveShowcasesToCheck` and `recordShowcaseHealth`, rule `system`), the
 * context unchanged. Any refusal or failure is `null` (the caller fails closed) and logs one
 * data-free warning: the read, the code and the correlation id.
 */
export class FacadeShowcaseDefinitions implements ShowcaseDefinitions {
  private readonly logger = new Logger('ShowcaseDefinitions');

  constructor(private readonly storefront: StorefrontFacade) {}

  async live(
    context: CallContext,
    ids: readonly Id<'StorefrontShowcase'>[],
    language?: string | null,
  ): Promise<readonly LiveShowcase[] | null> {
    return this.guard(context, 'live', async () => {
      const result = await this.storefront.liveShowcases(context, ids, language ?? undefined);
      return result.ok ? result.value : result.error.code;
    });
  }

  async allLive(context: CallContext): Promise<readonly LiveShowcase[] | null> {
    return this.guard(context, 'all-live', async () => {
      const result = await this.storefront.liveShowcasesToCheck(context);
      return result.ok ? result.value : result.error.code;
    });
  }

  async recordHealth(
    context: CallContext,
    reports: readonly ShowcaseHealthReport[],
  ): Promise<number | null> {
    return this.guard(context, 'record-health', async () => {
      const result = await this.storefront.recordShowcaseHealth(context, reports);
      return result.ok ? result.value.recorded : result.error.code;
    });
  }

  /** The value, or null with a warning when storefront refused (a code) or threw. */
  private async guard<T>(
    context: CallContext,
    read: string,
    work: () => Promise<T | string>,
  ): Promise<T | null> {
    let code: string;
    try {
      const value = await work();
      if (typeof value !== 'string') return value;
      code = value;
    } catch {
      code = 'error';
    }
    this.logger.warn({
      msg: 'search.showcase-definitions.unavailable',
      read,
      code,
      correlationId: context.correlationId,
    });
    return null;
  }
}
