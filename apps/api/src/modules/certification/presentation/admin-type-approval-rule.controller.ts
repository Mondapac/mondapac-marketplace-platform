import { Body, Controller, Get, Header, Put, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { TypeApprovalRuleChange } from '../application/use-cases/type-approval-rule-change.use-case';
import { TypeApprovalRuleRead } from '../application/use-cases/type-approval-rule-read.use-case';
import { CertificationErrorBody } from './own-certificate.dto';
import { CSRF, RegistryHttp, STEP_UP_REFUSED, UNAUTHORIZED } from './registry-http';
import { TypeApprovalRuleRequest, TypeApprovalRuleView } from './registry.dto';

const UNAVAILABLE = { type: CertificationErrorBody, description: 'access.unavailable' };

/**
 * The Market's rule "New certificate types need a second admin" (Settings, Team & access, Approval
 * rules). Thin adapters: the permission, the not-acting-as rule and the two-step code are the use
 * cases'.
 */
@ApiTags('certification')
@RoutePopulation('admin')
@Controller('certification/admin/type-approval-rule')
export class AdminTypeApprovalRuleController {
  readonly #http = new RegistryHttp('AdminTypeApprovalRuleController');

  constructor(
    private readonly read: TypeApprovalRuleRead,
    private readonly change: TypeApprovalRuleChange,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Whether a new or reactivated certificate type needs a second admin',
    description: 'Needs certification.type.view. Needed (version 0) until an admin changes it.',
  })
  @ApiOkResponse({ type: TypeApprovalRuleView })
  @ApiUnauthorizedResponse({ type: CertificationErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: CertificationErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  async getRule(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TypeApprovalRuleView> {
    const outcome = this.#http.answer(await this.read.execute(context, {}), response, context);
    return this.#http.settle('certification.type-approval-rule-read', context, outcome);
  }

  @Put()
  @ReadsSession()
  @ApiOperation({
    summary: 'Change whether a certificate type needs a second admin',
    description:
      'Needs certification.type.edit (protected), not in a Login as Seller session, and a ' +
      'two-step code for certification.type-approval-rule.change. Under the version read. Off ' +
      'lets a proposer approve their own new type or reactivation; every other proposal still ' +
      'needs a second admin. A save that changes nothing needs no code.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: TypeApprovalRuleRequest })
  @ApiOkResponse({ type: TypeApprovalRuleView })
  @ApiBadRequestResponse({ type: CertificationErrorBody, description: 'validation.failed' })
  @ApiUnauthorizedResponse({ type: CertificationErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: CertificationErrorBody,
    description: `access.denied, request.csrf, ${STEP_UP_REFUSED}`,
  })
  @ApiConflictResponse({ type: CertificationErrorBody, description: 'conflict.stale' })
  @ApiUnsupportedMediaTypeResponse({
    type: CertificationErrorBody,
    description: 'request.body-unsupported',
  })
  @ApiServiceUnavailableResponse(UNAVAILABLE)
  putRule(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<TypeApprovalRuleView> {
    return this.#http.post(
      'certification.type-approval-rule-change',
      context,
      request,
      response,
      body,
      { required: ['secondAdminRequired', 'version'] },
      (input) =>
        this.change.execute(context, {
          secondAdminRequired: input.secondAdminRequired,
          version: input.version,
        }),
    );
  }
}
