import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { Temporal } from '@mondapac/shared-kernel';
import { DRAFT_DOUBTS } from '@mondapac/translation-kit';
import type {
  ListTranslationsInput,
  TranslationListView,
  TranslationRowView,
} from '../application/use-cases/list-translations.use-case';
import type { TranslationFileParts } from '../application/use-cases/list-translation-file-parts.use-case';
import type { AiDraftPartsView } from '../application/use-cases/list-ai-draft-parts.use-case';
import type { BulkSampleView } from '../application/use-cases/sample-ai-drafts.use-case';
import type { LanguageCoverageView } from '../application/use-cases/view-translation-coverage.use-case';
import { MAX_APPROVED_KEYS } from '../application/use-cases/approve-translation.use-case';
import { DRAFT_SUBJECTS } from '../domain/draft-subjects';
import type { AiDraftMarks } from '../domain/translation-list';
import {
  KEY_KINDS,
  TRANSLATION_LIST_STATUSES,
  type TranslationListStatus,
} from '../domain/translation';

const iso = (instant: Temporal.Instant | null): string | null =>
  instant === null ? null : instant.toString();

/** The marks of an AI draft that waits for one person to approve it. */
export class AiDraftMarksBody {
  @ApiProperty({
    enum: DRAFT_DOUBTS,
    isArray: true,
    description: 'Why the draft is doubtful; empty when neither check found a doubt',
  })
  doubts!: string[];
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The doubts in words, partly written by a model: show it as plain text',
  })
  note!: string | null;
}

export const marksBody = (marks: AiDraftMarks | null): AiDraftMarksBody | null =>
  marks === null ? null : { doubts: [...marks.doubts], note: marks.note };

export class TranslationRowBody {
  @ApiProperty({ example: 'header.cart' }) key!: string;
  @ApiProperty({ enum: KEY_KINDS }) kind!: string;
  @ApiProperty({
    example: 'header',
    description:
      'The first segment of the key, after the prefix of a panel key; mail keys are `emails`',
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
    description:
      'Holds a claim word, is on the sensitive list of a panel, or is a protected text of an email: a second person approves it',
  })
  sensitive!: boolean;
  @ApiProperty({ description: '0 when nothing is saved yet; send it back as expectedVersion' })
  version!: number;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) updatedAt!: string | null;
  @ApiProperty({ description: 'Saved by the asking admin' }) mine!: boolean;
  @ApiProperty({
    description:
      'Waits for a second person and the asking admin did not write it, or is an AI draft',
  })
  approvableByYou!: boolean;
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

export class TranslationRowResultBody {
  @ApiProperty({ type: TranslationRowBody }) row!: TranslationRowBody;
}

