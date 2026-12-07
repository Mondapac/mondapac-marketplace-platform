import { ApiProperty } from '@nestjs/swagger';
import { BLOCKED_WORD_VIEWS } from '../domain/blocked-word-list';

export class ContentBlockedWordBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'Folded: lower case, single spaces; 2 to 64 characters.' })
  word!: string;
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty({ enum: ['base', 'admin'] }) source!: string;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ format: 'date-time' }) addedAt!: string;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) removedAt!: string | null;
}

export class BlockedWordLanguageBody {
  @ApiProperty({ example: 'fa' }) code!: string;
  @ApiProperty({ example: 'Persian' }) englishName!: string;
  @ApiProperty({ description: 'Live words in the language' }) live!: number;
}

export class ContentBlockedWordPageBody {
  @ApiProperty() language!: string;
  @ApiProperty({ type: [ContentBlockedWordBody] }) items!: ContentBlockedWordBody[];
  @ApiProperty({ type: Number, nullable: true }) total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    description: `Rows per view (${BLOCKED_WORD_VIEWS.join(', ')}) for the filters on show`,
  })
  counts!: Record<string, number>;
  @ApiProperty({ description: 'Live words in this language (the status line)' }) live!: number;
  @ApiProperty({ description: 'The most live words one language may hold' }) limit!: number;
  @ApiProperty({ type: [BlockedWordLanguageBody] }) languages!: BlockedWordLanguageBody[];
}

export class ContentBlockedWordCountsBody {
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  counts!: Record<string, number>;
}

export class BlockedWordCategoryBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, nullable: true }) code!: string | null;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  names!: Record<string, string>;
  @ApiProperty({
    type: 'object',
    description: 'refuse, hold or off in catalogue, reviews and assistant',
    additionalProperties: { type: 'string' },
  })
  actions!: Record<string, string>;
  @ApiProperty() archived!: boolean;
  @ApiProperty() version!: number;
  @ApiProperty({ description: 'Live words in the category, every language' }) words!: number;
}

export class BlockedWordCategoriesBody {
  @ApiProperty({ type: [BlockedWordCategoryBody] }) categories!: BlockedWordCategoryBody[];
}

export class AddContentBlockedWordsRequest {
  @ApiProperty({ description: 'ISO 639 language code, lower case.' }) language!: string;
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty({ required: false, description: 'A note of at most 500 characters.' })
  note?: string;
  @ApiProperty({ type: [String], description: '1 to 50 words or short phrases.' }) words!: string[];
}

export class AddedContentBlockedWordsBody {
  @ApiProperty({ type: [ContentBlockedWordBody] }) added!: ContentBlockedWordBody[];
  @ApiProperty() alreadyListed!: number;
}

export class BlockedWordIdsRequest {
  @ApiProperty({ type: [String], description: '1 to 200 word ids.' }) ids!: string[];
  @ApiProperty({ required: false, format: 'uuid', description: 'move: the category to move to' })
  categoryId?: string;
}

export class BlockedWordsRemovedBody {
  @ApiProperty() removed!: number;
}

export class BlockedWordsMovedBody {
  @ApiProperty() moved!: number;
}

export class MakeBlockedWordCategoryRequest {
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  names!: Record<string, string>;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  actions!: Record<string, string>;
}

export class ChangeBlockedWordCategoryRequest extends MakeBlockedWordCategoryRequest {
  @ApiProperty() expectedVersion!: number;
  @ApiProperty() archived!: boolean;
}

export class ScanBlockedContentRequest {
  @ApiProperty({ required: false, description: 'A source kind; left out, the sources are listed.' })
  source?: string;
  @ApiProperty({ required: false, description: 'The cursor `next` of the previous page.' })
  after?: string;
}

export class ScanBlockedContentBody {
  @ApiProperty({ type: 'array', items: { type: 'object' } })
  sources!: { kind: string; label: string }[];
  @ApiProperty({ type: 'object', nullable: true, additionalProperties: true })
  page!: {
    source: string;
    scanned: number;
    hits: {
      kind: string;
      recordId: string;
      sellerId: string | null;
      field: string;
      categories: { id: string; name: string }[];
    }[];
    next: string | null;
  } | null;
}

export class TestBlockedTextRequest {
  @ApiProperty({ description: 'The text to test, at most 5,000 characters.' }) text!: string;
}

export class TestBlockedTextBody {
  @ApiProperty({
    type: 'object',
    description: 'clear, hold or refuse in catalogue, reviews and assistant',
    additionalProperties: { type: 'string' },
  })
  outcome!: Record<string, string>;
  @ApiProperty({ type: 'array', items: { type: 'object' } })
  hits!: { id: string; language: string; word: string; categoryId: string }[];
}

export class ImportContentBlockedWordsRequest {
  @ApiProperty() language!: string;
  @ApiProperty({
    description: 'The XLSX file as base64, at most 45,000 bytes (60,000 characters).',
  })
  data!: string;
  @ApiProperty({ required: false, format: 'uuid' }) categoryId?: string;
}

export class ImportContentBlockedWordsReportBody {
  @ApiProperty() dryRun!: boolean;
  @ApiProperty() rowsRead!: number;
  @ApiProperty() toAdd!: number;
  @ApiProperty() added!: number;
  @ApiProperty() alreadyListed!: number;
  @ApiProperty() refused!: number;
  @ApiProperty({ type: 'array', items: { type: 'object' } })
  refusedRows!: { row: number; reason: string }[];
}
