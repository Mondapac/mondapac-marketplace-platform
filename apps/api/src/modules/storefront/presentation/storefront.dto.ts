import { ApiProperty } from '@nestjs/swagger';
import type { Temporal } from '@mondapac/shared-kernel';
import type { PageSummaryView } from '../application/use-cases/list-pages.use-case';
import type { PageListPage } from '../application/use-cases/list-page-rows.use-case';
import type { CatalogueView } from '../application/use-cases/view-catalogue.use-case';
import type { PageDetailView } from '../application/use-cases/view-page.use-case';
import type { KnownPrograms } from '../application/use-cases/list-plan-programs.use-case';
import type { PublishedAnswer } from '../application/use-cases/view-published-page.use-case';
import type { PendingSettings } from '../domain/page-settings';
import type { Placements } from '../domain/placements';
import { storedLayout, type Layout } from '../domain/layout';

// Bodies of the storefront routes. Module settings are data (plain texts, ids, site paths and
// ready-made image keys); the buyer app renders every text as text.

const instant = (value: Temporal.Instant | null): string | null =>
  value === null ? null : value.toString();

const SLOT_DESCRIPTION =
  'Slots of the template in order: { key, kind: modules | fixed, modules (allowed), min, max, width }.';
const LAYOUT_DESCRIPTION =
  'A section: { id (uuid), preset: one | halves | two-thirds-one-third | one-third-two-thirds | thirds | quarters, width: full | content | narrow, background: none | tint | brand, spacing: compact | normal | roomy, title, seeAll: { path } | null, showOn: all | desktop | phone, onPhones: stack | two-per-row | swipe, shown, columns: [{ modules: [placementId] }] }.';
const PLACEMENTS_DESCRIPTION =
  'Per slot key, the ordered modules: { id, module, enabled, config }. Disabled modules are never served.';

export class PageSummaryBody {
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'null: a system page never changed.',
  })
  id!: string | null;
  @ApiProperty({ enum: ['system', 'dynamic'] }) kind!: string;
  @ApiProperty({ nullable: true, type: String }) systemKey!: string | null;
  @ApiProperty({ nullable: true, type: String }) slug!: string | null;
  @ApiProperty({ description: 'The buyer-site path.' }) path!: string;
  @ApiProperty() templateKey!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ enum: ['full', 'limited', 'locked', 'navigation'] }) editLevel!: string;
  @ApiProperty({
    description:
      'A legal page (terms, privacy, seller terms): an admin who changed its draft may not publish it.',
  })
  legal!: boolean;
  @ApiProperty({ enum: ['default', 'draft', 'scheduled', 'published', 'ended', 'archived'] })
  status!: string;
  @ApiProperty() hasDraft!: boolean;
  @ApiProperty({ nullable: true, type: Number }) publishedVersionNo!: number | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) publishedAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) updatedAt!: string | null;
}

export class PageListBody {
  @ApiProperty({
    type: [PageSummaryBody],
    description: 'System pages first, then dynamic pages, newest first.',
  })
  pages!: PageSummaryBody[];
}

export class PageRowsBody {
  @ApiProperty({ type: [PageSummaryBody] }) items!: PageSummaryBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'Null with prev-next paging.' })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
}

export class PageCountsBody {
  @ApiProperty({
    type: Object,
    description: 'all, draft, scheduled, published, ended, archived and default.',
  })
  counts!: Record<string, number>;
}

