import type { FactoryProvider, InjectionToken } from '@nestjs/common';
import {
  LIVE_ADMIN_CHECK,
  USE_CASE_GATE,
  type LiveAdminCheck,
  type UseCaseGate,
} from '../../../platform/authz';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PagePreviewDependencies } from '../application/page-preview-flow';
import {
  PAGE_PREVIEW_REPOSITORY,
  PAGE_PREVIEW_SITE,
  PAGE_PREVIEW_STAFF_CHECK,
  PAGE_PREVIEW_TOKENS,
  SLIDER_PAGE_PREVIEW_STAFF_CHECK,
  type PagePreviewRepository,
  type PagePreviewSite,
  type PagePreviewStaffCheck,
  type PagePreviewTokens,
} from '../application/ports/page-preview.repository';
import type { StorefrontDependencies } from '../application/storefront-dependencies';
import { RedeemStorefrontPagePreview } from '../application/use-cases/redeem-page-preview.use-case';
import { ListStorefrontSliderPages } from '../application/use-cases/list-slider-pages.use-case';
import { StartStorefrontPagePreview } from '../application/use-cases/start-page-preview.use-case';
import { StartStorefrontSliderPagePreview } from '../application/use-cases/start-slider-page-preview.use-case';
import { ConfigPagePreviewSite } from './config-page-preview-site';
import { LiveAdminPagePreviewStaffCheck } from './live-admin-page-preview-staff-check';
import { PrismaPagePreviewRepository } from './prisma-page-preview.repository';
import { RandomPagePreviewTokens } from './random-page-preview-tokens';

const PREVIEW_PORTS: readonly [keyof PagePreviewDependencies, InjectionToken][] = [
  ['previews', PAGE_PREVIEW_REPOSITORY],
  ['previewTokens', PAGE_PREVIEW_TOKENS],
  ['previewSite', PAGE_PREVIEW_SITE],
  ['previewStaff', PAGE_PREVIEW_STAFF_CHECK],
  ['sliderPreviewStaff', SLIDER_PAGE_PREVIEW_STAFF_CHECK],
];

/**
 * The page preview's ports and its use cases (page editor PR 1.1, and Preview page of the slider
 * editor), which take the storefront
 * dependency object (`ports`, the module's own list) plus the preview's own ports.
 */
export function pagePreviewProviders(
  ports: readonly [keyof StorefrontDependencies, InjectionToken][],
): FactoryProvider[] {
  const all = [...ports, ...PREVIEW_PORTS] as readonly [
    keyof PagePreviewDependencies,
    InjectionToken,
  ][];
  const useCase = <U>(
    type: new (gate: UseCaseGate, deps: PagePreviewDependencies) => U,
  ): FactoryProvider<U> => ({
    provide: type,
    inject: [USE_CASE_GATE, ...all.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          all.map(([name], index) => [name, values[index]]),
        ) as unknown as PagePreviewDependencies,
      ),
  });
  return [
    {
      provide: PAGE_PREVIEW_REPOSITORY,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService): PagePreviewRepository =>
        new PrismaPagePreviewRepository(prisma),
    },
    {
      provide: PAGE_PREVIEW_TOKENS,
      useFactory: (): PagePreviewTokens => new RandomPagePreviewTokens(),
    },
    {
      provide: PAGE_PREVIEW_SITE,
      inject: [MarketRegistry],
      useFactory: (markets: MarketRegistry): PagePreviewSite => new ConfigPagePreviewSite(markets),
    },
    {
      // Every spend asks identity again: live session, active admin, the start's rule.
      provide: PAGE_PREVIEW_STAFF_CHECK,
      inject: [LIVE_ADMIN_CHECK],
      useFactory: (live: LiveAdminCheck): PagePreviewStaffCheck =>
        new LiveAdminPagePreviewStaffCheck(live, StartStorefrontPagePreview.access),
    },
    {
      // A link made in a slider's editor shows a page and a slider draft: both read keys.
      provide: SLIDER_PAGE_PREVIEW_STAFF_CHECK,
      inject: [LIVE_ADMIN_CHECK],
      useFactory: (live: LiveAdminCheck): PagePreviewStaffCheck =>
        new LiveAdminPagePreviewStaffCheck(live, StartStorefrontSliderPagePreview.access),
    },
    useCase(StartStorefrontPagePreview),
    useCase(ListStorefrontSliderPages),
    useCase(StartStorefrontSliderPagePreview),
    useCase(RedeemStorefrontPagePreview),
  ];
}
