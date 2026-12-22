import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RECURRENCE_PRESETS } from '../domain/showcase-recurrence';
import type {
  ShowcaseListPage,
  ShowcaseListRowView,
} from '../application/use-cases/list-showcases.use-case';
import type {
  ShowcaseDetailView,
  ShowcaseSummaryView,
  ShowcaseVersionView,
} from '../application/use-cases/view-showcase.use-case';

// Bodies of the admin showcase routes (design v5). A showcase's settings are data: plain texts,
// closed lists of choices, ids and colours; nothing in them is a URL or markup.

const STATUSES = ['draft', 'scheduled', 'live', 'paused', 'ended', 'archived'];
const CONTENTS = ['product', 'brand', 'category'];

const iso = (value: { toString(): string } | null): string | null =>
  value === null ? null : value.toString();

export class ShowcaseRecurrenceBody {
  @ApiProperty({
    enum: RECURRENCE_PRESETS,
    description: 'ramadan and eid need the window start and end, which the admin enters.',
  })
  preset!: string;
  @ApiProperty({ type: [Number], description: 'ISO weekdays, 1 Monday to 7 Sunday, sorted.' })
  days!: number[];
  @ApiProperty({ example: '18:00', description: 'Wall-clock start, HH:MM.' })
  from!: string;
  @ApiProperty({
    example: '22:00',
    description: 'Wall-clock end, HH:MM or 24:00; earlier than from: runs past midnight.',
  })
  to!: string;
}

export class ShowcaseSummaryBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: CONTENTS, description: 'Chosen on create; never changes.' })
  content!: string;
  @ApiProperty() internalName!: string;
  @ApiProperty({
    enum: STATUSES,
    description: 'scheduled and ended follow from the window and the clock.',
  })
  status!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) startsAt!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) endsAt!: string | null;
  @ApiProperty({
    type: () => ShowcaseRecurrenceBody,
    nullable: true,
    description: "Weekly slots in the Market's time zone (phase 5); null: all through the window.",
  })
  recurrence!: ShowcaseRecurrenceBody | null;
  @ApiProperty() hasDraft!: boolean;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class ShowcaseListRowBody extends ShowcaseSummaryBody {
  @ApiProperty({ nullable: true, type: String }) layout!: string | null;
  @ApiProperty({ nullable: true, type: String }) sourceKind!: string | null;
  @ApiProperty({ description: 'Pages whose published version shows it.' })
  publishedPages!: number;
  @ApiProperty({ description: 'Pages whose draft holds it.' }) draftPages!: number;
  @ApiProperty({
    type: () => ShowcaseHealthBody,
    nullable: true,
    description:
      'What buyers were shown at the last 15-minute health check of a live showcase; null when ' +
      'not live, not checked yet, or changed since.',
  })
  health!: ShowcaseHealthBody | null;
  @ApiProperty({ description: 'Live or scheduled, ending within 3 days.' }) endsSoon!: boolean;
  @ApiProperty({ description: 'Hidden or on its fallback at the last check, or ends soon.' })
  needsAttention!: boolean;
}

export class ShowcaseHealthBody {
  @ApiProperty({ enum: ['source', 'fallback', 'hidden'] }) shown!: string;
  @ApiProperty({ enum: ['too-few', 'source-unavailable'], nullable: true, type: String })
  reason!: string | null;
  @ApiProperty({ description: 'Items buyers saw (0 when hidden).' }) itemCount!: number;
  @ApiProperty({ format: 'date-time' }) checkedAt!: string;
}

export class ShowcaseListBody {
  @ApiProperty({ type: [ShowcaseListRowBody] }) items!: ShowcaseListRowBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'Null with prev-next paging.' })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty({ enum: ['all', ...STATUSES] }) view!: string;
}

export class ShowcaseCountsBody {
  @ApiProperty({
    type: Object,
    description: 'all, draft, scheduled, live, paused, ended, archived and needs-attention.',
  })
  counts!: Record<string, number>;
}

export class ShowcaseVersionBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() versionNo!: number;
  @ApiProperty({
    type: Object,
    nullable: true,
    description:
      '{ title, subtitle, icon, showAll, source, filters, order, layout, limit, rows, card, ' +
      'colour, perSellerLimit, fallback }; null when the stored settings no longer pass the schema.',
  })
  config!: object | null;
  @ApiProperty({
    type: Object,
    description: '{ chosen: uuid[], pinned: uuid[], excluded: uuid[] }',
  })
  items!: object;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) publishedAt!: string | null;
}