export class PageDetailBody extends PageSummaryBody {
  @ApiProperty({ type: Object, description: '{ title?, description?, image?: { ref, alt } }' })
  seo!: object;
  @ApiProperty({
    type: Object,
    nullable: true,
    description: '{ type: category | product | seller, id }',
  })
  linked!: object | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) startsAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) endsAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) archivedRedirect!: string | null;
  @ApiProperty({ type: [Object], description: SLOT_DESCRIPTION }) slots!: object[];
  @ApiProperty({
    type: Object,
    description: `{ versionNo (null: not created yet; what a new draft starts from), placements (each module with its revision), layout (sections and columns per slot; implied one section per module while layoutStored is false; null: the page takes none), layoutStored, layoutRevision, settings (what publishing puts on the page; null: unchanged), updatedAt, editedByYou (the reader changed this draft) }. ${PLACEMENTS_DESCRIPTION} ${LAYOUT_DESCRIPTION}`,
  })
  draft!: object;
  @ApiProperty({
    type: Object,
    nullable: true,
    description: '{ versionNo, placements, layout (stored only; null: one column) }',
  })
  published!: object | null;
  @ApiProperty({
    type: Object,
    nullable: true,
    description:
      '{ maxColumns, widths, maxSections, maxSectionsBySlot, maxModulesPerColumn, maxModules }; null: the page takes no layout.',
  })
  layoutRules!: object | null;
  @ApiProperty({
    type: [Object],
    description:
      'Module texts of the draft with a blocked word: { slot, placementId, module, path }. A warning only; the draft is saved all the same.',
  })
  blockedFields!: object[];
  @ApiProperty({
    type: [Object],
    description:
      'Module texts of the draft that state a price or a percentage, on a page that shows plans: { slot, placementId, module, path }. Such a number does not follow the plan. A warning only.',
  })
  priceFields!: object[];
  @ApiProperty({
    type: [Object],
    description: '{ id, versionNo, state, createdAt, publishedAt }, newest first.',
  })
  versions!: object[];
  @ApiProperty({
    type: Object,
    nullable: true,
    description:
      "The page's active schedule (page editor PR 4.1): { id, state: scheduled | live (published, return waits), publishAt, revertAt, timeZone, publishAtLocal, revertAtLocal (YYYY-MM-DDTHH:mm in timeZone), versionNo (the draft frozen), draftChangedSince (later draft changes are not in it), showcaseIds, createdAt }; null: none.",
  })
  schedule!: object | null;
}

export class CatalogueBody {
  @ApiProperty({ type: [Object], description: '{ key, scope: dynamic | system, linkable, slots }' })
  templates!: object[];
  @ApiProperty({ type: [Object], description: '{ key, fields }: the closed module catalogue.' })
  modules!: object[];
  @ApiProperty({ type: [Object], description: '{ key, templateKey, editLevel, path, legal }' })
  systemPages!: object[];
  @ApiProperty({
    type: [Object],
    description:
      '{ key, templateKey }: the ready arrangements a new page may start from (page editor PR 3.1).',
  })
  arrangements!: object[];
}

export class PublishedBody {
  @ApiProperty({ enum: ['page', 'redirect'] }) kind!: string;
  @ApiProperty({
    type: Object,
    required: false,
    description:
      'kind page: { id (the page id; null: defaults, never published), kind, key, slug, templateKey, title, seo, linked, versionNo (null: defaults), publishedAt, slots: [{ key, kind, width, modules: [{ id, module, config }] }], layout (null: draw the slots as one column; else { <slot>: [{ id, preset, width, background, spacing, title, seeAll, showOn, onPhones, columns: [{ modules: [placementId] }] }] }, shown sections only), language (system pages: the language the texts are in when translated, null: as written), sliders: [{ id, view (hero, peek, cards), display: { height, indicator, autoplay, seconds, cardsPerView, cardShape }, heading: { title, href } or null (peek and cards; href null when See all does not open now), slides: [{ id, style, textSide, background, image: { ref, alt, desktopUrl, ..., focus: { x, y }, phone: { ref, alt, focus, mobileUrl, ... } or null } or null, label, headline, text, buttonLabel, href, sponsored, offer, device (all, phone, desktop: the screens that draw it) }] }] (what the slider modules name, live slides only; a slider with none is absent), programs: [{ id, audience (buyer, seller), plans: [{ id, name, description, tone, isDefault, offers: [{ kind (pass, fee, invite), price: { amount, currency } or null, months, trialDays }], benefits: [{ key, value }], audience, entry, stay: { mode (all, any), items: [{ key, value } or { mode, items }] } or null }] }] (what the plan modules name, live programs and working benefits only; a module whose program is not live is left out) }',
  })
  page?: object;
  @ApiProperty({ required: false, description: 'kind redirect: the site path to go to.' })
  to?: string;
}

