import { ApiProperty } from '@nestjs/swagger';
import type { Temporal } from '@mondapac/shared-kernel';
import type { TranslatorScopeRecord } from '../application/use-cases/list-translator-scopes.use-case';
import type { PanelLanguageView } from '../application/use-cases/publish-panel-language.use-case';
import type { LanguageSurfacesView } from '../application/use-cases/view-language-surfaces.use-case';
import type { PanelLanguageGateView } from '../application/use-cases/view-panel-language-gate.use-case';
import { LANGUAGE_STATES } from '../domain/market-language';
import { PANEL_GATE_CHECKS } from '../domain/panel-gate';
import { LANGUAGE_SURFACES, PANEL_SURFACES } from '../domain/surfaces';
import { GateProgressBody } from './gate.dto';

const iso = (instant: Temporal.Instant | null): string | null =>
  instant === null ? null : instant.toString();

export class SurfaceStateBody {
  @ApiProperty({ enum: LANGUAGE_SURFACES }) surface!: string;
  @ApiProperty({ enum: LANGUAGE_STATES }) state!: string;
  @ApiProperty({ description: '0 for a panel nobody has worked on in this language' })
  version!: number;
  @ApiProperty() everPublished!: boolean;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) updatedAt!: string | null;
  @ApiProperty({ description: 'The publish gate of the surface is green' }) ready!: boolean;
  @ApiProperty() checksLeft!: number;
}

export class LanguageSurfacesRowBody {
  @ApiProperty({ example: 'fa' }) code!: string;
  @ApiProperty({
    type: [SurfaceStateBody],
    description: 'The site first, then the panels. English has the site alone: panels start in it',
  })
  surfaces!: SurfaceStateBody[];
}

export class SurfaceDefaultsBody {
  @ApiProperty({ description: 'The default language of the buyer site' }) site!: string;
  @ApiProperty({ description: 'The default language of both panels' }) panels!: string;
}

export class LanguageSurfacesBody {
  @ApiProperty({ type: SurfaceDefaultsBody }) defaults!: SurfaceDefaultsBody;
  @ApiProperty({ type: [LanguageSurfacesRowBody] }) languages!: LanguageSurfacesRowBody[];
}

export class PagesSeenBody {
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null when a check of the release did it',
  })
  byAccountId!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The check of the release that looked at the pages, instead of an admin',
  })
  byReleaseCheck!: string | null;
}

export class PanelLanguageBody {
  @ApiProperty({ example: 'fa' }) language!: string;
  @ApiProperty({ enum: PANEL_SURFACES }) surface!: string;
  @ApiProperty({ enum: LANGUAGE_STATES }) state!: string;
  @ApiProperty({ description: '0 until the first change' }) version!: number;
  @ApiProperty() everPublished!: boolean;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) updatedAt!: string | null;
  @ApiProperty({
    type: PagesSeenBody,
    nullable: true,
    description: 'Who looked at the panel in this language; null again after a turn-off',
  })
  pagesSeen!: PagesSeenBody | null;
}

export class PanelGateCheckBody {
  @ApiProperty({ enum: PANEL_GATE_CHECKS }) id!: string;
  @ApiProperty() done!: boolean;
  @ApiProperty({
    type: GateProgressBody,
    nullable: true,
    description: 'Null for the yes-or-no check (pages seen)',
  })
  progress!: GateProgressBody | null;
}

export class PanelLanguageGateBody extends PanelLanguageBody {
  @ApiProperty() ready!: boolean;
  @ApiProperty() checksLeft!: number;
  @ApiProperty({ type: [PanelGateCheckBody] }) checks!: PanelGateCheckBody[];
}

export class PagesSeenRequest {
  @ApiProperty({ description: 'false takes the tick back' }) seen!: boolean;
  @ApiProperty({ description: 'The version the admin saw, 0 included' }) expectedVersion!: number;
}

export class PanelTextLanguagesBody {
  @ApiProperty({
    type: [String],
    description: 'English first, then the languages published on this panel',
  })
  languages!: string[];
}

export class TranslatorScopeBody {
  @ApiProperty() accountId!: string;
  @ApiProperty({ type: [String], example: ['fa'] }) languages!: string[];
  @ApiProperty({ enum: LANGUAGE_SURFACES, isArray: true }) surfaces!: string[];
  @ApiProperty() version!: number;
  @ApiProperty({ format: 'date-time' }) addedAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
  @ApiProperty() updatedByAccountId!: string;
}

export class TranslatorScopesBody {
  @ApiProperty({ type: [TranslatorScopeBody] }) scopes!: TranslatorScopeBody[];
}

export class SetTranslatorScopeRequest {
  @ApiProperty({ type: [String], description: 'One or more codes of the registry' })
  languages!: string[];
  @ApiProperty({ enum: LANGUAGE_SURFACES, isArray: true, description: 'One or more surfaces' })
  surfaces!: string[];
  @ApiProperty({ description: 'The version the admin saw; 0 when the account has no scope' })
  expectedVersion!: number;
}

export class RemoveTranslatorScopeRequest {
  @ApiProperty({ description: 'The version the admin saw' }) expectedVersion!: number;
}

export class TranslatorScopeRemovedBody {
  @ApiProperty({ enum: [true] }) removed!: true;
}

export const languageSurfacesBody = (view: LanguageSurfacesView): LanguageSurfacesBody => ({
  defaults: { ...view.defaults },
  languages: view.languages.map((row) => ({
    code: row.code,
    surfaces: row.surfaces.map((state) => ({ ...state, updatedAt: iso(state.updatedAt) })),
  })),
});

export const panelLanguageBody = (view: PanelLanguageView): PanelLanguageBody => ({
  language: view.language,
  surface: view.surface,
  state: view.state,
  version: view.version,
  everPublished: view.everPublished,
  updatedAt: iso(view.updatedAt),
  pagesSeen:
    view.pagesSeen === null
      ? null
      : {
          at: view.pagesSeen.at.toString(),
          byAccountId: typeof view.pagesSeen.by === 'string' ? view.pagesSeen.by : null,
          byReleaseCheck:
            typeof view.pagesSeen.by === 'object' ? view.pagesSeen.by.releaseCheck : null,
        },
});

export const panelLanguageGateBody = (view: PanelLanguageGateView): PanelLanguageGateBody => ({
  ...panelLanguageBody(view),
  ready: view.ready,
  checksLeft: view.checksLeft,
  checks: view.checks.map((check) => ({
    id: check.id,
    done: check.done,
    progress: check.progress === null ? null : { ...check.progress },
  })),
});

export const translatorScopeBody = (record: TranslatorScopeRecord): TranslatorScopeBody => ({
  accountId: record.accountId,
  languages: [...record.languages],
  surfaces: [...record.surfaces],
  version: record.version,
  addedAt: record.addedAt.toString(),
  updatedAt: record.updatedAt.toString(),
  updatedByAccountId: record.updatedBy,
});
