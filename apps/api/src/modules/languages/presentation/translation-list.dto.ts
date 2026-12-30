import { ApiProperty } from '@nestjs/swagger';
import { KEY_KINDS, TRANSLATION_LIST_STATUSES } from '../domain/translation';
import { TRANSLATION_VIEWS } from '../domain/translation-list';
import { AiDraftMarksBody } from './translations.dto';

export class TranslationGroupKeyBody {
  @ApiProperty({ example: 'checkout.payment.button' }) key!: string;
  @ApiProperty({ description: '0 when nothing is saved yet; send it back as expectedVersion' })
  version!: number;
}

export class TranslationGroupRowBody {
  @ApiProperty({ description: 'The first key of the row' }) id!: string;
  @ApiProperty({ type: [TranslationGroupKeyBody] }) keys!: TranslationGroupKeyBody[];
  @ApiProperty({ enum: KEY_KINDS }) kind!: string;
  @ApiProperty({ type: [String] }) areas!: string[];
  @ApiProperty() english!: string;
  @ApiProperty({ enum: TRANSLATION_LIST_STATUSES }) status!: string;
  @ApiProperty({ type: String, nullable: true }) text!: string | null;
  @ApiProperty() sensitive!: boolean;
  @ApiProperty({ description: 'How many keys share this text' }) uses!: number;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) updatedAt!: string | null;
  @ApiProperty() mine!: boolean;
  @ApiProperty() approvableByYou!: boolean;
  @ApiProperty({
    type: AiDraftMarksBody,
    nullable: true,
    description: 'Set while the text is an AI draft that nobody approved or edited',
  })
  aiDraft!: AiDraftMarksBody | null;
  @ApiProperty({
    description:
      'A panel text with a claim word that its English does not have: a warning for the reader; never approve such a row in bulk',
  })
  newClaim!: boolean;
  @ApiProperty({
    description: 'A specialist human translator still has to look at the text; it stops nothing',
  })
  needsHumanReview!: boolean;
}

export class TranslationGroupPageBody {
  @ApiProperty() language!: string;
  @ApiProperty({ type: [TranslationGroupRowBody] }) items!: TranslationGroupRowBody[];
  @ApiProperty({ type: Number, nullable: true }) total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    description: `Rows per view (${TRANSLATION_VIEWS.join(', ')}) for the filters on show`,
  })
  counts!: Record<string, number>;
  @ApiProperty({ type: [String] }) areas!: string[];
}

export class TranslationGroupCountsBody {
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  counts!: Record<string, number>;
}

export class TranslatableLanguageBody {
  @ApiProperty({ example: 'fa' }) code!: string;
  @ApiProperty({ example: 'Persian' }) englishName!: string;
  @ApiProperty() nativeName!: string;
  @ApiProperty({ enum: ['ltr', 'rtl'] }) direction!: string;
  @ApiProperty({ enum: ['draft', 'published', 'turned-off'] }) state!: string;
  @ApiProperty({
    description: 'Whole percent of the active site, mail and page keys that are Reviewed',
  })
  percent!: number;
  @ApiProperty({ description: 'Texts that need human review, in every place the account may see' })
  humanReview!: number;
}

export class TranslatableLanguagesBody {
  @ApiProperty({ type: [TranslatableLanguageBody] }) languages!: TranslatableLanguageBody[];
}
