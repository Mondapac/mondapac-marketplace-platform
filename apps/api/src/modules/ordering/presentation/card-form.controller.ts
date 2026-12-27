import { Controller, Get, Logger, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import { ViewCardForm } from '../application/use-cases/view-card-form.use-case';
import { refusal } from './http-answers';

export class CardFormBody {
  @ApiProperty({
    enum: ['ready', 'unknown', 'off'],
    description:
      '`unknown`: this server has no keys for the browser, the storefront may use its own. `off`: ' +
      'no card can be taken now.',
  })
  state!: string;

  @ApiProperty({ type: String, nullable: true, example: 'pk_test_…' })
  publishableKey!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'pmc_…' })
  paymentMethodConfiguration!: string | null;
}

/**
 * The keys the card fields of the checkout page are made with. They are public: Stripe's script in the
 * buyer's browser sends them. The secret key is never in this answer.
 */
@ApiTags('ordering')
@RoutePopulation('customer')
@RateLimit('default')
@Controller('checkout/card-form')
export class CardFormController {
  readonly #logger = new Logger('CardFormController');

  constructor(private readonly form: ViewCardForm) {}

  @Get()
  @ApiOperation({ summary: "The public keys of the checkout page's card fields" })
  @ApiOkResponse({ type: CardFormBody })
  async view(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CardFormBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.form.execute(context, {});
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    const form = result.value;
    return form.state === 'ready'
      ? {
          state: form.state,
          publishableKey: form.publishableKey,
          paymentMethodConfiguration: form.paymentMethodConfiguration,
        }
      : { state: form.state, publishableKey: null, paymentMethodConfiguration: null };
  }
}
