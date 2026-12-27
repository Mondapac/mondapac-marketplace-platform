import { ApiProperty } from '@nestjs/swagger';
import { lastChangedBody } from '../../../platform/audit/change-trail';
import { LastChangedDto } from '../../../platform/audit/change-trail.dto';
import {
  MAX_PART_LENGTH,
  MAX_SUBJECT_LENGTH,
  type EditedMailText,
} from '../../../platform/mail/texts/edited-text';
import { LIST_PAGING_MODES, type ListPagingMode } from '../../../platform/list-query';
import type {
  MailEditability,
  MailTextListAttention,
  MailTextListView,
} from '../application/use-cases/list-mail-texts.use-case';
import {
  PREVIEW_SOURCES,
  type MailTextPreview,
  type PreviewSource,
} from '../application/use-cases/preview-mail-text.use-case';
import type {
  MailTextTestView,
  TestOutcome,
} from '../application/use-cases/test-mail-texts.use-case';
import { MAX_MAILS_PER_TEST } from '../domain/audit';
import type { DraftView } from '../application/use-cases/save-mail-text-draft.use-case';
import type { MailTextHistoryView } from '../application/use-cases/view-mail-text-history.use-case';
import type { MailTextView } from '../application/use-cases/view-mail-text.use-case';
import {
  MAIL_TEXT_ACTIONS,
  MAIL_TEXT_CHANGE_KINDS,
  MAX_NOTE_LENGTH,
  type MailTextAction,
  type MailTextChangeKind,
} from '../domain/mail-text';

// Bodies of the routes of the emails' texts (email texts plan PR 1.1).

const EDITABILITY = ['editable', 'view-only', 'not-yet'] as const;
const STATE = { nullable: true, type: String, description: 'Null for an email without states.' };

export class AddedParagraphBody {
  @ApiProperty({ enum: ['added-1', 'added-2', 'added-3'] })
  id!: 'added-1' | 'added-2' | 'added-3';
  @ApiProperty({ description: 'The part of the default it stands after.' })
  after!: string;
  @ApiProperty({ maxLength: MAX_PART_LENGTH })
  text!: string;
}

export class EditedMailTextBody {
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: `The words of every part that may be edited, by part id. A subject has at most ${MAX_SUBJECT_LENGTH} characters, any other part ${MAX_PART_LENGTH}.`,
  })
  texts!: Readonly<Record<string, string>>;
  @ApiProperty({ type: [String], description: 'The paragraphs of the default that are left out.' })
  removed!: readonly string[];
  @ApiProperty({ type: [AddedParagraphBody], maxItems: 3 })
  added!: readonly AddedParagraphBody[];
}

export class MailTextIssueBody {
  @ApiProperty({ description: 'For example part.slots, content.address or content.claim.' })
  code!: string;
  @ApiProperty({ nullable: true, type: String })
  part!: string | null;
}

export class MailTextSummaryBody {
  @ApiProperty({ description: 'The email and its state: names the row in `ids` of an export.' })
  id!: string;
  @ApiProperty()
  mail!: string;
  @ApiProperty(STATE)
  state!: string | null;
  @ApiProperty()
  name!: string;
  @ApiProperty({ enum: ['customer', 'seller', 'admin', 'agent', 'support'] })
  recipient!: string;
  @ApiProperty()
  topic!: string;
  @ApiProperty({ description: 'The label of the email standard.' })
  family!: string;
  @ApiProperty({ description: 'Completes "Sent …".' })
  sentWhen!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The subject that is sent; null while the email has no typed parts.',
  })
  subject!: string | null;
  @ApiProperty({ description: 'Name it in a change of the draft. 0 before the first draft.' })
  version!: number;
  @ApiProperty({ enum: EDITABILITY })
  editability!: MailEditability;
  @ApiProperty({ description: 'An edited text is in force.' })
  isEdited!: boolean;
  @ApiProperty()
  hasDraft!: boolean;
  @ApiProperty({
    enum: ['misfit', 'default-changed', 'translation-outdated'],
    isArray: true,
    description:
      'misfit: the edited text no longer fits, so the default is sent. default-changed: the default ' +
      'changed since. translation-outdated: a translation is behind the text.',
  })
  attention!: readonly MailTextListAttention[];
  @ApiProperty({
    nullable: true,
    type: [String],
    description:
      'The added languages whose translation is behind; null when it cannot be read now.',
  })
  outdatedLanguages!: readonly string[] | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  changedAt!: string | null;
  @ApiProperty({ nullable: true, type: String })
  changedByName!: string | null;
}

