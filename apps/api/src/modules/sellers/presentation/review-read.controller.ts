import { Controller, Get, Logger, Param, Query, Res } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { DraftProgressRead } from '../application/use-cases/draft-progress-read.use-case';
import {
  ReviewRead,
  type ReviewAcceptance,
  type ReviewAgreementView,
  type ReviewRevisionView,
} from '../application/use-cases/review-read.use-case';
import { ReviewChecklistRead } from '../application/use-cases/review-checklist-read.use-case';
import { DraftProgressBody } from './draft-progress.dto';
import { changesRequestedBody } from './changes-requested.dto';
import { errorOf } from './my-file.answer';
import { SellersErrorBody } from './my-file.dto';
import {
  ReviewAgreementBody,
  ReviewChecklistBody,
  ReviewReadBody,
  ReviewRevisionBody,
} from './review-read.dto';

const revisionBody = (view: ReviewRevisionView): ReviewRevisionBody => ({
  ...view,
  createdAt: view.createdAt.toString(),
  reviewDueAt: view.reviewDueAt?.toString() ?? null,
  taxRegistration:
    view.taxRegistration === null
      ? null
      : {
          ...view.taxRegistration,
          effectiveFrom: view.taxRegistration.effectiveFrom?.toString() ?? null,
        },
  registerAtSubmission: {
    ...view.registerAtSubmission,
    checkedAt: view.registerAtSubmission.checkedAt?.toString() ?? null,
  },
});

function agreementBody(view: ReviewAgreementView): ReviewAgreementBody {
  if (view.state !== 'recorded') {
    return {
      state: view.state,
      sellerTerms: null,
      licenceStatement: null,
      detailsStatementVersionNo: null,
    };
  }
  const body = ({ versionNo, acceptedAt }: ReviewAcceptance) => ({
    versionNo,
    acceptedAt: acceptedAt.toString(),
  });
  return {
    state: view.state,
    sellerTerms: body(view.sellerTerms),
    licenceStatement: body(view.licenceStatement),
    detailsStatementVersionNo: view.detailsStatementVersionNo,
  };
}

/**
 * The review page of one seller over HTTP (sellers design 6.2 `review.read`, 8.3; slice 7a-read).
 * A thin adapter: the `CallContext` comes from `@Call()` and the admin session cookie of the
 * request's Market (`@RoutePopulation('admin')` with `@ReadsSession()`); the controller
 * authenticates only. Who may read is the gate of the use case (`sellers.business-details.view`),
 * and the seller id of the path is read with the request's Market, so a seller of another Market
 * is `file.not-found`, byte-identical to an unknown id (AC 1). The answer holds business data in
 * clear, so it is `Cache-Control: no-store`, errors included; the log line holds the outcome only.
 */
@ApiTags('sellers')
@RoutePopulation('admin')
@ReadsSession()
@Controller('sellers/admin')
export class ReviewReadController {
  readonly #logger = new Logger('ReviewReadController');

  constructor(
    private readonly review: ReviewRead,
    private readonly progress: DraftProgressRead,
    private readonly checklist: ReviewChecklistRead,
  ) {}

  @Get(':sellerId/review/checklist')
  @ApiOperation({
    summary: "The review checklist of a seller's business activities (reviewer)",
    description:
      'Every item a reviewer ticks to approve the seller, by activity the seller carries (main ' +
      'first; when it carries none, the ones it asked for), and for revisionId which items were ticked, by whom and when (business ' +
      'activities v2 phase 5). Needs sellers.seller-file.review.',
  })
  @ApiParam({ name: 'sellerId', description: 'The seller id (UUID).' })
  @ApiQuery({
    name: 'revisionId',
    required: false,
    description: 'The revision under review; its ticks are returned. Left out: no ticks.',
  })
  @ApiOkResponse({ type: ReviewChecklistBody })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({
    type: SellersErrorBody,
    description: 'file.not-found (also for an id of another Market or a malformed id)',
  })
  @ApiServiceUnavailableResponse({ type: SellersErrorBody, description: 'access.unavailable' })
  async readChecklist(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Query('revisionId') revisionId: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ReviewChecklistBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.checklist.execute(context, { sellerId, revisionId });
    this.#logger.log({
      msg: 'sellers.review-checklist-route',
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw errorOf(result.error, response);
    return {
      source: result.value.source,
      requestDiffers: result.value.requestDiffers,
      activities: result.value.activities.map((activity) => ({
        ...activity,
        items: activity.items.map((item) => ({
          ...item,
          ticked: item.ticked === null ? null : { ...item.ticked },
        })),
      })),
      required: result.value.required,
    };
  }

