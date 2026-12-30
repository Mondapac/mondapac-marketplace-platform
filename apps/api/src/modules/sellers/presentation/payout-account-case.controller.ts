import { Controller, Get, Param, Res } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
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
import {
  OwnPayoutAccountCase,
  type PayoutAccountCaseView,
} from '../application/use-cases/own-payout-account-case.use-case';
import { PayoutAccountCaseRead } from '../application/use-cases/payout-account-case-read.use-case';
import { errorOf } from './my-file.answer';
import { SellersErrorBody } from './my-file.dto';

const INSTANT = { type: String, format: 'date-time' } as const;
const ERROR = { type: SellersErrorBody } as const;

export class PayoutAccountCaseDetailsBody {
  @ApiProperty({
    ...INSTANT,
    description: 'The first moment after the last day to finish the account, in `timeZone`.',
  })
  dueAt!: string;
  @ApiProperty({ description: 'IANA zone.' }) timeZone!: string;
  @ApiProperty({ description: 'New sales stop at `dueAt`; false: it is only a reminder.' })
  stops!: boolean;
  @ApiProperty({ description: 'The last day has passed, whether or not anything stopped.' })
  pastDue!: boolean;
  @ApiProperty({ ...INSTANT, nullable: true, description: 'When a person began the review.' })
  reviewSince!: string | null;
}

export class OwnPayoutAccountCaseBody {
  @ApiProperty({
    enum: ['none', 'asked', 'checking', 'stopped'],
    description:
      '`checking`: Stripe checks what the seller gave. `stopped`: buyers cannot buy from the seller.',
  })
  state!: string;
  @ApiProperty({
    type: PayoutAccountCaseDetailsBody,
    nullable: true,
    description: 'Null when `none`.',
  })
  details!: PayoutAccountCaseDetailsBody | null;
}

export class SellerPayoutAccountCaseDetailsBody extends PayoutAccountCaseDetailsBody {
  @ApiProperty(INSTANT) openedAt!: string;
  @ApiProperty({ description: 'The owner was emailed. New sales never stop before that.' })
  told!: boolean;
  @ApiProperty({
    ...INSTANT,
    nullable: true,
    description: 'When a person is asked to review the case; null where nothing stops.',
  })
  reviewAt!: string | null;
}

export class SellerPayoutAccountCaseBody {
  @ApiProperty({ enum: ['none', 'asked', 'checking', 'stopped'] }) state!: string;
  @ApiProperty({
    type: SellerPayoutAccountCaseDetailsBody,
    nullable: true,
    description: 'Null when `none`.',
  })
  details!: SellerPayoutAccountCaseDetailsBody | null;
}

const detailsOf = (
  details: NonNullable<PayoutAccountCaseView['details']>,
): PayoutAccountCaseDetailsBody => ({
  dueAt: details.dueAt.toString(),
  timeZone: details.timeZone,
  stops: details.stops,
  pastDue: details.pastDue,
  reviewSince: details.reviewSince?.toString() ?? null,
});

/** What follows from a missing payout account, for the acting seller (lawyer's answer 8). `no-store`. */
@ApiTags('sellers')
@RoutePopulation('seller')
@ReadsSession()
@Controller('sellers/own-payout-account-case')
export class OwnPayoutAccountCaseController {
  constructor(private readonly read: OwnPayoutAccountCase) {}

  @Get()
  @ApiOperation({
    summary: 'Until when I have to finish my payout account (seller)',
    description:
      'Whether the acting seller has paid orders and no payout account, until when to finish it, ' +
      'and whether its new sales stop then or have stopped. Every member may read it. Approved ' +
      'sellers only.',
  })
  @ApiOkResponse({ type: OwnPayoutAccountCaseBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'sellers.unavailable' })
  async get(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OwnPayoutAccountCaseBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.read.execute(context, {});
    if (!result.ok) throw errorOf(result.error, response);
    const { state, details } = result.value;
    return { state, details: details === null ? null : detailsOf(details) };
  }
}

/** The same state on the admin's page of a seller. `no-store`. */
@ApiTags('sellers')
@RoutePopulation('admin')
@ReadsSession()
@Controller('sellers/admin/:sellerId/payout-account-case')
export class PayoutAccountCaseController {
  constructor(private readonly read: PayoutAccountCaseRead) {}

  @Get()
  @ApiOperation({
    summary: 'What follows from a missing payout account of a seller (admin)',
    description:
      'Until when the seller has to finish its payout account, whether its new sales have stopped ' +
      'for it, and when a person reviews the case. No bank or Stripe detail. Needs ' +
      'sellers.seller.view.',
  })
  @ApiParam({ name: 'sellerId', description: 'The seller id (UUID).' })
  @ApiOkResponse({ type: SellerPayoutAccountCaseBody })
  @ApiUnauthorizedResponse({ ...ERROR, description: 'session.invalid' })
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiNotFoundResponse({ ...ERROR, description: 'file.not-found' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'sellers.unavailable' })
  async get(
    @Call() context: CallContext,
    @Param('sellerId') sellerId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SellerPayoutAccountCaseBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.read.execute(context, { sellerId });
    if (!result.ok) throw errorOf(result.error, response);
    const { state, details } = result.value;
    return {
      state,
      details:
        details === null
          ? null
          : {
              ...detailsOf(details),
              openedAt: details.openedAt.toString(),
              told: details.told,
              reviewAt: details.reviewAt?.toString() ?? null,
            },
    };
  }
}