export class NewPageRequest {
  @ApiProperty({
    enum: ['campaign-landing', 'brand-page', 'product-spotlight', 'info-page'],
    required: false,
    description: 'Needed when the page starts blank; every other start brings its own template.',
  })
  templateKey?: string;
  @ApiProperty({
    required: false,
    type: Object,
    description:
      'Where the page starts (default: blank, the template defaults). { kind: arrangement, key } ' +
      'a ready arrangement from the catalogue; { kind: copy, pageId } a copy of a landing page ' +
      '(its modules, sections, SEO and link; never its address or live window); { kind: saved, ' +
      'layoutId } a saved layout.',
  })
  startFrom?: object;
  @ApiProperty({ example: 'Ramadan specials' }) title!: string;
  @ApiProperty({ example: 'ramadan-specials', description: 'Served at /l/<slug>.' }) slug!: string;
  @ApiProperty({ required: false, type: Object }) seo?: object;
  @ApiProperty({ required: false, type: Object, nullable: true }) linked?: object | null;
  @ApiProperty({ required: false, format: 'date-time', nullable: true, type: String }) startsAt?:
    string | null;
  @ApiProperty({ required: false, format: 'date-time', nullable: true, type: String }) endsAt?:
    string | null;
}

export class AddModuleRequest {
  @ApiProperty({ description: 'A module the slot allows.' }) module!: string;
  @ApiProperty({ type: Object, description: "The module's settings (see the catalogue)." })
  config!: object;
  @ApiProperty({ required: false, description: '0-based; absent: at the end.' }) position?: number;
  @ApiProperty({ required: false, default: true }) enabled?: boolean;
  @ApiProperty({
    required: false,
    type: Object,
    description:
      '{ sectionId, column (0-based), index? }: put it in this section (stored or implied ids); stores the layout.',
  })
  target?: object;
  @ApiProperty({
    required: false,
    description: "The draft's layoutRevision as the editor saw it; stale: 409.",
  })
  layoutRevision?: number;
}

export class UpdateModuleRequest {
  @ApiProperty({ required: false, type: Object }) config?: object;
  @ApiProperty({ required: false }) enabled?: boolean;
  @ApiProperty({
    required: false,
    description:
      "The module's revision as the editor saw it; stale: 409 storefront.module-changed.",
  })
  revision?: number;
}

export class ReorderRequest {
  @ApiProperty({
    type: [String],
    description: 'Every placement id of the slot, once, in the new order.',
  })
  placementIds!: string[];
  @ApiProperty({ required: false }) layoutRevision?: number;
}

export class LayoutRequest {
  @ApiProperty({
    description:
      "The draft's layoutRevision as the editor saw it; stale: 409 storefront.layout-changed.",
  })
  layoutRevision!: number;
  @ApiProperty({
    type: Object,
    description: `{ <slot>: [section] } for the template's module slots; names every placement of the draft once. ${LAYOUT_DESCRIPTION}`,
  })
  layout!: object;
}

export class RestoreRequest {
  @ApiProperty({ format: 'uuid' }) versionId!: string;
  @ApiProperty({
    required: false,
    type: Number,
    minimum: 1,
    description:
      "The draft's layout revision the editor last read; when sent and the draft changed since, 409 storefront.layout-changed.",
  })
  layoutRevision?: number;
  @ApiProperty({
    required: false,
    enum: ['content', 'content-and-settings'],
    description:
      'content (default): the modules and layout; content-and-settings: also the page settings the version held (400 scope no-settings when it held none).',
  })
  scope?: string;
}

export class NameVersionRequest {
  @ApiProperty({
    type: String,
    nullable: true,
    maxLength: 80,
    description: 'A name for the version ("Spring sale"); null or empty clears it.',
  })
  name!: string | null;
}

export class DiscardDraftRequest {
  @ApiProperty({
    required: false,
    type: Number,
    minimum: 1,
    description:
      "The draft's layout revision the editor last read (409 storefront.layout-changed when stale).",
  })
  layoutRevision?: number;
}

export class ArchiveRequest {
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description: 'A site path; null: the URL is gone.',
  })
  redirectTo?: string | null;
}

