import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import { maskOwnerEmail } from '../../domain/owner-email-mask';
import type { RemindersSent } from '../../domain/application-reminder';
import type { DraftPart, SellerFileOrigin } from '../../domain/seller-file';
import {
  mayApplyAgainOf,
  onboardingStepsOf,
  sellerStatusOf,
  type OnboardingStep,
  type SellerStatus,
} from '../../domain/seller-status';
import { draftRequirementsOf, type SellersUnavailable } from '../draft/draft-support';
import type { FileNotFound } from '../draft/draft-view';
import type { ApplicationReminderStore } from '../ports/application-reminders';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import {
  identityReadFailure,
  type SellerAccountDirectory,
} from '../ports/seller-account-directory';
import type { SellerFileRepository } from '../ports/seller-file.repository';
import type { SellerMarketPolicy } from '../ports/seller-market-policy';
import type { OnboardingAreas } from '../ports/seller-market-formats';
import type { AreaNameSource } from '../ports/service-area-names.repository';

export interface DraftProgressReadInput {
  readonly sellerId?: unknown;
}

/**
 * Where a seller that has submitted nothing stands (admin seller page, 5 Dec 2026): the facts the
 * Sellers list already shows for the row, plus which parts of the draft are still missing and the
 * seller's own steps card. No business detail is opened: the missing parts are read from which
 * sealed fields are set, never from their values, so the read needs the list's key only and writes
 * no `business-details.viewed` row. The owner's name is personal data for the admin who asked, and the
 * address is masked: never logged.
 */
export interface DraftProgressView {
  readonly sellerId: string;
  readonly status: SellerStatus;
  /** Whether a rejected seller may apply again; null for any other seller. */
  readonly mayApplyAgain: boolean | null;
  readonly storeName: string | null;
  readonly slug: string | null;
  readonly origin: SellerFileOrigin;
  /** The owner's name and sign-in address MASKED (`s***@g***.com`), never in clear. */
  readonly owner: { readonly displayName: string | null; readonly email: string } | null;
  readonly serviceAreaCode: string | null;
  readonly serviceAreaName: string | null;
  /** True when the saved address is outside every area that takes new sellers; null: no address. */
  readonly outsideServiceArea: boolean | null;
  readonly timezone: string | null;
  /** The mandatory parts the draft does not hold, in form order. */
  readonly missing: readonly DraftPart[];
  /** The seller's steps card (design 7.1 `onboardingSteps`), as the seller sees it. */
  readonly steps: readonly OnboardingStep[];
  /** True when a submission is waiting: the review page is then the one to read. */
  readonly submitted: boolean;
  /** The reminders of the unfinished application; null: none went out yet (seller sign-up PR 4.1). */
  readonly reminders: RemindersSent | null;
  readonly createdAt: Temporal.Instant;
  readonly lastChangedAt: Temporal.Instant;
}

export type DraftProgressReadFailure =
  | FileNotFound
  | SellersUnavailable
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' };

export interface DraftProgressReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly files: SellerFileRepository;
  readonly revisions: BusinessFileRevisionRepository;
  readonly reminders: ApplicationReminderStore;
  readonly directory: SellerAccountDirectory;
  readonly policy: SellerMarketPolicy;
  readonly onboardingAreas: OnboardingAreas;
  readonly areaNames: AreaNameSource;
}

/**
 * `draft-progress.read`: the admin seller page of a seller with no submission yet ("Details
 * incomplete", "Ready to submit", "Outside service area"), which the review page cannot show
 * (`review.no-revision`). Rule `permissions [sellers.seller.view]`, the key of the Sellers list
 * whose row links here; the access state and the owner come from `identity` with the admin's
 * context unchanged (it needs `identity.seller-access.view`, as the list's status does). The seller
 * id comes from the path and is read with the request's Market, so an id of another Market, an
 * unknown id and a malformed id are all `file.not-found`.
 */
