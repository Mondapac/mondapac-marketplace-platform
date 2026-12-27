import { Body, Controller, Get, HttpCode, Logger, Param, Put, Req, Res } from '@nestjs/common';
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
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { ChangeAutomaticMailTimes } from '../application/use-cases/change-automatic-mail-times.use-case';
import { SwitchAutomaticMail } from '../application/use-cases/switch-automatic-mail.use-case';
import { ViewAutomaticMails } from '../application/use-cases/view-automatic-mails.use-case';
import { AUTOMATIC_MAILS } from '../domain/automatic-mail';
import {
  automaticMailsBody,
  AutomaticMailsBody,
  AutomaticMailSwitchBody,
  automaticMailTimesBody,
  AutomaticMailTimesBody,
  ChangeAutomaticMailTimesRequest,
  SwitchAutomaticMailRequest,
} from './automatic-mail.dto';
import { closedBody, refusal } from './http-answers';

const ERROR = { type: Object };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };

/** The automatic emails to customers, for admins (marketing plan PR 5.4). */
@ApiTags('notifications')
@RoutePopulation('admin')
@ReadsSession()
@Controller('notifications/admin/automatic-emails')
export class AdminAutomaticMailsController {
  readonly #logger = new Logger('AdminAutomaticMailsController');

  constructor(
    private readonly view: ViewAutomaticMails,
    private readonly change: SwitchAutomaticMail,
    private readonly changeTimes: ChangeAutomaticMailTimes,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The automatic emails, their switches and what became of them (admin)',
    description:
      'Needs notifications.automatic-mail.view. Numbers only, never who was sent an email.',
  })
  @ApiOkResponse({ type: AutomaticMailsBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AutomaticMailsBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.view.execute(context, {});
    this.log('view-automatic-emails-route', context, result.ok ? 'read' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return automaticMailsBody(result.value);
  }

  @Put(':message')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Switch an automatic email on or off (admin)',
    description:
      'Needs notifications.automatic-mail.manage (protected). Audited. Switching on needs the ' +
      'two-step code notifications.automatic-mail.switch-on, for the subject ' +
      '"<message>:<expectedVersion>"; switching off needs none. The state it has changes nothing.',
  })
  @ApiHeader({
    name: CSRF_HEADER,
    required: true,
    description: 'The CSRF token of the session',
  })
  @ApiParam({ name: 'message', enum: AUTOMATIC_MAILS })
  @ApiBody({ type: SwitchAutomaticMailRequest })
  @ApiOkResponse({ type: AutomaticMailSwitchBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf, second-factor.required or enrolment-required',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'notifications.automatic-mail-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'notifications.conflict: another admin switched it first (details.lastChanged)',
  })
  async put(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('message') message: string,
    @Body() requestBody: unknown,
  ): Promise<AutomaticMailSwitchBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, ['isOn', 'expectedVersion']);
    if (invalid !== null) throw invalid;
    const { isOn, expectedVersion } = requestBody as Record<string, unknown>;
    const result = await this.change.execute(context, { message, isOn, expectedVersion });
    this.log('switch-automatic-email-route', context, result.ok ? 'set' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { isOn: result.value.isOn, version: result.value.version };
  }

  @Put(':message/times')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set when an automatic email goes out (admin)',
    description:
      'Needs notifications.automatic-mail.manage (protected) and the two-step code ' +
      'notifications.automatic-mail.change-times for the subject ' +
      '"<message>:<startHours>:<stopHours, or ->:<expectedVersion>". Audited with the times before ' +
      'and after. In force from the next run, only for customers whose moment is still to come by ' +
      'the old and by the new times: nobody of the past is emailed, and nobody twice. The times it ' +
      'has change nothing.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiParam({ name: 'message', enum: AUTOMATIC_MAILS })
  @ApiBody({ type: ChangeAutomaticMailTimesRequest })
  @ApiOkResponse({ type: AutomaticMailTimesBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({
    ...ERROR,
    description: 'access.denied, request.csrf, second-factor.required or enrolment-required',
  })
  @ApiNotFoundResponse({ ...ERROR, description: 'notifications.automatic-mail-not-found' })
  @ApiConflictResponse({
    ...ERROR,
    description: 'notifications.conflict: another admin changed them first (details.lastChanged)',
  })
  async putTimes(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('message') message: string,
    @Body() requestBody: unknown,
  ): Promise<AutomaticMailTimesBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, requestBody, [
      'startHours',
      'stopHours',
      'reason',
      'expectedVersion',
    ]);
    if (invalid !== null) throw invalid;
    const { startHours, stopHours, reason, expectedVersion } = requestBody as Record<
      string,
      unknown
    >;
    const result = await this.changeTimes.execute(context, {
      message,
      startHours,
      stopHours,
      reason,
      expectedVersion,
    });
    this.log('change-automatic-email-times-route', context, result.ok ? 'set' : result.error.code);
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return automaticMailTimesBody(result.value);
  }

  private log(route: string, context: CallContext, outcome: string): void {
    this.#logger.log({
      msg: `notifications.${route}`,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