export class TranslationsApprovedBody extends TranslationRowResultBody {
  @ApiProperty({ type: [TranslationRowBody], description: 'Every approved text, in key order' })
  rows!: TranslationRowBody[];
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
  @ApiProperty({ description: 'Active keys of the site, its mails and its pages' }) total!: number;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  counts!: Record<string, number>;
  @ApiProperty({ description: 'Whole percent of those keys that are Reviewed' })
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

export class ApproveTranslationKey {
  @ApiProperty() key!: string;
  @ApiProperty({ description: 'The version the approver saw' }) expectedVersion!: number;
}

export class ApproveTranslationRequest {
  @ApiProperty() language!: string;
  @ApiPropertyOptional() key?: string;
  @ApiPropertyOptional({ description: 'The version the approver saw' }) expectedVersion?: number;
  @ApiPropertyOptional({
    type: [ApproveTranslationKey],
    maxItems: MAX_APPROVED_KEYS,
    description:
      'Instead of key and expectedVersion: keys with the same English and the same translation',
  })
  keys?: ApproveTranslationKey[];
}

export class MarkHumanReviewedRequest {
  @ApiProperty() language!: string;
  @ApiProperty({ type: [ApproveTranslationKey], maxItems: MAX_APPROVED_KEYS })
  keys!: ApproveTranslationKey[];
}

export class HumanReviewedBody {
  @ApiProperty() marked!: number;
  @ApiProperty({ description: 'Changed since they were read, or without the flag by now' })
  skipped!: number;
}

export class AiDraftPartBody {
  @ApiProperty({ enum: KEY_KINDS }) kind!: string;
  @ApiProperty() area!: string;
  @ApiProperty() texts!: number;
}

export class AiDraftPartsBody {
  @ApiProperty({ type: [AiDraftPartBody] }) parts!: AiDraftPartBody[];
}

export const aiDraftPartsBody = (view: AiDraftPartsView): AiDraftPartsBody => ({
  parts: view.parts.map(({ kind, area, texts }) => ({ kind, area, texts })),
});

export class AiDraftSampleTextBody {
  @ApiProperty() key!: string;
  @ApiProperty() english!: string;
  @ApiProperty() text!: string;
  @ApiProperty({ isArray: true, enum: DRAFT_SUBJECTS }) subjects!: string[];
}

export class AiDraftSubjectsBody {
  @ApiProperty({ description: 'A check or the second reading doubts the words' }) doubt!: number;
  @ApiProperty() money!: number;
  @ApiProperty({ description: 'Certificates, claims and declarations' }) certificate!: number;
  @ApiProperty() delete!: number;
}

export class AiDraftSampleBody {
  @ApiProperty({ description: 'The texts one approval takes, at most 5,000' }) texts!: number;
  @ApiProperty({ description: 'There are more than one approval takes' }) more!: boolean;
  @ApiProperty({
    type: AiDraftSubjectsBody,
    description: 'How many of the texts have each subject; one text can have several',
  })
  subjects!: AiDraftSubjectsBody;
  @ApiProperty({ description: 'Of the texts: a second person approves them after this' })
  twoPeople!: number;
  @ApiProperty({ description: 'Of the texts: protected email texts; they take a two-step code' })
  coded!: number;
  @ApiProperty({ description: 'Drafts that the checks refuse: corrected by a person in the list' })
  refused!: number;
  @ApiProperty({ description: 'Names these texts at their versions; the approval sends it back' })
  digest!: string;
  @ApiProperty({ type: [AiDraftSampleTextBody] }) sample!: AiDraftSampleTextBody[];
}

export const aiDraftSampleBody = (view: BulkSampleView): AiDraftSampleBody => ({
  texts: view.texts,
  more: view.more,
  subjects: { ...view.subjects },
  twoPeople: view.twoPeople,
  coded: view.coded,
  refused: view.refused,
  digest: view.digest,
  sample: view.sample.map(({ key, english, text, subjects }) => ({
    key,
    english,
    text,
    subjects: [...subjects],
  })),
});

export class ApproveAiDraftsRequest {
  @ApiProperty() language!: string;
  @ApiPropertyOptional({ enum: KEY_KINDS, description: 'Absent: every place' }) kind?: string;
  @ApiPropertyOptional({ description: 'Absent: all of the place' }) area?: string;
  @ApiProperty({ description: 'The digest of the sample the approver read' }) digest!: string;
}

export class AiDraftsApprovedBody {
  @ApiProperty({ description: 'Live now' }) approved!: number;
  @ApiProperty({ description: 'Approved once: a second person approves them too' })
  waiting!: number;
  @ApiProperty({ description: 'Changed by somebody meanwhile: left as they are' }) skipped!: number;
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
  aiDraft: marksBody(row.aiDraft),
});

export const rowResultBody = (value: {
  readonly row: TranslationRowView;
}): TranslationRowResultBody => ({
  row: rowBody(value.row),
});

