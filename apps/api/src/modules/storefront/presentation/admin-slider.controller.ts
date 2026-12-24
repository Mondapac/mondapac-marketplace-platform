import {
  applyDecorators,
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiProperty,
  ApiQuery,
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
import { ArchiveStorefrontSlider } from '../application/use-cases/archive-slider.use-case';
import { CreateStorefrontSlider } from '../application/use-cases/create-slider.use-case';
import { ListStorefrontSlideChoices } from '../application/use-cases/list-slide-choices.use-case';
import { ListStorefrontSliders } from '../application/use-cases/list-sliders.use-case';
import { ListStorefrontSliderPage } from '../application/use-cases/list-slider-page.use-case';
import { CountStorefrontSliders } from '../application/use-cases/count-sliders.use-case';
import { ExportStorefrontSliders } from '../application/use-cases/export-sliders.use-case';
import { ViewStorefrontSliderSchedule } from '../application/use-cases/view-slider-schedule.use-case';
import { writeChunks } from '../../../platform/list-export';
import { PauseStorefrontSlider } from '../application/use-cases/pause-slider.use-case';
import { PublishStorefrontSlider } from '../application/use-cases/publish-slider.use-case';
import { RenameStorefrontSlider } from '../application/use-cases/rename-slider.use-case';
import { RestoreStorefrontSliderVersion } from '../application/use-cases/restore-slider-version.use-case';
import { ResumeStorefrontSlider } from '../application/use-cases/resume-slider.use-case';
import { SaveStorefrontSliderDraft } from '../application/use-cases/save-slider-draft.use-case';
import { SubmitStorefrontSlider } from '../application/use-cases/submit-slider.use-case';
import { TurnStorefrontSlideOff } from '../application/use-cases/turn-slide-off.use-case';
import { TurnStorefrontSlideOn } from '../application/use-cases/turn-slide-on.use-case';
import { ViewStorefrontSlider } from '../application/use-cases/view-slider.use-case';
import { closedBody, refusal } from './http-answers';

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const ERROR = { type: Object };
const NOT_FOUND = 'storefront.slider-not-found';
const SLIDE_NOT_FOUND = `${NOT_FOUND} or storefront.slider-slide-not-found (not published)`;
const CONFLICT = 'storefront.conflict: another admin changed the slider first (reload)';
const INCOMPLETE = 'storefront.slider-incomplete (details.fields names each place and why)';

/** What every route answers besides its result: who may call it and which slider it names. */
const Refusals = (options: {
  readonly write: boolean;
  readonly notFound?: string;
  readonly conflict?: string;
  readonly body?: boolean;
}) =>
  applyDecorators(
    ApiUnauthorizedResponse({
      ...ERROR,
      description: 'access.unauthenticated or session.invalid',
    }),
    ApiForbiddenResponse({
      ...ERROR,
      description: options.write ? 'access.denied or request.csrf' : 'access.denied',
    }),
    ApiServiceUnavailableResponse({ ...ERROR, description: 'access.unavailable' }),
    ...(options.write ? [ApiHeader(CSRF)] : []),
    ...(options.notFound ? [ApiNotFoundResponse({ ...ERROR, description: options.notFound })] : []),
    ...(options.conflict ? [ApiConflictResponse({ ...ERROR, description: options.conflict })] : []),
    ...(options.body
      ? [ApiBadRequestResponse({ ...ERROR, description: 'validation.failed (details.fields)' })]
      : []),
  );

const DOCUMENT_DESCRIPTION =
  '{ view: hero | peek | cards, display: { height: low | medium | high (peek: low | medium), ' +
  'indicator: dots | titles | counter, autoplay: off | desktop | everywhere (peek, cards: off), ' +
  'seconds: 5-10, cardsPerView: 2-6, cardShape: portrait | square | landscape | round, title ≤60 ' +
  '| null, seeAll: target | null }, fallbackSlideId | null, slides: [≤30] }. ' +
  'A slide is { id (UUID, never reused), style: beside | over | picture-only, textSide: start | ' +
  'center | end, background: plain | soft | brand | dark, picture: { ref, alt ≤160 | null, ' +
  'focus: { x 0-100, y 0-100 } (percent from the top left; what stays in view), phone: { ref ' +
  '(a library picture with its tall size), focus } | null, ' +
  'languages: [≤10 { language, ref, alt | null }] } | null, label ≤40, headline ≤60, text ≤160, ' +
  'buttonLabel ≤24 (each | null), target | null, when: { kind: always } | { kind: dates, startsAt ' +
  '| null, endsAt | null } | { kind: weekly, days: [1-7] (1 Monday), from HH:MM, to HH:MM (before ' +
  'from: past midnight; Market time), startsAt | null, endsAt | null } | { kind: offer, offer, ' +
  'showLine }, show: { device: all | phone | desktop, categories: [≤20 ids], sellers: [≤20 ids] } ' +
  '(a slide with categories or sellers is shown only on those category pages, with the ones below, ' +
  'or store pages), sponsored }. A target is { kind: site-page | info-page, key } | ' +
  '{ kind: landing-page | category | product | seller | brand, id }. Every key is required. ' +
  'The JSON is at most 64 KiB.';

export class SliderCreateRequest {
  @ApiProperty({ description: 'For admins only, 1-80 characters.' }) name!: string;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      '{ kind: empty } | { kind: copy, sliderId } | { kind: file, document }: a slider file ' +
      "(another Market's copy) is checked like a draft; its slides get new ids and pictures " +
      'this Market does not have are left out. `{ kind: tiles, tiles }`: the config of a Tiles module ' +
      'of a page (Convert to slider) becomes a Cards slider, one card per tile.',
  })
  start!: Record<string, unknown>;
}

