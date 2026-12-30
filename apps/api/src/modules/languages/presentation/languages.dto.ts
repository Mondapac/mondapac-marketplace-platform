import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { Temporal } from '@mondapac/shared-kernel';
import type {
  AddableLanguageView,
  LanguageChangeView,
  MarketLanguagesView,
  MarketLanguageView,
} from '../application/use-cases/view-market-languages.use-case';
import type { MarketLanguageHistoryEntry } from '../application/use-cases/view-language-history.use-case';
import { LANGUAGE_HISTORY_STATES, LANGUAGE_STATES } from '../domain/market-language';
import { decidedColumns } from '../domain/owner-order';
import { LANGUAGE_SURFACES } from '../domain/surfaces';

const iso = (instant: Temporal.Instant | null): string | null =>
  instant === null ? null : instant.toString();

export class MarketLanguageBody {
  @ApiProperty({ example: 'fa' }) code!: string;
  @ApiProperty({ type: String, nullable: true, example: 'فارسی' }) nativeName!: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Persian' }) englishName!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ['ltr', 'rtl'] }) direction!:
    'ltr' | 'rtl' | null;
  @ApiProperty({ enum: LANGUAGE_STATES }) state!: string;
  @ApiProperty({ description: 'The Market default language: always Published, never changed' })
  isDefault!: boolean;
  @ApiProperty({ description: '0 for the default language' }) version!: number;
  @ApiProperty() everPublished!: boolean;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) addedAt!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) updatedAt!: string | null;
}

export class AddableLanguageBody {
  @ApiProperty() code!: string;
  @ApiProperty() nativeName!: string;
  @ApiProperty() englishName!: string;
  @ApiProperty({ enum: ['ltr', 'rtl'] }) direction!: 'ltr' | 'rtl';
}

export class MarketLanguagesBody {
  @ApiProperty() defaultLanguage!: string;
  @ApiProperty({ type: [MarketLanguageBody] }) languages!: MarketLanguageBody[];
  @ApiProperty({ type: [AddableLanguageBody] }) addable!: AddableLanguageBody[];
}

export class LanguageChangeBody {
  @ApiProperty({
    type: MarketLanguageBody,
    nullable: true,
    description: 'null once a Draft is removed',
  })
  language!: MarketLanguageBody | null;
}

export class LanguageHistoryEntryBody {
  @ApiProperty() id!: string;
  @ApiProperty() languageId!: string;
  @ApiProperty() language!: string;
  @ApiProperty({ enum: LANGUAGE_SURFACES }) surface!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ type: String, nullable: true, enum: LANGUAGE_STATES }) fromState!: string | null;
  @ApiProperty({ enum: LANGUAGE_HISTORY_STATES }) toState!: string;
  @ApiProperty({ type: String, nullable: true, description: 'The turn-off reason' })
  reason!: string | null;
  @ApiProperty({ format: 'date-time' }) changedAt!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null for a change by the owner’s order',
  })
  changedByAccountId!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The order of the owner of the platform that a release brought, instead of an admin',
  })
  changedByOrder!: string | null;
}

export class LanguageHistoryBody {
  @ApiProperty({ type: [LanguageHistoryEntryBody] }) entries!: LanguageHistoryEntryBody[];
}

export class AddLanguageRequest {
  @ApiProperty({ example: 'fa', description: 'A code of the supported-language registry' })
  language!: string;
}

export class PublishLanguageRequest {
  @ApiProperty({ description: 'The version the admin saw' }) expectedVersion!: number;
  @ApiPropertyOptional({
    description:
      'True: the admin was told that no native reader reviewed the language, and publishes it anyway. ' +
      'Needed while the native-review check is not done',
  })
  withoutNativeReview?: boolean;
}

export class TurnOffLanguageRequest {
  @ApiProperty({ description: 'The version the admin saw' }) expectedVersion!: number;
  @ApiProperty({ description: '1 to 500 characters, kept on the history row' }) reason!: string;
}

export const languageBody = (view: MarketLanguageView): MarketLanguageBody => ({
  ...view,
  addedAt: iso(view.addedAt),
  updatedAt: iso(view.updatedAt),
});

export const marketLanguagesBody = (view: MarketLanguagesView): MarketLanguagesBody => ({
  defaultLanguage: view.defaultLanguage,
  languages: view.languages.map(languageBody),
  addable: view.addable.map((entry: AddableLanguageView) => ({ ...entry })),
});

export const languageChangeBody = (view: LanguageChangeView): LanguageChangeBody => ({
  language: view.language === null ? null : languageBody(view.language),
});

export const languageHistoryBody = (
  entries: readonly MarketLanguageHistoryEntry[],
): LanguageHistoryBody => ({
  entries: entries.map((entry) => ({
    id: entry.id,
    languageId: entry.languageId,
    language: entry.language,
    surface: entry.surface,
    version: entry.version,
    fromState: entry.fromState,
    toState: entry.toState,
    reason: entry.reason,
    changedAt: entry.changedAt.toString(),
    changedByAccountId: decidedColumns(entry.changedBy).accountId,
    changedByOrder: decidedColumns(entry.changedBy).order,
  })),
});