export class MailTextEditorBody {
  @ApiProperty()
  id!: string;
  @ApiProperty()
  name!: string;
}

export class MailTextListBody {
  @ApiProperty({ description: 'The switch of the Market. Off: nothing can be published.' })
  isEditingOn!: boolean;
  @ApiProperty({
    description:
      'False: the translations could not be looked at, so `attention` and the `translation` filter are incomplete.',
  })
  isTranslationStateKnown!: boolean;
  @ApiProperty({
    type: [MailTextEditorBody],
    description: 'The admins who made the last change of any email, for the `editor` filter.',
  })
  editors!: readonly MailTextEditorBody[];
  @ApiProperty({ type: [MailTextSummaryBody] })
  items!: readonly MailTextSummaryBody[];
  @ApiProperty()
  page!: number;
  @ApiProperty()
  pageSize!: number;
  @ApiProperty({ enum: LIST_PAGING_MODES })
  paging!: ListPagingMode;
  @ApiProperty({ nullable: true, type: Number, description: 'Null with `paging=prev-next`.' })
  total!: number | null;
  @ApiProperty()
  hasNext!: boolean;
}

export class MailTextCountsBody {
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    description: 'By view: all, customers, sellers, admins, agents, edited, attention.',
  })
  counts!: Readonly<Record<string, number>>;
}

export class MailPartBody {
  @ApiProperty()
  id!: string;
  @ApiProperty()
  type!: string;
  @ApiProperty()
  name!: string;
  @ApiProperty({ description: 'The words of the default.' })
  text!: string;
  @ApiProperty({
    enum: ['data', 'safety', 'shared', 'condition'],
    nullable: true,
    description: 'Why nobody may edit it; null: it may be edited.',
  })
  lock!: string | null;
  @ApiProperty({ type: [String] })
  slotsAllowed!: readonly string[];
  @ApiProperty({ type: [String] })
  slotsRequired!: readonly string[];
  @ApiProperty({ nullable: true, type: String, description: 'The slot with the value beside it.' })
  value!: string | null;
  @ApiProperty({ enum: ['line', 'space'], nullable: true })
  gap!: string | null;
  @ApiProperty()
  isRemovable!: boolean;
  @ApiProperty()
  takesParagraphAfter!: boolean;
}

export class MailTextLimitsBody {
  @ApiProperty()
  subject!: number;
  @ApiProperty()
  part!: number;
}

export class MailTextAttentionBody {
  @ApiProperty({ enum: ['misfit', 'default-changed'] })
  reason!: 'misfit' | 'default-changed';
  @ApiProperty({ type: [MailTextIssueBody] })
  problems!: readonly MailTextIssueBody[];
}

export class MailTextDraftBody {
  @ApiProperty({ description: 'Name it in the next change.' })
  version!: number;
  @ApiProperty({ type: EditedMailTextBody })
  text!: EditedMailTextBody;
  @ApiProperty({ description: 'The default changed since: save the draft again to publish it.' })
  isBaseChanged!: boolean;
  @ApiProperty({
    type: [MailTextIssueBody],
    description: 'Empty: nothing is wrong with the words.',
  })
  problems!: readonly MailTextIssueBody[];
  @ApiProperty({ type: [MailTextIssueBody] })
  warnings!: readonly MailTextIssueBody[];
  @ApiProperty({
    description:
      'The subject of the two-step code (notifications.mail-text.publish) of its publish.',
  })
  publishSubject!: string;
}