export class SliderDraftRequest {
  @ApiProperty({ description: 'The `version` the screen was loaded from.' })
  expectedVersion!: number;
  @ApiProperty({ type: 'object', additionalProperties: true, description: DOCUMENT_DESCRIPTION })
  document!: Record<string, unknown>;
}

export class SliderVersionRequest {
  @ApiProperty({ description: 'The `version` the admin looked at.' }) expectedVersion!: number;
}

export class SliderRestoreRequest extends SliderVersionRequest {
  @ApiProperty({ description: 'A published version from `versions`.' }) version!: number;
}

export class SliderNameRequest {
  @ApiProperty({ description: 'For admins only, 1-80 characters.' }) name!: string;
}

export class SliderListBody {
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      '{ id, name, view, status (draft, published, changed, paused), version, publishedVersion, ' +
      'submitted, slides: { total, live }, warnings (how many), updatedAt, updatedBy: ' +
      '{ displayName } }, by name, at ' +
      'most 100.',
  })
  items!: Record<string, unknown>[];
  @ApiProperty({ type: 'object', additionalProperties: true, description: '{ sliders: 100 }' })
  limits!: Record<string, unknown>;
}

export class SliderBody {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['draft', 'published', 'changed', 'paused'] }) status!: string;
  @ApiProperty({ description: 'The newest version.' }) version!: number;
  @ApiProperty() hasDraftChanges!: boolean;
  @ApiProperty({ type: String, nullable: true, description: 'Since when it is paused.' })
  pausedAt!: string | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: '{ at, by: { displayName } } while the draft waits for approval.',
  })
  submitted!: Record<string, unknown> | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: '{ document, changedAt, changedBy: { displayName } }: the working copy.',
  })
  draft!: Record<string, unknown>;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: '{ version, document, publishedAt }: what buyers see; null before a publish.',
  })
  published!: Record<string, unknown> | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'object' },
    description:
      'Every slide of the draft and of the published version, by id: { on, link (live, ' +
      'page-not-live, category-hidden, product-not-live, seller-not-live, brand-not-live, unknown; ' +
      'null: no target), site (live, standby, scheduled, ended, off, link-problem, unknown; null: ' +
      'not published) }.',
  })
  slides!: Record<string, unknown>;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Whether the draft's See all link (peek, cards) opens now, as a slide link; null: none.",
  })
  seeAllLink!: string | null;
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      '{ path, code }: what the draft lacks before it can be published (cards: slides too-few ' +
      'under 3).',
  })
  missing!: Record<string, unknown>[];
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      'What the published slider needs an admin for now: { code: no-live-slide } | { code: ' +
      'link-broken, slideId } | { code: ending-soon, slideId, endsAt } | { code: no-phone-picture, ' +
      'slideId }. Empty for a draft or a paused slider.',
  })
  warnings!: Record<string, unknown>[];
  @ApiProperty({
    type: [String],
    description: 'Draft text paths holding a blocked word (a warning only).',
  })
  blockedFields!: string[];
  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      'Published versions, newest first, at most 30: { version, publishedAt, publishedBy: ' +
      '{ displayName }, restoredFrom, changes: { added, removed, changed, reordered, display } }.',
  })
  versions!: Record<string, unknown>[];
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      '{ views, heights, cardShapes, indicators, autoplay, styles, textSides, backgrounds, ' +
      'targetKinds, limits }',
  })
  choices!: Record<string, unknown>;
}