export const approvedBody = (value: {
  readonly row: TranslationRowView;
  readonly rows: readonly TranslationRowView[];
}): TranslationsApprovedBody => ({
  row: rowBody(value.row),
  rows: value.rows.map(rowBody),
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

/** `part` arrives as text in a query string; anything but a plain whole number stays as given. */
export const exportInput = (query: Record<string, unknown>): Record<string, unknown> => ({
  ...query,
  ...(query['part'] === undefined ? {} : { part: asNumber(query['part']) }),
  ...(query['humanReview'] === undefined ? {} : { humanReview: asBoolean(query['humanReview']) }),
});

export class TranslationFilePartBody {
  @ApiProperty({ enum: KEY_KINDS }) kind!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null: not worked out yet' })
  area!: string | null;
  @ApiProperty({ description: 'Active texts' }) texts!: number;
}

export class TranslationFilePartsBody {
  @ApiProperty({ description: 'The most texts one file holds' }) maxRows!: number;
  @ApiProperty({ type: [TranslationFilePartBody] }) parts!: TranslationFilePartBody[];
}

export const filePartsBody = (view: TranslationFileParts): TranslationFilePartsBody => ({
  maxRows: view.maxRows,
  parts: view.parts.map(({ kind, area, texts }) => ({ kind, area, texts })),
});

export class ImportTranslationsRequest {
  @ApiProperty({ example: 'fa' }) language!: string;
  @ApiProperty({
    description:
      'The XLSX file as base64, at most 10 MiB. Only the sheet named after the language is read.',
  })
  data!: string;
  @ApiProperty({
    required: false,
    description: 'Save every row as a Draft: nothing reaches buyers or waits for a second person',
  })
  asDraft?: boolean;
  @ApiProperty({
    required: false,
    description:
      'The file holds AI drafts (columns Key, Fingerprint, AI draft: <Language>, Check, Details, Model, Run). Every row is saved as an AI draft, whatever asDraft says',
  })
  aiDrafts?: boolean;
  @ApiProperty({
    required: false,
    description: 'Read and check only: the answer says what would happen, nothing is written',
  })
  dryRun?: boolean;
}

export class ImportRefusedRowBody {
  @ApiProperty({ description: 'The row number the spreadsheet shows' }) rowNumber!: number;
  @ApiProperty({ description: 'Empty when the row has no key' }) key!: string;
  @ApiProperty({
    enum: [
      'unknown-key',
      'english-changed',
      'duplicate-key',
      'incomplete-row',
      'rejected',
      'conflict',
      'ai-draft',
      'marks-invalid',
    ],
    description:
      '`conflict`: somebody changed the translation after the file was made, or during the import',
  })
  code!: string;
  @ApiProperty({
    required: false,
    type: 'array',
    items: { type: 'object' },
    description: 'For `rejected`: the check codes and names (never the text)',
  })
  problems?: object[];
}

export class TranslationImportReportBody {
  @ApiProperty() language!: string;
  @ApiProperty() dryRun!: boolean;
  @ApiProperty() asDraft!: boolean;
  @ApiProperty() aiDrafts!: boolean;
  @ApiProperty({
    description:
      'A translator file without the Version column: a translation that changed after the file was made is not noticed',
  })
  withoutVersions!: boolean;
  @ApiProperty({ description: 'Data rows of the sheet that were not blank' }) rowsRead!: number;
  @ApiProperty({ description: 'Saved as Reviewed: buyers see them' }) reviewed!: number;
  @ApiProperty({ description: 'Saved as Needs approval: a second person approves them' })
  needsApproval!: number;
  @ApiProperty({ description: 'Saved as Draft (asDraft)' }) drafts!: number;
  @ApiProperty({ description: 'The text is the one already saved' }) unchanged!: number;
  @ApiProperty({ description: 'Of the texts saved: they take the place of another saved text' })
  replaced!: number;
  @ApiProperty({
    description: 'Of the texts saved: a Draft, or a text for older English, confirmed as it is',
  })
  confirmed!: number;
  @ApiProperty({
    description: 'Of the texts saved: panel texts with a claim word that the English does not have',
  })
  newClaims!: number;
  @ApiProperty({
    description: 'AI drafts left out: a person wrote or approved the text that is there',
  })
  kept!: number;
  @ApiProperty({ description: 'AI drafts saved with a doubt' }) doubtful!: number;
  @ApiProperty({ description: 'AI drafts saved with the flag Needs human review' })
  needHumanReview!: number;
  @ApiProperty({ description: 'Rows with no translation written in them' }) empty!: number;
  @ApiProperty() refused!: number;
  @ApiProperty({ type: [ImportRefusedRowBody], description: 'The first 200 refused rows' })
  refusedRows!: ImportRefusedRowBody[];
}
