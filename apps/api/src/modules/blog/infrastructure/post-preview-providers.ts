import type { FactoryProvider, InjectionToken } from '@nestjs/common';
import {
  LIVE_ADMIN_CHECK,
  USE_CASE_GATE,
  type LiveAdminCheck,
  type UseCaseGate,
} from '../../../platform/authz';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import type { BlogDependencies } from '../application/blog-dependencies';
import {
  POST_PREVIEW_REPOSITORY,
  POST_PREVIEW_SECRETS,
  POST_PREVIEW_SITE,
  POST_PREVIEW_STAFF_CHECK,
  type PostPreviewRepository,
  type PostPreviewSecrets,
  type PostPreviewSite,
  type PostPreviewStaffCheck,
} from '../application/ports/post-preview';
import type { PostPreviewDependencies } from '../application/preview-flow';
import { RedeemBlogPostPreview } from '../application/use-cases/redeem-post-preview.use-case';
import { StartBlogPostPreview } from '../application/use-cases/start-post-preview.use-case';
import { ViewBlogPreviewImage } from '../application/use-cases/view-preview-image.use-case';
import { ConfigPostPreviewSite } from './config-post-preview-site';
import { LiveAdminPostPreviewStaffCheck } from './live-admin-post-preview-staff-check';
import { PrismaPostPreviewRepository } from './prisma-post-preview.repository';
import { RandomPostPreviewSecrets } from './random-post-preview-secrets';

const PREVIEW_PORTS: readonly [keyof PostPreviewDependencies, InjectionToken][] = [
  ['previews', POST_PREVIEW_REPOSITORY],
  ['previewSecrets', POST_PREVIEW_SECRETS],
  ['previewSite', POST_PREVIEW_SITE],
  ['previewStaff', POST_PREVIEW_STAFF_CHECK],
];

/**
 * The post preview's ports and its three use cases (blog upgrade PR 4.5), which take the blog
 * dependency object (`ports`, the module's own list) plus the preview's own ports.
 */
export function postPreviewProviders(
  ports: readonly [keyof BlogDependencies, InjectionToken][],
): FactoryProvider[] {
  const all = [...ports, ...PREVIEW_PORTS] as readonly [
    keyof PostPreviewDependencies,
    InjectionToken,
  ][];
  const useCase = <U>(
    type: new (gate: UseCaseGate, deps: PostPreviewDependencies) => U,
  ): FactoryProvider<U> => ({
    provide: type,
    inject: [USE_CASE_GATE, ...all.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          all.map(([name], index) => [name, values[index]]),
        ) as unknown as PostPreviewDependencies,
      ),
  });
  return [
    {
      provide: POST_PREVIEW_REPOSITORY,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService): PostPreviewRepository =>
        new PrismaPostPreviewRepository(prisma),
    },
    {
      provide: POST_PREVIEW_SECRETS,
      useFactory: (): PostPreviewSecrets => new RandomPostPreviewSecrets(),
    },
    {
      provide: POST_PREVIEW_SITE,
      inject: [MarketRegistry],
      useFactory: (markets: MarketRegistry): PostPreviewSite => new ConfigPostPreviewSite(markets),
    },
    {
      // Every spend asks identity again: live session, active admin, the start's rule.
      provide: POST_PREVIEW_STAFF_CHECK,
      inject: [LIVE_ADMIN_CHECK],
      useFactory: (live: LiveAdminCheck): PostPreviewStaffCheck =>
        new LiveAdminPostPreviewStaffCheck(live, StartBlogPostPreview.access),
    },
    useCase(StartBlogPostPreview),
    useCase(RedeemBlogPostPreview),
    useCase(ViewBlogPreviewImage),
  ];
}
