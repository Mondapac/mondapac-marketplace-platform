import { ApiProperty } from '@nestjs/swagger';
import type { Temporal } from '@mondapac/shared-kernel';
import type {
  ListTranslationsInput,
  TranslationListView,
  TranslationRowView,
} from '../application/use-cases/list-translations.use-case';
import type { LanguageCoverageView } from '../application/use-cases/view-translation-coverage.use-case';
import { TRANSLATION_LIST_STATUSES, type TranslationListStatus } from '../domain/translation';

const iso = (instant: Temporal.Instant | null): string | null =>
  instant === null ? null : instant.toString();

export class TranslationRowBody {
  @ApiProperty({ example: 'header.cart' }) key!: string;
  @ApiProperty({ enum: ['site', 'email'] }) kind!: string;
  @ApiProperty({
    example: 'header',
    description: 'The first segment of the key; mail keys are `emails`',
  })
  area!: string;
  @ApiProperty() english!: string;
  @ApiProperty({
    enum: TRANSLATION_LIST_STATUSES,
    description: '`missing` when nothing is saved yet',
  })
  status!: string;
  @ApiProperty({ type: String, nullable: true }) text!: string | null;
  @ApiProperty({
    description: 'Holds a claim word or belongs to a legal page: a second person approves it',
  })
  sensitive!: boolean;
  @ApiProperty({ description: '0 when nothing is saved yet; send it back as expectedVersion' })
  version!: number;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) updatedAt!: string | null;
  @ApiProperty({ description: 'Saved by the asking admin' }) mine!: boolean;
  @ApiProperty({ description: 'Waits for a second person and the asking admin did not write it' })
  approvableByYou!: boolean;
}

export class TranslationRowResultBody {
  @ApiProperty({ type: TranslationRowBody }) row!: TranslationRowBody;
}

export class TranslationListBody {
  @ApiProperty() language!: string;
  @ApiProperty({ type: [TranslationRowBody] }) rows!: TranslationRowBody[];
  @ApiProperty({ description: 'Rows matching every filter, before paging' }) total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    description: 'Per status over every active key, whatever the other filters say',
  })
  counts!: Record<string, number>;
  @ApiProperty({ type: [String] }) areas!: string[];
}

export class LanguageCoverageBody {
  @ApiProperty() language!: string;
  @ApiProperty({ description: 'Active keys' }) total!: number;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  counts!: Record<string, number>;
  @ApiProperty({ description: 'Whole percent of the active keys that are Reviewed' })
  percent!: number;
}

export class TranslationCoverageBody {
  @ApiProperty({ type: [LanguageCoverageBody] }) languages!: LanguageCoverageBody[];
}

export class SaveTranslationRequest {
  @ApiProperty({ example: 'fa' }) language!: string;
  @ApiProperty({ example: 'header.cart' }) key!: string;
  @ApiProperty({
    description: 'The translated ICU message, never HTML (rich tags only as in the English)',
  })
  text!: string;
  @ApiProperty({
    required: false,
    description: 'Save as work in progress; it never reaches buyers',
  })
  asDraft?: boolean;
  @ApiProperty({ description: 'The version the translator saw; 0 when nothing is saved yet' })
  expectedVersion!: number;
}

export class ApproveTranslationRequest {
  @ApiProperty() language!: string;
  @ApiProperty() key!: string;
  @ApiProperty({ description: 'The version the approver saw' }) expectedVersion!: number;
}

export class CatalogueBody {
  @ApiProperty() language!: string;
  @ApiProperty({
    description: 'Moves when a Reviewed text changes; changes seconds apart share one version',
  })
  version!: number;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Reviewed texts by key; a missing key shows its English',
  })
  messages!: Record<string, string>;
}

export class CatalogueLanguagesBody {
  @ApiProperty({
    type: [String],
    description: 'The default language first, then the Published ones',
  })
  languages!: string[];
}

export class CatalogueVersionBody {
  @ApiProperty() language!: string;
  @ApiProperty() version!: number;
}

export const rowBody = (row: TranslationRowView): TranslationRowBody => ({
  ...row,
  updatedAt: iso(row.updatedAt),
});

export const rowResultBody = (value: {
  readonly row: TranslationRowView;
}): TranslationRowResultBody => ({
  row: rowBody(value.row),
});

export const listBody = (view: TranslationListView): TranslationListBody => ({
  language: view.language,
  rows: view.rows.map(rowBody),
  total: view.total,
  page: view.page,
  pageSize: view.pageSize,
  counts: { ...view.counts },
  areas: [...view.areas],
});

export const coverageBody = (views: readonly LanguageCoverageView[]): TranslationCoverageBody => ({
  languages: views.map((view) => ({ ...view, counts: { ...view.counts } })),
});

const asNumber = (value: unknown): unknown =>
  typeof value === 'string' && /^[0-9]+$/u.test(value) ? Number(value) : value;
const asBoolean = (value: unknown): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

export const LIST_QUERY_KEYS = [
  'language',
  'status',
  'area',
  'search',
  'mine',
  'sort',
  'page',
  'pageSize',
] as const;

/**
 * Query strings become the closed input of the list. A value that is not a plain string (an array
 * or an object from `a[]=1`) stays as given, so the use case names it in `validation.failed`.
 */
export function listInput(query: Record<string, unknown>): ListTranslationsInput {
  const status = query['status'];
  return {
    language: query['language'],
    ...(status === undefined
      ? {}
      : {
          status:
            typeof status === 'string'
              ? status.split(',').map((part) => part as TranslationListStatus)
              : status,
        }),
    ...(query['area'] === undefined ? {} : { area: query['area'] }),
    ...(query['search'] === undefined ? {} : { search: query['search'] }),
    ...(query['mine'] === undefined ? {} : { mine: asBoolean(query['mine']) }),
    ...(query['sort'] === undefined ? {} : { sort: query['sort'] }),
    ...(query['page'] === undefined ? {} : { page: asNumber(query['page']) }),
    ...(query['pageSize'] === undefined ? {} : { pageSize: asNumber(query['pageSize']) }),
  };
}