export class DraftProgressRead extends UseCase<
  DraftProgressReadInput,
  DraftProgressView,
  DraftProgressReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.draft-progress-read',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key] },
  };

  readonly #logger = new Logger('DraftProgressRead');

  constructor(
    gate: UseCaseGate,
    private readonly deps: DraftProgressReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DraftProgressReadInput,
  ): Promise<Result<DraftProgressView, DraftProgressReadFailure>> {
    const result = await this.read(context, input ?? {});
    this.#logger.log({
      msg: 'sellers.draft-progress-read',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private async read(
    context: CallContext,
    input: DraftProgressReadInput,
  ): Promise<Result<DraftProgressView, DraftProgressReadFailure>> {
    const parsed = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    if (parsed === null || !parsed.ok) return err({ code: 'file.not-found' });
    const sellerId: Id<'Seller'> = parsed.value;
    const { market } = context;
    const { unitOfWork, files, revisions, directory, policy, onboardingAreas, areaNames } =
      this.deps;

    const requirements = draftRequirementsOf(policy, market);
    if (requirements === null) return err({ code: 'sellers.unavailable' });

    // `identity` first, outside any unit (design 7.2): a seller it does not know is not found.
    let account;
    try {
      account = (await directory.accountsOf(context, [sellerId])).get(sellerId) ?? null;
    } catch (error) {
      return err(identityReadFailure(error));
    }
    if (account === null) return err({ code: 'file.not-found' });

    try {
      const read = await unitOfWork.run(
        market,
        async () => {
          const file = await files.findById(market, sellerId);
          const pending = file === null ? null : await revisions.findPending(market, sellerId);
          const reminders =
            file === null ? null : await this.deps.reminders.sentOf(market, sellerId);
          return ok({ file, pending, reminders });
        },
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'access.unavailable' });
      const { file, pending, reminders } = read.value;
      if (file === null) return err({ code: 'file.not-found' });

      const { draft } = file.state;
      const missing = file.missing(requirements);
      const outsideServiceArea =
        draft.address === null
          ? null
          : !(
              draft.serviceAreaCode !== null &&
              (await onboardingAreas.openCodes(market)).includes(draft.serviceAreaCode)
            );
      const statusInput = {
        access: account.state,
        hasApprovedRevision: file.state.hasApprovedRevision,
        hasPendingOnboardingRevision: pending?.kind === 'onboarding',
        missing,
        outsideServiceArea,
        // The register's answer is not read here: it needs the identifier opened.
        registerNegative: false,
        reapplyLimitReached: account.reapplyLimitReached,
        changesRequested: file.state.changesRevisionId !== null,
      };
      const status = sellerStatusOf(statusInput);
      const areaName =
        draft.serviceAreaCode === null
          ? null
          : ((await areaNames.edited(market)).get(draft.serviceAreaCode)?.['en'] ??
            (await onboardingAreas.nameOf(market, draft.serviceAreaCode)));
      return ok({
        sellerId,
        status,
        mayApplyAgain: mayApplyAgainOf(statusInput),
        storeName: draft.storeName?.name ?? null,
        slug: draft.slug,
        origin: file.state.origin,
        // The sign-in address is masked here (seller page v2, phase 3): this read serves the
        // Overview of every seller, and the admin who needs the address has the Owner tab.
        owner:
          account.owner === null
            ? null
            : {
                displayName: account.owner.displayName,
                email: maskOwnerEmail(account.owner.email),
              },
        serviceAreaCode: draft.serviceAreaCode,
        serviceAreaName: areaName,
        outsideServiceArea,
        timezone: draft.zone?.operatingTimezone ?? null,
        missing,
        steps: onboardingStepsOf(statusInput, status),
        submitted: pending !== null,
        reminders,
        createdAt: file.state.createdAt,
        lastChangedAt: file.state.lastChangedAt,
      });
    } catch {
      return err({ code: 'sellers.unavailable' });
    }
  }
}