export class MailTextBody {
  @ApiProperty()
  mail!: string;
  @ApiProperty(STATE)
  state!: string | null;
  @ApiProperty()
  name!: string;
  @ApiProperty()
  recipient!: string;
  @ApiProperty()
  topic!: string;
  @ApiProperty()
  family!: string;
  @ApiProperty()
  sentWhen!: string;
  @ApiProperty({ enum: EDITABILITY })
  editability!: MailEditability;
  @ApiProperty()
  isEditingOn!: boolean;
  @ApiProperty({ type: [MailPartBody] })
  parts!: readonly MailPartBody[];
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'An example of every slot. Never the data of a real person.',
  })
  samples!: Readonly<Record<string, string>>;
  @ApiProperty({ type: MailTextLimitsBody })
  limits!: MailTextLimitsBody;
  @ApiProperty({ description: '0 before the first draft.' })
  version!: number;
  @ApiProperty({ description: 'The last change of the text in force; 0 when there was none.' })
  revision!: number;
  @ApiProperty({
    type: EditedMailTextBody,
    nullable: true,
    description: 'Null: the default is sent.',
  })
  published!: EditedMailTextBody | null;
  @ApiProperty({ type: MailTextAttentionBody, nullable: true })
  attention!: MailTextAttentionBody | null;
  @ApiProperty({ type: MailTextDraftBody, nullable: true })
  draft!: MailTextDraftBody | null;
  @ApiProperty({ type: LastChangedDto, nullable: true })
  lastChanged!: LastChangedDto | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'In how many added languages the email has a translation. 0: it is sent in the default language only. Null: they cannot be counted now.',
  })
  translationLanguages!: number | null;
}

export class MailTextChangedPartBody {
  @ApiProperty()
  part!: string;
  @ApiProperty()
  name!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Null: the part was not in the email.',
  })
  before!: string | null;
  @ApiProperty({ nullable: true, type: String })
  after!: string | null;
}

export class MailTextHistoryItemBody {
  @ApiProperty()
  revision!: number;
  @ApiProperty({ enum: MAIL_TEXT_ACTIONS })
  action!: MailTextAction;
  @ApiProperty({ enum: MAIL_TEXT_CHANGE_KINDS })
  changeKind!: MailTextChangeKind;
  @ApiProperty({ nullable: true, type: String })
  note!: string | null;
  @ApiProperty({ format: 'date-time' })
  at!: string;
  @ApiProperty({ nullable: true, type: String })
  byDisplayName!: string | null;
  @ApiProperty({ type: [MailTextChangedPartBody] })
  changes!: readonly MailTextChangedPartBody[];
}

export class MailTextHistoryBody {
  @ApiProperty({ type: [MailTextHistoryItemBody] })
  items!: readonly MailTextHistoryItemBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'The `before` of the next page.' })
  next!: number | null;
}

/** The email a stored text is of. */
export class MailTextNameBody {
  @ApiProperty({ description: 'The id of the email in the list.' })
  mail!: string;
  @ApiProperty(STATE)
  state!: string | null;
}

/** What every change of a draft names: the state of the email and the version the screen read. */
export class MailTextVersionRequest {
  @ApiProperty(STATE)
  state!: string | null;
  @ApiProperty({ minimum: 0 })
  expectedVersion!: number;
}

export class SaveMailTextDraftRequest extends MailTextVersionRequest {
  @ApiProperty({ type: EditedMailTextBody })
  text!: EditedMailTextBody;
}

export class RestoreMailTextRequest extends MailTextVersionRequest {
  @ApiProperty({ minimum: 1, description: 'The revision of the history to take the words from.' })
  revision!: number;
}

export class PublishMailTextRequest extends MailTextVersionRequest {
  @ApiProperty({
    enum: MAIL_TEXT_CHANGE_KINDS,
    description: 'small-fix: the translations stay. Refused when a slot or a paragraph changes.',
  })
  changeKind!: MailTextChangeKind;
  @ApiProperty({
    nullable: true,
    required: false,
    type: String,
    maxLength: MAX_NOTE_LENGTH,
    description: 'Kept in the history for good: no personal data.',
  })
  note?: string | null;
}

