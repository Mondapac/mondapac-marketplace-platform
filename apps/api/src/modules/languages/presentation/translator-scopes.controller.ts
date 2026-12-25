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
import { ListTranslatorScopes } from '../application/use-cases/list-translator-scopes.use-case';
import { RemoveTranslatorScope } from '../application/use-cases/remove-translator-scope.use-case';
import { SetTranslatorScope } from '../application/use-cases/set-translator-scope.use-case';
import { closedBody, refusal } from './http-answers';
import {
  RemoveTranslatorScopeRequest,
  SetTranslatorScopeRequest,
  TranslatorScopeBody,
  translatorScopeBody,
  TranslatorScopeRemovedBody,
  TranslatorScopesBody,
} from './panel-languages.dto';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const ACCOUNT = { name: 'accountId', description: 'The account of the translator' };
const UNAUTHENTICATED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const INVALID = { ...ERROR, description: 'validation.failed (details.fields)' };
const CONFLICT = {
  ...ERROR,
  description: 'languages.conflict (a stale expectedVersion: reload) or languages.own-scope',
};

/**
 * Which languages and surfaces a translator's account may work on (ADR-0068). A scope gives no
 * permission: it limits an account that holds the translation permissions, in every use case that
 * shows or writes a translation. Admin only; changes are refused in an acting-as session.
 */
@ApiTags('languages')
@RoutePopulation('admin')
@ReadsSession()
@Controller('languages/admin/translator-scopes')
export class AdminTranslatorScopesController {
  readonly #logger = new Logger('AdminTranslatorScopesController');

  constructor(
    private readonly list: ListTranslatorScopes,
    private readonly set: SetTranslatorScope,
    private readonly remove: RemoveTranslatorScope,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The accounts limited to some languages and surfaces (admin)',
    description: 'Needs the protected languages.language.manage.',
  })
  @ApiOkResponse({ type: TranslatorScopesBody })
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  async scopes(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TranslatorScopesBody> {
    response.setHeader('Cache-Control', 'no-store');
    const result = await this.list.execute(context, {});
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return { scopes: result.value.map(translatorScopeBody) };
  }

  @Post(':accountId')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Limit an account to languages and surfaces (admin)',
    description:
      'Needs the protected languages.language.manage; refused in an acting-as session and for ' +
      "the admin's own account (409 languages.own-scope). Replaces the scope as a whole. Audited.",
  })
  @ApiHeader(CSRF)
  @ApiParam(ACCOUNT)
  @ApiBody({ type: SetTranslatorScopeRequest })
  @ApiOkResponse({ type: TranslatorScopeBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiConflictResponse(CONFLICT)
  async setScope(
    @Call() context: CallContext,
    @Param('accountId') accountId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<TranslatorScopeBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['languages', 'surfaces', 'expectedVersion']);
    if (invalid !== null) throw invalid;
    const { languages, surfaces, expectedVersion } = body as Record<string, unknown>;
    const result = await this.set.execute(context, {
      accountId,
      languages,
      surfaces,
      expectedVersion,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return translatorScopeBody(result.value);
  }

  @Post(':accountId/remove')
  @HttpCode(200)
  @ApiOperation({
    summary: "Take an account's scope away (admin)",
    description:
      'Needs the protected languages.language.manage; refused in an acting-as session and for ' +
      "the admin's own account. An account that may not see the Market's languages can then " +
      'translate nothing. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiParam(ACCOUNT)
  @ApiBody({ type: RemoveTranslatorScopeRequest })
  @ApiOkResponse({ type: TranslatorScopeRemovedBody })
  @ApiBadRequestResponse(INVALID)
  @ApiUnauthorizedResponse(UNAUTHENTICATED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ ...ERROR, description: 'languages.scope-not-found' })
  @ApiConflictResponse(CONFLICT)
  async removeScope(
    @Call() context: CallContext,
    @Param('accountId') accountId: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<TranslatorScopeRemovedBody> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion']);
    if (invalid !== null) throw invalid;
    const { expectedVersion } = body as Record<string, unknown>;
    const result = await this.remove.execute(context, { accountId, expectedVersion });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }
}
