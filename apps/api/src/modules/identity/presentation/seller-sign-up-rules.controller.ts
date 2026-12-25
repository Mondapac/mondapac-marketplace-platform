import { Controller, Get, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { RoutePopulation } from '../../../platform/call-context/route-population.decorator';
import { ViewSellerSignUp } from '../application/use-cases/view-seller-sign-up.use-case';
import { PasswordRulesBody } from './customer-password-rules.controller';

/** What a seller sign-up page shows: open or closed, and the rules of its form. */
export class SellerSignUpBody {
  @ApiProperty({
    description:
      'Whether a new seller account can be created in the Market now. False: POST ' +
      'identity/seller/sign-up answers seller-sign-up.closed; sign-in is not affected.',
  })
  open!: boolean;

  @ApiProperty({ type: PasswordRulesBody })
  password!: PasswordRulesBody;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The scheme of the Market's business number, or null when it has none",
    example: 'abn',
  })
  businessIdentifierScheme!: string | null;
}

/**
 * The public read behind the seller sign-up pages (seller sign-up journey PR 0.4). It is a
 * controller of its own because a safe GET does not need the strict per-origin limit of the
 * sign-up routes. No session is read and the answer holds nothing about an account.
 */
@ApiTags('identity')
@RoutePopulation('seller')
@Controller('identity/seller/sign-up')
export class SellerSignUpRulesController {
  constructor(private readonly view: ViewSellerSignUp) {}

  @Get()
  @ApiOperation({
    summary: 'Whether the Market takes new sellers, and the sign-up rules (public)',
    description: 'No session needed. The same switch and numbers seller sign-up checks.',
  })
  @ApiOkResponse({ type: SellerSignUpBody })
  async rules(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SellerSignUpBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, {});
    // The use case cannot fail: its error type is never.
    if (!result.ok) throw new Error('identity.view-seller-sign-up cannot fail');
    return result.value;
  }
}