  @Get(':sellerId/progress')
  @ApiOperation({
    summary: 'Where a seller with no submission stands (admin seller page)',
    description:
      'Status, store name, owner, area, the draft parts still missing and the steps card, for a ' +
      'seller the review page cannot show yet (review.no-revision). No business detail is ' +
      'opened, so the read is not audited. Needs sellers.seller.view and, for the state and the ' +
      'owner, identity.seller-access.view.',
  })
  @ApiParam({ name: 'sellerId', description: 'The seller id (UUID).' })
  @ApiOkResponse({ type: DraftProgressBody })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({
    type: SellersErrorBody,
    description: 'file.not-found (also for an id of another Market or a malformed id)',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'access.unavailable or sellers.unavailable',
  })
  async readProgress(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DraftProgressBody> {
    // The owner's name and address are personal data for the admin who asked.
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.progress.execute(context, { sellerId });
    this.#logger.log({
      msg: 'sellers.draft-progress-route',
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw errorOf(result.error, response);
    const view = result.value;
    return {
      ...view,
      steps: view.steps.map((step) => ({ ...step })),
      reminders:
        view.reminders === null
          ? null
          : {
              sentCount: view.reminders.sentCount,
              lastSentAt: view.reminders.lastSentAt.toString(),
              stopped: view.reminders.stoppedAt !== null,
            },
      createdAt: view.createdAt.toString(),
      lastChangedAt: view.lastChangedAt.toString(),
    };
  }

  @Get(':sellerId/review')
  @ApiOperation({
    summary: 'The review page of a seller (reviewer)',
    description:
      'The revision under review in clear (the pending one, else the latest), the approved ' +
      'revision beside a pending identity change, the access state, and where the business ' +
      'number stands against the register. Each read is audited. Needs ' +
      'sellers.business-details.view.',
  })
  @ApiParam({ name: 'sellerId', description: 'The seller id (UUID).' })
  @ApiQuery({
    name: 'reveal',
    required: false,
    description:
      'true: read the details in clear (one audit row). Without it a seller that is not pending ' +
      'answers masked details and writes no row.',
  })
  @ApiOkResponse({ type: ReviewReadBody })
  @ApiUnauthorizedResponse({
    type: SellersErrorBody,
    description: 'session.invalid or access.unauthenticated',
  })
  @ApiForbiddenResponse({ type: SellersErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({
    type: SellersErrorBody,
    description: 'file.not-found (also for an id of another Market or a malformed id)',
  })
  @ApiConflictResponse({
    type: SellersErrorBody,
    description: 'review.no-revision: the seller has submitted nothing yet',
  })
  @ApiServiceUnavailableResponse({
    type: SellersErrorBody,
    description: 'access.unavailable or sellers.unavailable',
  })
  async read(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Query('reveal') reveal: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ReviewReadBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.review.execute(context, { sellerId, reveal: reveal === 'true' });
    this.#logger.log({
      msg: 'sellers.review-read-route',
      outcome: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw errorOf(result.error, response);
    const view = result.value;
    return {
      sellerId: view.sellerId,
      access: view.access,
      masked: view.masked,
      current: revisionBody(view.current),
      previous: view.previous === null ? null : revisionBody(view.previous),
      register: {
        ...view.register,
        checkedAt: view.register.checkedAt?.toString() ?? null,
        manualCheck:
          view.register.manualCheck === null
            ? null
            : {
                observedOutcome: view.register.manualCheck.observedOutcome,
                recordedAt: view.register.manualCheck.recordedAt.toString(),
              },
      },
      agreement: agreementBody(view.agreement),
      decisionInProgress: view.decisionInProgress,
      changesRequested: changesRequestedBody(view.changesRequested),
    };
  }
}
