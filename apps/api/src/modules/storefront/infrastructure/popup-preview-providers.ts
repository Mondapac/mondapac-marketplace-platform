import type { FactoryProvider, InjectionToken } from '@nestjs/common';
import {
  LIVE_ADMIN_CHECK,
  USE_CASE_GATE,
  type LiveAdminCheck,
  type UseCaseGate,
} from '../../../platform/authz';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PopupPreviewDependencies } from '../application/popup-preview-flow';
import {
  PAGE_PREVIEW_SITE,
  type PagePreviewStaffCheck,
  type PagePreviewTokens,
} from '../application/ports/page-preview.repository';
import {
  POPUP_PREVIEW_FORM_STAFF,
  POPUP_PREVIEW_REPOSITORY,
  POPUP_PREVIEW_TOKENS,
  POPUP_PREVIEW_VERSION_STAFF,
  type PopupPreviewRepository,
} from '../application/ports/popup-preview.repository';
import type { StorefrontDependencies } from '../application/storefront-dependencies';
import { PurgeExpiredStorefrontPopupPreviews } from '../application/use-cases/purge-expired-popup-previews.use-case';
import { RedeemStorefrontPopupPreview } from '../application/use-cases/redeem-popup-preview.use-case';
import { StartStorefrontPopupFormPreview } from '../application/use-cases/start-popup-form-preview.use-case';
import { StartStorefrontPopupVersionPreview } from '../application/use-cases/start-popup-version-preview.use-case';
import { LiveAdminPagePreviewStaffCheck } from './live-admin-page-preview-staff-check';
import { PrismaPopupPreviewRepository } from './prisma-popup-preview.repository';
import { POPUP_PREVIEW_TOKEN_PREFIX, RandomPagePreviewTokens } from './random-page-preview-tokens';

const PREVIEW_PORTS: readonly [keyof PopupPreviewDependencies, InjectionToken][] = [
  ['previews', POPUP_PREVIEW_REPOSITORY],
  ['previewTokens', POPUP_PREVIEW_TOKENS],
  // The buyer site's origin is the page preview's own port.
  ['previewSite', PAGE_PREVIEW_SITE],
  ['versionStaff', POPUP_PREVIEW_VERSION_STAFF],
  ['formStaff', POPUP_PREVIEW_FORM_STAFF],
];

/**
 * The popup preview's ports and its use cases (popup upgrade PR 2.3), which take the storefront
 * dependency object (`ports`, the module's own list) plus the preview's own ports. Goes with
 * `pagePreviewProviders`, which provides the buyer site's origin.
 */
export function popupPreviewProviders(
  ports: readonly [keyof StorefrontDependencies, InjectionToken][],
): FactoryProvider[] {
  const all = [...ports, ...PREVIEW_PORTS] as readonly [
    keyof PopupPreviewDependencies,
    InjectionToken,
  ][];
  const useCase = <U>(
    type: new (gate: UseCaseGate, deps: PopupPreviewDependencies) => U,
  ): FactoryProvider<U> => ({
    provide: type,
    inject: [USE_CASE_GATE, ...all.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          all.map(([name], index) => [name, values[index]]),
        ) as unknown as PopupPreviewDependencies,
      ),
  });
  // Every spend asks identity again: live session, active admin, the rule of the link's own start.
  const staff = (
    provide: symbol,
    start: typeof StartStorefrontPopupVersionPreview | typeof StartStorefrontPopupFormPreview,
  ): FactoryProvider => ({
    provide,
    inject: [LIVE_ADMIN_CHECK],
    useFactory: (live: LiveAdminCheck): PagePreviewStaffCheck =>
      new LiveAdminPagePreviewStaffCheck(live, start.access),
  });
  return [
    {
      provide: POPUP_PREVIEW_REPOSITORY,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService): PopupPreviewRepository =>
        new PrismaPopupPreviewRepository(prisma),
    },
    {
      provide: POPUP_PREVIEW_TOKENS,
      useFactory: (): PagePreviewTokens => new RandomPagePreviewTokens(POPUP_PREVIEW_TOKEN_PREFIX),
    },
    staff(POPUP_PREVIEW_VERSION_STAFF, StartStorefrontPopupVersionPreview),
    staff(POPUP_PREVIEW_FORM_STAFF, StartStorefrontPopupFormPreview),
    useCase(StartStorefrontPopupVersionPreview),
    useCase(StartStorefrontPopupFormPreview),
    useCase(RedeemStorefrontPopupPreview),
    useCase(PurgeExpiredStorefrontPopupPreviews),
  ];
}