export class PublishRequest {
  @ApiProperty({ description: "The draft's versionNo, as the publisher reviewed it." })
  versionNo!: number;
  @ApiProperty({
    format: 'date-time',
    description: "The draft's updatedAt, as the publisher reviewed it: a later change answers 409.",
  })
  updatedAt!: string;
}

export class PublishNowRequest extends PublishRequest {
  @ApiProperty({
    required: false,
    enum: ['keep', 'cancel'],
    description:
      "The page's waiting schedule: kept, or cancelled with this publish. Needed only while one " +
      'waits (else 409 storefront.page-scheduled).',
  })
  schedule?: 'keep' | 'cancel';
}

export class PublishShowcaseTick {
  @ApiProperty({ description: 'A showcase the page draft shows.' })
  id!: string;
  @ApiProperty({ description: "The showcase draft's version id, as the publisher reviewed it." })
  versionId!: string;
  @ApiProperty({ format: 'date-time', description: "The showcase draft's updatedAt, as reviewed." })
  updatedAt!: string;
}

export class PublishWithShowcasesRequest extends PublishRequest {
  @ApiProperty({
    type: [PublishShowcaseTick],
    minItems: 1,
    maxItems: 8,
    description: 'The draft showcases published with the page (the ticked ones).',
  })
  showcases!: PublishShowcaseTick[];
}

export class ScheduleRequest extends PublishRequest {
  @ApiProperty({
    example: '2027-02-18T06:00',
    description:
      "When the frozen draft is published: YYYY-MM-DDTHH:mm in the Market's time zone, at least 5 " +
      'minutes ahead. A time the zone skips is refused (not-a-local-time); of a repeated one the ' +
      'first is used.',
  })
  publishAt!: string;
  @ApiProperty({
    required: false,
    nullable: true,
    example: '2027-03-20T00:00',
    description:
      'When the version live before goes back up (as a new version), at least 15 minutes after ' +
      'publishAt; absent or null: no return. Needs a published version now.',
  })
  revertAt?: string | null;
}

export class ScheduleWithShowcasesRequest extends ScheduleRequest {
  @ApiProperty({
    type: [PublishShowcaseTick],
    minItems: 1,
    maxItems: 8,
    description: 'The draft showcases published with the page at its time (the ticked ones).',
  })
  showcases!: PublishShowcaseTick[];
}

export class NavigationDraftRequest {
  @ApiProperty({
    type: Object,
    description:
      "{ 'drawer-categories'?: [{ config: nav-category, enabled? }] } (the left menu's `rail` is refused since Menus PR 3.1)",
  })
  slots!: object;
}

const placementsBody = (placements: Placements) =>
  Object.fromEntries(
    Object.entries(placements).map(([key, list]) => [
      key,
      list.map((entry) => ({
        id: entry.id,
        module: entry.module,
        enabled: entry.enabled,
        config: entry.config,
        revision: entry.revision,
      })),
    ]),
  );

const layoutBody = (layout: Layout | null): object | null =>
  layout === null ? null : storedLayout(layout);

export const summaryBody = (view: PageSummaryView): PageSummaryBody => ({
  id: view.id,
  kind: view.kind,
  systemKey: view.systemKey,
  slug: view.slug,
  path: view.path,
  templateKey: view.templateKey,
  title: view.title,
  editLevel: view.editLevel,
  legal: view.legal,
  status: view.status,
  hasDraft: view.hasDraft,
  publishedVersionNo: view.publishedVersionNo,
  publishedAt: instant(view.publishedAt),
  updatedAt: instant(view.updatedAt),
});

export const pageRowsBody = (page: PageListPage): PageRowsBody => ({
  items: page.items.map(summaryBody),
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
});

const settingsBody = (settings: PendingSettings | null): object | null => {
  if (settings === null) return null;
  if (settings.kind === 'system') return { title: settings.title, seo: settings.seo };
  return {
    title: settings.title,
    slug: settings.slug,
    seo: settings.seo,
    linked: settings.linked,
    startsAt: instant(settings.startsAt),
    endsAt: instant(settings.endsAt),
  };
};

