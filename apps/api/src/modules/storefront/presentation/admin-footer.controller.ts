import { Body, Controller, Get, HttpCode, Logger, Post, Put, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import type { FooterAdminView } from '../application/use-cases/view-footer.use-case';
import { PublishStorefrontFooter } from '../application/use-cases/publish-footer.use-case';
import { RestoreStorefrontFooterVersion } from '../application/use-cases/restore-footer-version.use-case';
import { SaveStorefrontFooterDraft } from '../application/use-cases/save-footer-draft.use-case';
import { ViewStorefrontFooter } from '../application/use-cases/view-footer.use-case';
import { closedBody, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const UNAUTHORIZED = { ...ERROR, description: 'access.unauthenticated or session.invalid' };
const FORBIDDEN = { ...ERROR, description: 'access.denied or request.csrf' };
const CONFLICT = {
  ...ERROR,
  description: 'storefront.conflict: another admin saved, published or restored first (reload)',
};

const DOCUMENT_DESCRIPTION =
  '{ trustBar: { shown, items: [≤4 { id, icon, title ≤40, shortTitle ≤22, text ≤100, shown }] }, ' +
  'about: { text ≤200 }, contact: { supportEmail, deliveringTo, socialLinks }, ' +
  'columns: [2-4 { id, title ≤40, links: [1-8 { id, label ≤40, target, shown }] }], ' +
  'bottomBar: { paymentMarks: [visa|mastercard|amex|apple-pay|google-pay], backToTop } }. ' +
  'A target is { kind: site-page, key } | { kind: info-page, key } | { kind: category, id } | ' +
  '{ kind: path, path: "/..." } | { kind: external, url: "https://..." } (no user name, no port). ' +
  'Ids are short codes (a-z, 0-9, -), unique per list (links across the document). Texts are ' +
  'plain one-line text: no markup (`<`, `>`), no control characters.';

export class FooterDraftRequest {
  @ApiProperty({
    description: 'The `version` the screen was loaded from (0 before the first save).',
  })
  expectedVersion!: number;
  @ApiProperty({ type: 'object', additionalProperties: true, description: DOCUMENT_DESCRIPTION })
  document!: Record<string, unknown>;
}

export class FooterPublishRequest {
  @ApiProperty({ description: 'The `version` of the draft the publisher reviewed.' })
  expectedVersion!: number;
}

export class FooterRestoreRequest {
  @ApiProperty({ description: 'The `version` the screen was loaded from.' })
  expectedVersion!: number;
  @ApiProperty({ description: 'A published version from `versions`.' })
  version!: number;
}

export class FooterAdminBody {
  @ApiProperty({ description: 'The newest version (0 before the first save).' }) version!: number;
  @ApiProperty() hasDraftChanges!: boolean;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      '{ document, changedAt, changedBy }: the working copy (the built-in footer before the first save).',
  })
  draft!: Record<string, unknown>;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description:
      '{ version, document, publishedAt }: what buyers see; null while they see the built-in footer.',
  })
  published!: Record<string, unknown> | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: {
      type: 'string',
      enum: ['live', 'page-not-live', 'category-archived', 'unknown'],
    },
    description: 'Each draft link by id: live, or hidden on the site and why.',
  })
  linkStatus!: Record<string, string>;
  @ApiProperty({
    type: [String],
    description: 'Draft text paths holding a blocked word (a warning only).',
  })
  blockedFields!: string[];
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      'Published versions, newest first, at most 30: { version, publishedAt, publishedBy, restoredFrom, changed }.',
  })
  versions!: Record<string, unknown>[];
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'The built-in footer (Reset to default).',
  })
  defaults!: Record<string, unknown>;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      '{ icons, paymentMarks, sitePages: [{ key, path, live }], infoPages: [{ key, path, live }], limits }',
  })
  choices!: Record<string, unknown>;
}

/**
 * The footer of the buyer site, for admins (CMS › Footer, footer management v3). An editor saves
 * the whole document as a draft; buyers see it only after a platform admin publishes it
 * (`storefront.footer.publish`, protected). Thin adapters: each use case does its work behind its
 * gate. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/footer')
export class AdminFooterController {
  readonly #logger = new Logger('AdminFooterController');

  constructor(
    private readonly view: ViewStorefrontFooter,
    private readonly save: SaveStorefrontFooterDraft,
    private readonly publish: PublishStorefrontFooter,
    private readonly restore: RestoreStorefrontFooterVersion,
  ) {}

  private answer(
    msg: string,
    context: CallContext,
    result: Result<FooterAdminView, { readonly code: string } & Record<string, unknown>>,
  ) {
    this.#logger.log({
      msg,
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) throw refusal(result.error, context, this.#logger);
    return result.value;
  }

  @Get()
  @ApiOperation({
    summary: 'The footer: draft, published version, link status and versions (admin)',
    description: 'Needs storefront.footer.read.',
  })
  @ApiOkResponse({ type: FooterAdminBody })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({ ...ERROR, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async one(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.view-footer-route',
      context,
      await this.view.execute(context, undefined),
    );
  }

  @Put('draft')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the footer draft (content editor)',
    description:
      'Needs storefront.footer.edit. Saves the whole document; buyers see nothing until it is ' +
      'published. The same document again changes nothing. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: FooterAdminBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async putDraft(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'document']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.save-footer-draft-route',
      context,
      await this.save.execute(context, body),
    );
  }

  @Post('publish')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Publish the footer draft (platform admin)',
    description:
      'Needs storefront.footer.publish (protected). Buyers see the draft from now on; the version ' +
      'they saw stays in the history. Its texts go to Content › Translations (page.footer.*). Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: FooterAdminBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiConflictResponse({
    ...ERROR,
    description: 'storefront.conflict or storefront.nothing-to-publish',
  })
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async publishDraft(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.publish-footer-route',
      context,
      await this.publish.execute(context, body),
    );
  }

  @Post('restore')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Copy an earlier published footer version into the draft (platform admin)',
    description: 'Needs storefront.footer.publish (protected). Publish it afterwards. Audited.',
  })
  @ApiHeader(CSRF)
  @ApiOkResponse({ type: FooterAdminBody })
  @ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ ...ERROR, description: 'storefront.version-not-found' })
  @ApiConflictResponse(CONFLICT)
  @ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' })
  async restoreVersion(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'version']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.restore-footer-version-route',
      context,
      await this.restore.execute(context, body),
    );
  }
}