export class MailTextVersionBody {
  @ApiProperty()
  version!: number;
}

export class MailTextPublishedBody extends MailTextVersionBody {
  @ApiProperty()
  revision!: number;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'The System request (SR number) in which a second admin looks at it.',
  })
  requestNumber!: number | null;
}

export class MailTextsReturnedBody {
  @ApiProperty({ description: 'How many emails went back to their default.' })
  mails!: number;
}

export class PreviewMailTextRequest {
  @ApiProperty({ required: false, ...STATE })
  state?: string | null;
  @ApiProperty({
    enum: PREVIEW_SOURCES,
    description:
      'written: the words in `text`. saved: the draft, or what is sent now when there is none. in-force: what is sent now. default: the words of the code.',
  })
  source!: PreviewSource;
  @ApiProperty({
    type: EditedMailTextBody,
    required: false,
    nullable: true,
    description: 'The words on the screen, for `written` only.',
  })
  text?: EditedMailTextBody | null;
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description: 'One of `languages`. Null: the default language of the Market.',
  })
  language?: string | null;
}

const SHOWN = ['written', 'draft', 'published', 'default'] as const;

export class MailTextPreviewBody {
  @ApiProperty({ enum: SHOWN, description: 'Whose words it shows.' })
  from!: (typeof SHOWN)[number];
  @ApiProperty({ type: [String], description: 'The default language first.' })
  languages!: readonly string[];
  @ApiProperty({
    description:
      'The language the email is in: the default one unless every part is translated. An edited email is in the default one.',
  })
  language!: string;
  @ApiProperty()
  senderName!: string;
  @ApiProperty()
  subject!: string;
  @ApiProperty({ description: 'What an inbox shows after the subject.' })
  previewLine!: string;
  @ApiProperty({ description: 'The plain text part.' })
  text!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The HTML part, or null when the Market sends none. Show it in a sandboxed frame without scripts only.',
  })
  html!: string | null;
  @ApiProperty({ type: [MailTextIssueBody], description: 'What stops a publish and a test.' })
  problems!: readonly MailTextIssueBody[];
  @ApiProperty({ type: [MailTextIssueBody] })
  warnings!: readonly MailTextIssueBody[];
}

export class TestedMailRequest {
  @ApiProperty()
  mail!: string;
  @ApiProperty({ required: false, ...STATE })
  state?: string | null;
}

export class TestMailTextsRequest {
  @ApiProperty({ type: [TestedMailRequest], minItems: 1, maxItems: MAX_MAILS_PER_TEST })
  mails!: readonly TestedMailRequest[];
}

const OUTCOMES = [
  'sent',
  'problems',
  'not-ready',
  'sender-unconfigured',
  'limit',
  'blocked',
  'not-sent',
  'unknown',
] as const satisfies readonly TestOutcome[];

export class TestedMailBody {
  @ApiProperty()
  mail!: string;
  @ApiProperty(STATE)
  state!: string | null;
  @ApiProperty({ enum: SHOWN, nullable: true, description: 'Whose words were tested.' })
  from!: (typeof SHOWN)[number] | null;
  @ApiProperty({
    enum: OUTCOMES,
    description:
      'problems: see `problems`. not-ready: the email has no typed parts yet. sender-unconfigured: a marketing email, and Business details or the support address are missing. limit: see `retryAt`. blocked: your own address bounced before (Settings, Email sending). unknown: the mail server did not answer in time, so it may still arrive.',
  })
  outcome!: TestOutcome;
  @ApiProperty({ type: [MailTextIssueBody] })
  problems!: readonly MailTextIssueBody[];
}

export class MailTextsTestedBody {
  @ApiProperty({ type: [TestedMailBody], description: 'In the order asked.' })
  mails!: readonly TestedMailBody[];
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'When tests are possible again; null unless the hour is full.',
  })
  retryAt!: string | null;
}

const issues = (list: readonly { readonly code: string; readonly part?: string }[]) =>
  list.map(({ code, part }) => ({ code, part: part ?? null }));