export const detailBody = (view: PageDetailView): PageDetailBody => ({
  ...summaryBody(view),
  seo: view.seo,
  linked: view.linked,
  startsAt: instant(view.startsAt),
  endsAt: instant(view.endsAt),
  archivedRedirect: view.archivedRedirect,
  slots: view.slots.map((slot) => ({ ...slot })),
  draft: {
    versionNo: view.draft.versionNo,
    placements: placementsBody(view.draft.placements),
    layout: layoutBody(view.draft.layout),
    layoutStored: view.draft.layoutStored,
    layoutRevision: view.draft.layoutRevision,
    settings: settingsBody(view.draft.settings),
    updatedAt: instant(view.draft.updatedAt),
    editedByYou: view.draft.editedByYou,
  },
  published:
    view.published === null
      ? null
      : {
          versionNo: view.published.versionNo,
          placements: placementsBody(view.published.placements),
          layout: layoutBody(view.published.layout),
        },
  layoutRules:
    view.layoutRules === null
      ? null
      : {
          ...view.layoutRules,
          widths: [...view.layoutRules.widths],
          maxSectionsBySlot: { ...view.layoutRules.maxSectionsBySlot },
        },
  blockedFields: view.blockedFields.map((field) => ({ ...field })),
  priceFields: view.priceFields.map((field) => ({ ...field })),
  versions: view.versions.map((version) => ({
    id: version.id,
    versionNo: version.versionNo,
    state: version.state,
    createdAt: version.createdAt.toString(),
    publishedAt: instant(version.publishedAt),
    name: version.name,
    // Who last changed a draft or published the version: a name, or null for a former member.
    by: version.by === null ? null : { displayName: version.by.displayName },
    hasSettings: version.hasSettings,
    baseline: version.baseline,
    changes: {
      counts: { ...version.changes.counts },
      total: version.changes.total,
      lines: version.changes.lines.map((line) => ({ ...line, fields: [...line.fields] })),
    },
  })),
  schedule:
    view.schedule === null
      ? null
      : {
          id: view.schedule.id,
          state: view.schedule.state,
          publishAt: view.schedule.publishAt.toString(),
          revertAt: instant(view.schedule.revertAt),
          timeZone: view.schedule.timeZone,
          publishAtLocal: view.schedule.publishAtLocal,
          revertAtLocal: view.schedule.revertAtLocal,
          versionNo: view.schedule.versionNo,
          draftChangedSince: view.schedule.draftChangedSince,
          showcaseIds: [...view.schedule.showcaseIds],
          createdAt: view.schedule.createdAt.toString(),
        },
});

/** The programs an admin may put on a page. */
export class PlanProgramsBody {
  @ApiProperty({
    type: [Object],
    nullable: true,
    description:
      '{ id, name, audience (buyer, seller), status (off, on), plans: [{ id, name, published }], benefits: [key] }; null: the plans cannot be read now.',
  })
  programs!: object[] | null;
}

export const planProgramsBody = (programs: KnownPrograms): PlanProgramsBody => ({
  programs:
    programs?.map((program) => ({
      ...program,
      plans: program.plans.map((plan) => ({ ...plan })),
      benefits: [...program.benefits],
    })) ?? null,
});

export const catalogueBody = (view: CatalogueView): CatalogueBody => ({
  templates: view.templates.map((template) => ({ ...template })),
  modules: view.modules.map((module) => ({ ...module })),
  systemPages: view.systemPages.map((page) => ({ ...page })),
  arrangements: view.arrangements.map((entry) => ({ ...entry })),
});

/** The page without its server-side text prefix (the answer never carries it). */
type PublishedAnswerPage = Extract<PublishedAnswer, { kind: 'page' }>['page'];
const withoutPrefix = (view: PublishedAnswerPage) => {
  const { textPrefix, ...page } = view;
  void textPrefix;
  return page;
};

export const publishedBody = (answer: PublishedAnswer): PublishedBody =>
  answer.kind === 'redirect'
    ? { kind: 'redirect', to: answer.to }
    : {
        kind: 'page',
        page: {
          ...withoutPrefix(answer.page),
          publishedAt: instant(answer.page.publishedAt),
          slots: answer.page.slots.map((slot) => ({ ...slot })),
        },
      };
