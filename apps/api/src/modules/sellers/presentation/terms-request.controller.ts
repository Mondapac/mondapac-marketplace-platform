import { Body, Controller, Get, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { AcceptOwnTerms } from '../application/use-cases/accept-own-terms.use-case';
import {
  OwnTermsRequest,
  type TermsRequestView,
} from '../application/use-cases/own-terms-request.use-case';
import { SellerTermsRead } from '../application/use-cases/seller-terms-read.use-case';
import { errorOf, fail, outcomeOf } from './my-file.answer';
import { isRecord, unknownFields } from './my-file.body';
import { SellersErrorBody } from './my-file.dto';

const INSTANT = { type: String, format: 'date-time' } as const;
const ERROR = { type: SellersErrorBody } as const;

export class TermsRequestDetailsBody {
  @ApiProperty({ description: 'The version of the Seller terms to accept.' }) versionNo!: number;
  @ApiProperty(INSTANT) askedAt!: string;
  @ApiProperty({
    ...INSTANT,
    description: 'The first moment after the last day to accept, in `timeZone`.',
  })
  dueAt!: string;
  @ApiProperty({ description: 'IANA zone.' }) timeZone!: string;
  @ApiProperty({ description: 'Sales stop at `dueAt`; false: it is only a reminder.' })
  stops!: boolean;
}

export class OwnTermsRequestBody {
  @ApiProperty({
    enum: ['none', 'asked', 'stopped'],
    description: '`stopped`: not accepted in time, so buyers cannot buy from the seller.',
  })
  state!: string;
  @ApiProperty({ type: TermsRequestDetailsBody, nullable: true, description: 'Null when `none`.' })
  request!: TermsRequestDetailsBody | null;
}

export class AcceptedTermsBody {
  @ApiProperty() versionNo!: number;
  @ApiProperty(INSTANT) at!: string;
}

export class SellerTermsRequestBody extends TermsRequestDetailsBody {
  @ApiProperty({ description: 'The owner was emailed. Sales never stop before that.' })
  told!: boolean;
}

export class SellerTermsBody {
  @ApiProperty({ enum: ['none', 'asked', 'stopped'] }) state!: string;
  @ApiProperty({ type: SellerTermsRequestBody, nullable: true, description: 'Null when `none`.' })
  request!: SellerTermsRequestBody | null;
  @ApiProperty({
    type: AcceptedTermsBody,
    nullable: true,
    description: 'The last request was accepted.',
  })
  accepted!: AcceptedTermsBody | null;
}

export class AcceptTermsRequest {
  @ApiProperty({ description: 'The version of the Seller terms on show.' }) versionNo!: number;
}

export class TermsAcceptedBody {
  @ApiProperty() versionNo!: number;
  @ApiProperty({ ...INSTANT, description: 'When this version was first accepted.' })
  acceptedAt!: string;
}

const detailsOf = ({
  versionNo,
  askedAt,
  dueAt,
  timeZone,
  stops,
}: NonNullable<TermsRequestView['request']>): TermsRequestDetailsBody => ({
  ...{ versionNo, timeZone, stops },
  askedAt: askedAt.toString(),
  dueAt: dueAt.toString(),
});

/** A new version of the Seller terms, for the acting seller (lawyer's answer 10). `no-store`. */
@ApiTags('sellers')
@RoutePopulation('seller')
@ReadsSession()
@Controller('sellers/own-terms-request')
export class OwnTermsRequestController {
  readonly #logger = new Logger('OwnTermsRequestController');

  constructor(
    private readonly read: OwnTermsRequest,
    private readonly accept: AcceptOwnTerms,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Whether I am asked to accept new Seller terms (seller)',
    description:
      'What is asked of the acting seller, until when, and whether its sales stop then or have ' +
      'stopped. Every member may read it. Approved sellers only.',
  })
  @ApiOkResponse({ type: OwnTermsRequestBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'sellers.unavailable' })
  async get(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OwnTermsRequestBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.read.execute(context, {});
    if (!result.ok) throw errorOf(result.error, response);
    const { state, request } = result.value;
    return { state, request: request === null ? null : detailsOf(request) };
  }

  @Post('accept')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Accept the Seller terms on show (seller)',
    description:
      'Records that the Seller Owner accepted this version, which must be the published one, and ' +
      'opens the seller for buying again when it was stopped for this. Accepting twice answers ' +
      'the first acceptance. Needs the protected legal.seller-terms.accept.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: AcceptTermsRequest })
  @ApiOkResponse({ type: TermsAcceptedBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'terms.outdated: a newer version is published (details.currentVersionNo)',
  })
  @ApiUnsupportedMediaTypeResponse({ ...ERROR, description: 'Not application/json' })
  @ApiServiceUnavailableResponse({
    ...ERROR,
    description: 'terms.unavailable or sellers.unavailable',
  })
  async post(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<TermsAcceptedBody> {
    response.setHeader('Cache-Control', 'no-store');
    if (!request.is('application/json')) throw fail(415, 'request.body-unsupported');
    const problems = isRecord(body)
      ? unknownFields(body, ['versionNo'])
      : [{ path: '', code: 'type' }];
    if (problems.length > 0) throw fail(400, 'validation.failed', { fields: problems });
    const { versionNo: shown } = body as { readonly versionNo?: unknown };
    const result = await this.accept.execute(context, { versionNo: shown });
    this.#logger.log({
      msg: 'sellers.accept-own-terms',
      outcome: outcomeOf(result, 'accepted'),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw errorOf(result.error, response);
    const { versionNo, acceptedAt } = result.value;
    return { versionNo, acceptedAt: acceptedAt.toString() };
  }
}

/** The state of a seller's Seller terms on the admin's page of it. `no-store`. */
@ApiTags('sellers')
@RoutePopulation('admin')
@ReadsSession()
@Controller('sellers/admin/:sellerId/seller-terms')
export class SellerTermsController {
  constructor(private readonly read: SellerTermsRead) {}

  @Get()
  @ApiOperation({
    summary: 'Whether a seller has new Seller terms to accept (admin)',
    description:
      'What is asked of the seller, until when, whether its sales have stopped for it, and the ' +
      'last request it accepted. Needs sellers.seller.view.',
  })
  @ApiParam({ name: 'sellerId', description: 'The seller id (UUID).' })
  @ApiOkResponse({ type: SellerTermsBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'file.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'sellers.unavailable' })
  async get(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SellerTermsBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.read.execute(context, { sellerId });
    if (!result.ok) throw errorOf(result.error, response);
    const { state, request, accepted } = result.value;
    return {
      state,
      request: request === null ? null : { ...detailsOf(request), told: request.told },
      accepted:
        accepted === null ? null : { versionNo: accepted.versionNo, at: accepted.at.toString() },
    };
  }
}