const textBody = ({ texts, removed, added }: EditedMailText): EditedMailTextBody => ({
  texts,
  removed,
  added: added.map(({ id, after, text }) => ({ id, after, text })),
});

export const draftBody = (draft: DraftView): MailTextDraftBody => ({
  version: draft.version,
  text: textBody(draft.text),
  isBaseChanged: draft.isBaseChanged,
  problems: issues(draft.problems),
  warnings: issues(draft.warnings),
  publishSubject: draft.publishSubject,
});

export const mailTextListBody = (list: MailTextListView): MailTextListBody => ({
  isEditingOn: list.isEditingOn,
  isTranslationStateKnown: list.isTranslationStateKnown,
  editors: list.editors.map(({ id, name }) => ({ id, name })),
  items: list.items.map((item) => ({
    id: item.id,
    mail: item.mailId,
    state: item.stateId,
    name: item.mail.name,
    recipient: item.mail.recipient,
    topic: item.mail.topic,
    family: item.mail.family,
    sentWhen: item.sentWhen,
    subject: item.subject,
    version: item.version,
    editability: item.editability,
    isEdited: item.isEdited,
    hasDraft: item.hasDraft,
    attention: [...item.attention],
    outdatedLanguages: item.outdatedLanguages,
    changedAt: item.changedAt?.toString() ?? null,
    changedByName: item.changedByName,
  })),
  page: list.page,
  pageSize: list.pageSize,
  paging: list.paging,
  total: list.total,
  hasNext: list.hasNext,
});

export const mailTextBody = (view: MailTextView): MailTextBody => ({
  mail: view.mailId,
  state: view.stateId,
  name: view.mail.name,
  recipient: view.mail.recipient,
  topic: view.mail.topic,
  family: view.mail.family,
  sentWhen: view.mail.states?.find(({ id }) => id === view.stateId)?.sentWhen ?? view.mail.sentWhen,
  editability: view.editability,
  isEditingOn: view.isEditingOn,
  parts: view.parts.map((part) => ({
    id: part.id,
    type: part.type,
    name: part.name,
    text: part.text,
    lock: part.lock,
    slotsAllowed: part.slots?.allowed ?? [],
    slotsRequired: part.slots?.required ?? [],
    value: 'value' in part ? part.value : null,
    gap: part.gap ?? null,
    isRemovable: part.isRemovable,
    takesParagraphAfter: part.takesParagraphAfter,
  })),
  samples: view.samples,
  limits: view.limits,
  version: view.version,
  revision: view.revision,
  published: view.published === null ? null : textBody(view.published),
  attention:
    view.attention === null
      ? null
      : {
          reason: view.attention.reason,
          problems: 'problems' in view.attention ? issues(view.attention.problems) : [],
        },
  draft: view.draft === null ? null : draftBody(view.draft),
  lastChanged: lastChangedBody(view.lastChanged),
  translationLanguages: view.translationLanguages,
});

export const mailTextHistoryBody = ({ items, next }: MailTextHistoryView): MailTextHistoryBody => ({
  items: items.map((item) => ({
    revision: item.revision,
    action: item.action,
    changeKind: item.changeKind,
    note: item.note,
    at: item.at.toString(),
    byDisplayName: item.byDisplayName,
    changes: item.changes.map(({ part, name, before, after }) => ({ part, name, before, after })),
  })),
  next,
});

export const mailTextPreviewBody = (view: MailTextPreview): MailTextPreviewBody => ({
  from: view.from,
  languages: view.languages,
  language: view.language,
  senderName: view.senderName,
  subject: view.subject,
  previewLine: view.previewLine,
  text: view.text,
  html: view.html,
  problems: issues(view.problems),
  warnings: issues(view.warnings),
});

export const mailTextsTestedBody = ({ mails, retryAt }: MailTextTestView): MailTextsTestedBody => ({
  mails: mails.map(({ mailId, stateId, from, outcome, problems }) => ({
    mail: mailId,
    state: stateId,
    from,
    outcome,
    problems: issues(problems),
  })),
  retryAt: retryAt?.toString() ?? null,
});
