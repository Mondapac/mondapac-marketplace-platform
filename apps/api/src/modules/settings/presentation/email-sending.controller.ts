import { Body, Controller, Get, Header, HttpCode, Logger, Put, Req } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { RequiresStepUp } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ChangeMailSending } from '../application/use-cases/change-mail-sending.use-case';
import { ViewMailSending } from '../application/use-cases/view-mail-sending.use-case';
import { SETTINGS_MAIL_SENDING_STEP_UP } from '../contracts/step-up';
import { closedBody, refusal } from './http-answers';
import {
  ChangeOfferReviewRequest,
  EmailSendingBody,
  emailSendingBody,
  SettingsChangeListBody,
  settingsChangeListBody,
} from './settings.dto';

const ERROR = { type: Object };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };

/** Settings > Email sending: the switch that sends the Market's email through Amazon SES. */
@ApiTags('settings')
@RoutePopulation('admin')
@ReadsSession()
@Controller('settings/admin/email-sending')
export class AdminEmailSendingController {
  readonly #logger = new Logger('AdminEmailSendingController');

  constructor(
    private readonly view: ViewMailSending,
    private readonly change: ChangeMailSending,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Whether email goes out through Amazon SES (admin)',
    description:
      'Needs settings.connections.view. The switch of the Market and what it still waits for. The ' +
      'access key is on the Connections page; it is never answered.',
  })
  @ApiOkResponse({ type: EmailSendingBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async get(@Call() context: CallContext): Promise<EmailSendingBody> {
    const result = await this.view.execute(context, {});
    this.#log('settings.view-mail-sending-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return emailSendingBody(result.value);
  }

  @Put()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequiresStepUp(SETTINGS_MAIL_SENDING_STEP_UP)
  @ApiOperation({
    summary: 'Start or stop sending email through Amazon SES (admin)',
    description:
      'Needs settings.connections.manage (protected); refused in an acting-as session. Every change ' +
      'needs a fresh two-step proof (`POST identity/admin/step-up/verify` for ' +
      'settings.mail-sending.change; without it 403 second-factor.required). `changes` holds the ' +
      'setting mail-sending-ses with the version the admin saw. On is refused with ' +
      'settings.mail-sending-not-ready (details.missing) while something is missing. On this server at ' +
      'once, on the others within 15 seconds; mail that waits goes the new way. While it is on, mail ' +
      'that Amazon SES cannot take is never sent another way. Audited and, where reviewed, opens a ' +
      'review request.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ type: ChangeOfferReviewRequest })
  @ApiOkResponse({ type: SettingsChangeListBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf or second-factor.required',
  })
  @ApiConflictResponse({
    ...ERROR,
    description: 'settings.conflict or settings.mail-sending-not-ready (details.missing)',
  })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
  ): Promise<SettingsChangeListBody> {
    const invalid = closedBody(request, body, ['changes', 'note']);
    if (invalid !== null) throw invalid;
    const { changes, note } = body as { changes?: unknown; note?: unknown };
    const result = await this.change.execute(context, { changes, note });
    this.#log('settings.change-mail-sending-route', context, result.ok ? 'set' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return settingsChangeListBody(result.value);
  }

  #log(msg: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