export class ShowcaseDetailBody extends ShowcaseSummaryBody {
  @ApiProperty({ type: ShowcaseVersionBody, nullable: true }) draft!: ShowcaseVersionBody | null;
  @ApiProperty({ type: ShowcaseVersionBody, nullable: true }) live!: ShowcaseVersionBody | null;
  @ApiProperty({
    type: [Object],
    description: '{ code, severity: block | warn, path }: a block check stops a publish.',
  })
  checks!: object[];
  @ApiProperty({
    type: [String],
    description: 'Fields of the draft with a blocked word (a warning; the draft is saved).',
  })
  blockedFields!: string[];
  @ApiProperty({
    type: [Object],
    description: '{ pageId, path, title, slot, position, state: draft | published, enabled }',
  })
  usedOn!: object[];
  @ApiProperty({
    type: [Object],
    description: 'Newest first: { id, versionNo, updatedAt, publishedAt }',
  })
  versions!: object[];
}

export class ShowcaseCreateRequest {
  @ApiProperty() internalName!: string;
  @ApiProperty({ enum: CONTENTS }) content!: string;
}

export class ShowcaseDraftRequest {
  @ApiPropertyOptional() internalName?: string;
  @ApiProperty({ type: Object, description: 'The whole settings object.' }) config!: object;
  @ApiPropertyOptional({ type: [String] }) chosen?: string[];
  @ApiPropertyOptional({ type: [String] }) pinned?: string[];
  @ApiPropertyOptional({ type: [String] }) excluded?: string[];
  @ApiPropertyOptional({
    type: Object,
    description:
      '{ startsAt, endsAt, recurrence? } (ISO instants or null; recurrence as in the window ' +
      'route); only before the first publish.',
  })
  window?: object;
  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'The updatedAt of the draft (else live) version the editor loaded; a save after a later change is refused (409).',
  })
  updatedAt?: string;
}

export class ShowcasePublishRequest {
  @ApiProperty({ format: 'uuid', description: 'The draft version the admin reviewed.' })
  versionId!: string;
  @ApiProperty({
    format: 'date-time',
    description: "The draft's updatedAt as the admin saw it; a draft saved since is refused.",
  })
  updatedAt!: string;
}

export class ShowcaseWindowRequest {
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) startsAt!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) endsAt!: string | null;
  @ApiPropertyOptional({
    type: () => ShowcaseRecurrenceBody,
    nullable: true,
    description:
      'Absent: unchanged; null: removed. A recurrence needs endsAt (and startsAt for ramadan or eid).',
  })
  recurrence?: ShowcaseRecurrenceBody | null;
}

export function showcaseSummaryBody(view: ShowcaseSummaryView): ShowcaseSummaryBody {
  return {
    id: view.id,
    content: view.content,
    internalName: view.internalName,
    status: view.status,
    startsAt: iso(view.startsAt),
    endsAt: iso(view.endsAt),
    recurrence:
      view.recurrence === null
        ? null
        : {
            preset: view.recurrence.preset,
            days: [...view.recurrence.days],
            from: view.recurrence.from,
            to: view.recurrence.to,
          },
    hasDraft: view.hasDraft,
    updatedAt: view.updatedAt.toString(),
  };
}

function rowBody(view: ShowcaseListRowView): ShowcaseListRowBody {
  return {
    ...showcaseSummaryBody(view),
    layout: view.layout,
    sourceKind: view.sourceKind,
    publishedPages: view.publishedPages,
    draftPages: view.draftPages,
    health:
      view.health === null
        ? null
        : {
            shown: view.health.shown,
            reason: view.health.reason,
            itemCount: view.health.itemCount,
            checkedAt: view.health.checkedAt.toString(),
          },
    endsSoon: view.endsSoon,
    needsAttention: view.needsAttention,
  };
}

export function showcaseListBody(page: ShowcaseListPage): ShowcaseListBody {
  return {
    items: page.items.map(rowBody),
    total: page.total,
    page: page.page,
    pageSize: page.pageSize,
    paging: page.paging,
    hasNext: page.hasNext,
    view: page.view,
  };
}

function versionBody(version: ShowcaseVersionView): ShowcaseVersionBody {
  return {
    id: version.id,
    versionNo: version.versionNo,
    config: version.config,
    items: {
      chosen: [...version.items.chosen],
      pinned: [...version.items.pinned],
      excluded: [...version.items.excluded],
    },
    updatedAt: version.updatedAt.toString(),
    publishedAt: iso(version.publishedAt),
  };
}

export function showcaseDetailBody(view: ShowcaseDetailView): ShowcaseDetailBody {
  return {
    ...showcaseSummaryBody(view),
    draft: view.draft === null ? null : versionBody(view.draft),
    live: view.live === null ? null : versionBody(view.live),
    checks: view.checks.map((check) => ({ ...check })),
    blockedFields: [...view.blockedFields],
    usedOn: view.usedOn.map((use) => ({ ...use })),
    versions: view.versions.map((v) => ({
      id: v.id,
      versionNo: v.versionNo,
      updatedAt: v.updatedAt.toString(),
      publishedAt: iso(v.publishedAt),
    })),
  };
}
