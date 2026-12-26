import { ApiProperty } from '@nestjs/swagger';
import { lastChangedBody } from '../../../platform/audit/change-trail';
import { LastChangedDto } from '../../../platform/audit/change-trail.dto';
import {
  MAX_PART_LENGTH,
  MAX_SUBJECT_LENGTH,
  type EditedMailText,
} from '../../../platform/mail/texts/edited-text';
import type {
  MailEditability,
  MailTextListView,
} from '../application/use-cases/list-mail-texts.use-case';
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
    enum: ['misfit', 'default-changed'],
    nullable: true,
    description:
      'misfit: the edited text no longer fits, so the default is sent. default-changed: the default changed since.',
  })
  attention!: 'misfit' | 'default-changed' | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  changedAt!: string | null;
  @ApiProperty({ nullable: true, type: String })
  changedByName!: string | null;
}

export class MailTextListBody {
  @ApiProperty({ description: 'The switch of the Market. Off: nothing can be published.' })
  isEditingOn!: boolean;
  @ApiProperty({ type: [MailTextSummaryBody] })
  mails!: readonly MailTextSummaryBody[];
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
      'In how many added languages the email has a translation. Null: it is sent in the default language only, or they cannot be counted now.',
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

export const mailTextListBody = ({ isEditingOn, mails }: MailTextListView): MailTextListBody => ({
  isEditingOn,
  mails: mails.map((item) => ({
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
    attention: item.attention,
    changedAt: item.changedAt?.toString() ?? null,
    changedByName: item.changedByName,
  })),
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
