import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  sideChanges,
  type ChangeHistoryFailure,
  type ChangeHistoryInput,
  type ChangeHistoryPage,
} from '../../../../platform/audit/change-trail';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SEO_VIEW } from '../../contracts/permissions';
import { DEFAULT_SEO_SETTINGS, type SeoSettings } from '../../domain/seo-settings';
import { SEO_SETTINGS_CHANGES } from '../seo-flow';
import type { SeoDependencies } from '../storefront-dependencies';

/**
 * `storefront.view-seo-settings-history`: the versions of the Market's SEO settings, newest first,
 * from the `storefront.seo-settings.changed` audit rows: the version, when, who (a display name)
 * and the fields that changed with their before and after (revision history phase 3), read from
 * the stored versions (version N against N - 1, version 1 against the code defaults). Only plain
 * values are given: an image, an address or the page templates are named only. Every value is one
 * the page itself shows to the same viewer. Same gate as the page.
 */
export class ViewStorefrontSeoSettingsHistory extends UseCase<
  ChangeHistoryInput,
  ChangeHistoryPage,
  ChangeHistoryFailure | { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-seo-settings-history',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SEO_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeoDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ChangeHistoryInput,
  ): Promise<Result<ChangeHistoryPage, ChangeHistoryFailure | { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'authenticated' || context.actor.population !== 'admin') {
      return err({ code: 'access.denied' } as const);
    }
    const page = await this.deps.trail.history(context, SEO_SETTINGS_CHANGES, input ?? {});
    if (!page.ok) return page;
    return ok(await this.withValues(context, page.value));
  }

  /** The page with each version's values; a version that cannot be read keeps its names only. */
  private async withValues(
    context: CallContext,
    page: ChangeHistoryPage,
  ): Promise<ChangeHistoryPage> {
    const wanted = new Set<number>();
    for (const item of page.items) {
      if (item.version === undefined) continue;
      wanted.add(item.version);
      if (item.version > 1) wanted.add(item.version - 1);
    }
    if (wanted.size === 0) return page;
    const read = await this.deps.unitOfWork.run<ReadonlyMap<number, SeoSettings>, never>(
      context.market,
      async () => {
        const found = new Map<number, SeoSettings>();
        for (const version of [...wanted].sort((a, b) => a - b)) {
          const record = await this.deps.seoSettings.find(context.market, version);
          if (record !== null) found.set(version, record.settings);
        }
        return ok(found);
      },
      { readOnly: true },
    );
    const settings = read.ok ? read.value : new Map<number, SeoSettings>();
    return {
      ...page,
      items: page.items.map((item) => {
        if (item.version === undefined) return item;
        const after = settings.get(item.version);
        const before = item.version === 1 ? DEFAULT_SEO_SETTINGS : settings.get(item.version - 1);
        if (after === undefined || before === undefined) return { ...item, changes: [] };
        return { ...item, changes: sideChanges(before, after, item.fields) };
      }),
    };
  }
}
