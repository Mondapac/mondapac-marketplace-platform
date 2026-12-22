import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  isPersonalShowcaseSource,
  isRelatedShowcaseSource,
  type LiveShowcase,
  type ShowcaseHealthReport,
} from '../../../storefront';
import type { ShowcaseDependencies } from '../showcase-dependencies';
import { checkProductShowcase } from '../showcase-products';
import { buildTileShowcase } from '../showcase-tiles';
import type { ShelfFailure } from './list-bestsellers.use-case';

/** Showcases checked at once (each reads search's own tables and a few facades). */
export const SHOWCASE_HEALTH_CONCURRENCY = 4;

export interface ShowcaseHealthSummary {
  readonly checked: number;
  /** "This page" showcases: their products depend on the page, so they are not checked. */
  readonly skipped: number;
  readonly fallback: number;
  readonly hidden: number;
  readonly recorded: number;
}

/**
 * `search.check-showcase-health` (design v5, "Needs attention"), every 15 minutes per hosted
 * Market under the system actor (rule `system`): builds every live showcase as a buyer would see
 * it without a page (no cache, no cards) and records with storefront whether it shows its source,
 * its fallback, or is hidden and why (`too-few`, or `source-unavailable` when a read failed), with
 * the count it shows. A showcase whose own source is "this page" is not checked (no row: the admin
 * list shows no health for it). Storefront keeps only reports of the version still live.
 * `search.unavailable` when storefront cannot list or record: the old rows stay.
 */
export class CheckShowcaseHealth extends UseCase<
  Record<string, never>,
  ShowcaseHealthSummary,
  ShelfFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'search.check-showcase-health',
    rule: { kind: 'system' },
  };

  private readonly logger = new Logger('CheckShowcaseHealth');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShowcaseDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<ShowcaseHealthSummary, ShelfFailure>> {
    const live = await this.deps.definitions.allLive(context);
    if (live === null) return err({ code: 'search.unavailable' });
    // "This page" depends on the page, a personal source on the buyer and a related source on the
    // open product: none of them can be checked.
    const checkable = live.filter(
      (showcase) =>
        showcase.config.source.kind !== 'page-context' &&
        !isPersonalShowcaseSource(showcase.config.source.kind) &&
        !isRelatedShowcaseSource(showcase.config.source.kind),
    );
    const reports: ShowcaseHealthReport[] = [];
    for (let start = 0; start < checkable.length; start += SHOWCASE_HEALTH_CONCURRENCY) {
      const batch = checkable.slice(start, start + SHOWCASE_HEALTH_CONCURRENCY);
      reports.push(...(await Promise.all(batch.map((showcase) => this.check(context, showcase)))));
    }
    const recorded = await this.deps.definitions.recordHealth(context, reports);
    if (recorded === null) return err({ code: 'search.unavailable' });
    return ok({
      checked: reports.length,
      skipped: live.length - checkable.length,
      fallback: reports.filter((report) => report.shown === 'fallback').length,
      hidden: reports.filter((report) => report.shown === 'hidden').length,
      recorded,
    });
  }

  private async check(context: CallContext, showcase: LiveShowcase): Promise<ShowcaseHealthReport> {
    const of = (
      shown: ShowcaseHealthReport['shown'],
      reason: ShowcaseHealthReport['reason'],
      itemCount: number,
    ): ShowcaseHealthReport => ({
      showcaseId: showcase.id,
      versionId: showcase.versionId,
      stateCounter: showcase.stateCounter,
      shown,
      reason,
      itemCount,
    });
    let answer: { readonly from: 'source' | 'fallback' | 'none'; readonly count: number } | null;
    try {
      if (showcase.content === 'product') {
        answer = await checkProductShowcase(this.deps, context, showcase);
      } else {
        const built = await buildTileShowcase(this.deps, context, {
          content: showcase.content,
          config: showcase.config,
          items: showcase.items,
        });
        answer = built === null ? null : { from: built.from, count: built.tiles.length };
      }
    } catch {
      // Data-free: the showcase, the Market and the correlation id only (Hassan, PR 2025).
      this.logger.warn({
        msg: 'search.check-showcase-health.build-failed',
        showcaseId: showcase.id,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      answer = null;
    }
    if (answer === null) return of('hidden', 'source-unavailable', 0);
    if (answer.from === 'none') return of('hidden', 'too-few', 0);
    return of(answer.from, null, answer.count);
  }
}