/**
 * The sliders of the buyer site, for admins (CMS › Sliders, design v5). An editor saves the whole
 * document of a slider as a draft; buyers see it only after a platform admin publishes it
 * (`storefront.slide.publish`, protected). A pause and a slide's switch act at once. Thin
 * adapters: each use case does its work behind its gate. Every answer is `Cache-Control: no-store`.
 */
@ApiTags('storefront')
@RoutePopulation('admin')
@ReadsSession()
@Controller('storefront/admin/sliders')
export class AdminSliderController {
  readonly #logger = new Logger('AdminSliderController');

  constructor(
    private readonly list: ListStorefrontSliders,
    private readonly choices: ListStorefrontSlideChoices,
    private readonly create: CreateStorefrontSlider,
    private readonly view: ViewStorefrontSlider,
    private readonly save: SaveStorefrontSliderDraft,
    private readonly rename: RenameStorefrontSlider,
    private readonly submit: SubmitStorefrontSlider,
    private readonly publish: PublishStorefrontSlider,
    private readonly restore: RestoreStorefrontSliderVersion,
    private readonly pause: PauseStorefrontSlider,
    private readonly resume: ResumeStorefrontSlider,
    private readonly slideOff: TurnStorefrontSlideOff,
    private readonly slideOn: TurnStorefrontSlideOn,
    private readonly archive: ArchiveStorefrontSlider,
    private readonly page: ListStorefrontSliderPage,
    private readonly counting: CountStorefrontSliders,
    private readonly exportList: ExportStorefrontSliders,
    private readonly schedule: ViewStorefrontSliderSchedule,
  ) {}

  private answer<T>(
    msg: string,
    context: CallContext,
    result: Result<T, { readonly code: string } & Record<string, unknown>>,
  ): T {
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
    summary: 'The sliders of the Market (admin)',
    description:
      'Needs storefront.slide.read. `slides.live` counts the slides that are shown wherever ' +
      'the slider is placed.',
  })
  @ApiOkResponse({ type: SliderListBody })
  @Refusals({ write: false })
  async index(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.list-sliders-route',
      context,
      await this.list.execute(context, undefined),
    );
  }

  @Get('list')
  @ApiOperation({
    summary: 'One view and page of the sliders (admin super list)',
    description:
      'Needs storefront.slide.read. `view` all | live | needs-attention | draft | paused; `q` searches ' +
      'the names and every word of the slides (≤120); `kind` hero | peek | cards; `used` used | unused ' +
      '(a published page shows it); `changes` yes (published, with unpublished changes); `sort` updated ' +
      '| name | live | next, `direction`, `page`, `pageSize` (≤100), `paging` pages | prev-next. ' +
      '`nextChange` is the next start or end of a slide by its own times within 30 days.',
  })
  @ApiQuery({ name: 'view', required: false })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'kind', required: false })
  @ApiQuery({ name: 'used', required: false })
  @ApiQuery({ name: 'changes', required: false })
  @ApiQuery({ name: 'sort', required: false })
  @ApiQuery({ name: 'direction', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiQuery({ name: 'paging', required: false })
  @ApiOkResponse({ description: '{ items, total, page, pageSize, paging, hasNext, view }' })
  @Refusals({ write: false, body: true })
  async listPage(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.list-slider-page-route',
      context,
      await this.page.execute(context, { query: request.query }),
    );
  }

  @Get('counts')
  @ApiOperation({
    summary: 'How many sliders each view of the list holds (admin)',
    description:
      'Needs storefront.slide.read. Takes the search and filters of the list (`q`, `kind`, `used`, `changes`).',
  })
  @ApiOkResponse({ description: '{ counts: { all, live, needs-attention, draft, paused } }' })
  @Refusals({ write: false, body: true })
  async counts(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const counts = this.answer(
      'storefront.count-sliders-route',
      context,
      await this.counting.execute(context, { query: request.query }),
    );
    return { counts };
  }

  @Get('slide-choices')
  @ApiOperation({
    summary: 'Every slide of the sliders by name, for a picker (admin)',
    description:
      'Needs storefront.slide.read. The slides of the working copies; `words` is what an admin ' +
      'knows the slide by, null for a picture without a description.',
  })
  @ApiOkResponse({ description: '{ items: [{ sliderId, sliderName, slideId, position, words }] }' })
  @Refusals({ write: false })
  async slideChoices(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return {
      items: this.answer(
        'storefront.list-slide-choices-route',
        context,
        await this.choices.execute(context, undefined),
      ),
    };
  }

  @Get('schedule')
  @ApiOperation({
    summary: 'The published sliders by time over the next 30 days (admin Schedule page)',
    description:
      'Needs storefront.slide.read. From the start of today in the Market zone: each slide with the ' +
      'spans it is on by its own times (an offer slide has none: its offer decides), and the gaps ' +
      'where only the fallback, or nothing, shows.',
  })
  @ApiOkResponse({
    description:
      '{ from, to, timeZone, days, sliders: [{ id, name, view, paused, onPage, hasFallback, slides, gaps }] }',
  })
  @Refusals({ write: false })
  async scheduleView(@Call() context: CallContext, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.view-slider-schedule-route',
      context,
      await this.schedule.execute(context, undefined),
    );
  }

  @Get('export')
  @ApiOperation({
    summary: 'The sliders list as a CSV or XLSX file (admin)',
    description:
      'Needs storefront.slide.read. `format` csv (default) or xlsx; `columns` chooses from slides, page, next, ' +
      'updated (comma-separated; none given: all of them); id, name, view, status and warnings are always there. The sliders ' +
      'are `ids` (comma-separated, at most 200) or the view, filters and sort of the list.',
  })
  @ApiQuery({ name: 'format', required: false })
  @ApiQuery({ name: 'columns', required: false })
  @ApiQuery({ name: 'ids', required: false })
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'sliders-<date>.csv or sliders-<date>.xlsx, as an attachment' })
  @Refusals({ write: false, body: true, notFound: NOT_FOUND })
  async download(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.exportList.execute(context, { query: request.query });
    this.#logger.log({
      msg: 'storefront.export-sliders-route',
      outcome: result.ok ? 'ok' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (!result.ok) {
      const error = refusal(result.error, context, this.#logger);
      response
        .status(error.getStatus())
        .setHeader('Cache-Control', 'no-store')
        .json(error.getResponse());
      return;
    }
    const { filename, contentType, chunks } = result.value;
    response.status(200);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      await writeChunks(response, chunks);
    } catch {
      this.#logger.warn({
        msg: 'storefront.export-sliders-route',
        code: 'stream-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      response.destroy();
    }
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({
    summary: 'Add a slider (content editor)',
    description:
      "Needs storefront.slide.edit. Empty, a copy of another slider's working copy whose " +
      'slides get new ids, or a Cards slider made from the tiles of a page (a link that is not a ' +
      'page of this site leaves its card without a link). A draft until it is published. Audited.',
  })
  @ApiCreatedResponse({ type: SliderBody })
  @Refusals({
    write: true,
    notFound: `${NOT_FOUND} (the copied one)`,
    conflict:
      'storefront.sliders-full (100 sliders) or storefront.conflict (another admin added one now)',
    body: true,
  })
  async add(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: SliderCreateRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['name', 'start']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.create-slider-route',
      context,
      await this.create.execute(context, body),
    );
  }

  @Get(':id')
  @ApiOperation({
    summary: 'One slider: draft, published version, every slide now and versions (admin)',
    description: 'Needs storefront.slide.read.',
  })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: SliderBody })
  @Refusals({ write: false, notFound: NOT_FOUND })
  async one(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.view-slider-route',
      context,
      await this.view.execute(context, { id }),
    );
  }

  @Put(':id/draft')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Save the draft of a slider (content editor)',
    description:
      'Needs storefront.slide.edit. Saves the whole document; buyers see nothing until it ' +
      'is published. The same document again changes nothing. Audited.',
  })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: SliderBody })
  @Refusals({
    write: true,
    notFound: NOT_FOUND,
    conflict: `${CONFLICT}, or storefront.slider-version-limit (500 versions; copy the slider)`,
    body: true,
  })
  async putDraft(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: SliderDraftRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'document']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.save-slider-draft-route',
      context,
      await this.save.execute(context, { id, body }),
    );
  }

  @Put(':id/name')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Rename a slider (content editor)',
    description: 'Needs storefront.slide.edit. Buyers never see the name. Audited.',
  })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: SliderBody })
  @Refusals({ write: true, notFound: NOT_FOUND, body: true })
  async putName(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: SliderNameRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['name']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.rename-slider-route',
      context,
      await this.rename.execute(context, { id, body }),
    );
  }

  @Post(':id/submit')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Send the draft of a slider for approval (content editor)',
    description: 'Needs storefront.slide.edit. A later save takes the request back. Audited.',
  })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: SliderBody })
  @Refusals({
    write: true,
    notFound: NOT_FOUND,
    conflict: `${CONFLICT}, storefront.nothing-to-publish, or ${INCOMPLETE}`,
    body: true,
  })
  async submitDraft(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: SliderVersionRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.submit-slider-route',
      context,
      await this.submit.execute(context, { id, body }),
    );
  }

  @Post(':id/publish')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Publish the draft of a slider (platform admin)',
    description:
      'Needs storefront.slide.publish (protected). Refused while something lacks, while a text names a certification, while a ' +
      'slide that is on and has not ended has a link that is not live, or while more than 8 ' +
      'slides would be shown at one moment. A paused slider stays paused; a slide that is ' +
      'off stays off. Audited.',
  })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: SliderBody })
  @Refusals({
    write: true,
    notFound: NOT_FOUND,
    conflict: `${CONFLICT}, storefront.nothing-to-publish, or ${INCOMPLETE}`,
    body: true,
  })
  async publishDraft(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: SliderVersionRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.publish-slider-route',
      context,
      await this.publish.execute(context, { id, body }),
    );
  }

  @Post(':id/restore')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Copy an earlier published version of a slider into its draft (content editor)',
    description: 'Needs storefront.slide.edit. Publish it afterwards. Audited.',
  })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: SliderBody })
  @Refusals({
    write: true,
    notFound: `${NOT_FOUND} or storefront.version-not-found`,
    conflict: `${CONFLICT}, or storefront.slider-version-limit`,
    body: true,
  })
  async restoreVersion(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: SliderRestoreRequest,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion', 'version']);
    if (invalid !== null) throw invalid;
    return this.answer(
      'storefront.restore-slider-version-route',
      context,
      await this.restore.execute(context, { id, body }),
    );
  }

  @Post(':id/pause')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Pause a slider (admin)',
    description:
      'Needs storefront.slide.pause. No approval: every page stops showing it at once. ' +
      'Resuming needs storefront.slide.publish. Audited.',
  })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: SliderBody })
  @Refusals({ write: true, notFound: NOT_FOUND, conflict: 'storefront.slider-not-published' })
  async pauseSlider(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.pause-slider-route',
      context,
      await this.pause.execute(context, { id }),
    );
  }

  @Post(':id/resume')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Resume a paused slider (platform admin)',
    description:
      'Needs storefront.slide.publish (protected). Its published version is shown again at ' +
      'once. Audited.',
  })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: SliderBody })
  @Refusals({
    write: true,
    notFound: NOT_FOUND,
    conflict: `${CONFLICT}, or ${INCOMPLETE}`,
  })
  async resumeSlider(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.resume-slider-route',
      context,
      await this.resume.execute(context, { id }),
    );
  }

  @Post(':id/slides/:slideId/turn-off')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Turn one slide of a slider off (admin)',
    description:
      'Needs storefront.slide.pause. No approval and no new version: buyers stop seeing the ' +
      'slide at once. Audited.',
  })
  @ApiParam({ name: 'id' })
  @ApiParam({ name: 'slideId' })
  @ApiOkResponse({ type: SliderBody })
  @Refusals({ write: true, notFound: SLIDE_NOT_FOUND })
  async turnOff(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Param('slideId') slideId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.turn-slide-off-route',
      context,
      await this.slideOff.execute(context, { id, slideId }),
    );
  }

  @Post(':id/slides/:slideId/turn-on')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Turn one slide of a slider on again (platform admin)',
    description:
      'Needs storefront.slide.publish (protected). No new version: buyers see the published ' +
      'slide at once. Audited.',
  })
  @ApiParam({ name: 'id' })
  @ApiParam({ name: 'slideId' })
  @ApiOkResponse({ type: SliderBody })
  @Refusals({
    write: true,
    notFound: SLIDE_NOT_FOUND,
    conflict:
      'storefront.slider-slide-link (its link is not live), storefront.slider-too-many-live, storefront.slider-incomplete (a certification claim), or ' +
      'storefront.conflict (another admin published now)',
  })
  async turnOn(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Param('slideId') slideId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.answer(
      'storefront.turn-slide-on-route',
      context,
      await this.slideOn.execute(context, { id, slideId }),
    );
  }

  @Post(':id/archive')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Archive a slider (content editor)',
    description:
      'Needs storefront.slide.edit. It leaves the list and frees its place; its versions ' +
      'are kept. A published slider is paused first. Audited.',
  })
  @ApiParam({ name: 'id' })
  @ApiNoContentResponse({ description: 'Archived.' })
  @Refusals({
    write: true,
    notFound: NOT_FOUND,
    conflict: `${CONFLICT}, or storefront.slider-live (pause it first), or storefront.slider-in-use (a page holds it)`,
    body: true,
  })
  async archiveOne(
    @Call() context: CallContext,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: SliderVersionRequest,
  ): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    const invalid = closedBody(request, body, ['expectedVersion']);
    if (invalid !== null) throw invalid;
    this.answer(
      'storefront.archive-slider-route',
      context,
      await this.archive.execute(context, { id, body }),
    );
  }
}
