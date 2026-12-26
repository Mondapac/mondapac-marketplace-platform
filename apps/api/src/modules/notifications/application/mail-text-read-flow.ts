import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { LastChanged } from '../../../platform/audit/change-trail';
import {
  defaultEdit,
  defaultMailTexts,
  EDITABLE_MAIL_IDS,
  MAX_PART_LENGTH,
  MAX_SUBJECT_LENGTH,
  parseEditedText,
  partChoices,
  type EditedMailText,
} from '../../../platform/mail/texts/edited-text';
import { mailKey } from '../../../platform/mail/texts/compose-mail';
import type { MailPart, MailTexts } from '../../../platform/mail/texts/mail-parts';
import {
  mailDefinition,
  MAILS,
  MAILS_WITH_PARTS,
  TRANSLATED_MAILS,
  type MailDefinition,
  type RegisteredMailId,
  type SHARED_MAIL_TEXTS,
} from '../../../platform/mail/texts/mail-registry';
import {
  mailTextAttention,
  type MailTextAttention,
} from '../../../platform/mail/texts/mail-texts-in-force';
import {
  type MailTextAction,
  type MailTextChangeKind,
  type MailTextRow,
  type StoredMailText,
} from '../domain/mail-text';
import {
  changedParts,
  movedPlaces,
  spokenWords,
  textOrDefault,
  type ChangedPart,
} from './mail-text-words';
import { draftView, type DraftView } from './mail-text-draft-flow';
import { fittingText } from './mail-text-publish-flow';
import {
  editorOf,
  invalid,
  isVersion,
  lastChangeOf,
  namedMail,
  readRow,
  type MailTextDependencies,
  type MailTextFailure,
  type MailTextKey,
  type NamedMail,
} from './mail-text-editing';

/**
 * `not-yet`: the mail has no typed parts, so there is nothing to edit so far. `view-only`: nobody may edit
 * it, or every part of it is locked.
 */
export type MailEditability = 'editable' | 'view-only' | 'not-yet';

const editabilityOf = (id: string, { access }: MailDefinition): MailEditability => {
  if (access === 'view-only') return 'view-only';
  if ((EDITABLE_MAIL_IDS as readonly string[]).includes(id)) return 'editable';
  return (MAILS_WITH_PARTS as readonly string[]).includes(id) ? 'view-only' : 'not-yet';
};

const attentionOf = (
  { mailId, stateId }: Pick<NamedMail, 'mailId' | 'stateId'>,
  published: StoredMailText | null,
): MailTextAttention | null =>
  published === null ? null : mailTextAttention({ mailId, stateId, ...published });

/** Why a mail on the list needs somebody: its own text, or a translation that is behind it. */
export type MailTextListAttention = MailTextAttention['reason'] | 'translation-outdated';

/** One mail in one of its states, on the list. */
export interface MailTextSummary {
  /** The mail and its state in one name: what an export and a selection call the row. */
  readonly id: string;
  readonly mailId: RegisteredMailId;
  readonly stateId: string | null;
  readonly mail: Pick<MailDefinition, 'name' | 'recipient' | 'topic' | 'family'>;
  readonly sentWhen: string;
  /** The subject that is sent; null while the mail has no typed parts. */
  readonly subject: string | null;
  /** The words that are sent, to search in; empty while the mail has no typed parts. */
  readonly words: string;
  /** What a change of the draft names. */
  readonly version: number;
  readonly editability: MailEditability;
  readonly isEdited: boolean;
  readonly hasDraft: boolean;
  readonly attention: readonly MailTextListAttention[];
  /** The added languages whose translation is behind the text; null when nobody can tell now. */
  readonly outdatedLanguages: readonly string[] | null;
  /** The mail is sent in other languages too. */
  readonly isTranslated: boolean;
  /** The last change, of a draft too. */
  readonly changedAt: Temporal.Instant | null;
  readonly changedBy: Id<'Account'> | null;
  /** Null: nobody, or an admin who cannot be named any more. */
  readonly changedByName: string | null;
}

const NO_LANGUAGES: readonly string[] = [];

/** The keys of the parts whose translation other mails use too. */
const sharedKeysOf = (texts: MailTexts | null): readonly string[] =>
  texts?.parts.flatMap(({ key }) => (key === undefined ? [] : [key])) ?? [];

/** The languages that are behind, by the mail (its {@link mailKey}) or the shared key. */
function outdatedByOwner(
  outdated: ReadonlyMap<string, readonly string[]>,
): ReadonlyMap<string, ReadonlySet<string>> {
  const found = new Map<string, Set<string>>();
  const add = (owner: string, languages: readonly string[]) =>
    found.set(owner, new Set([...(found.get(owner) ?? []), ...languages]));
  for (const [key, languages] of outdated) {
    add(key, languages);
    const cut = key.lastIndexOf('.');
    if (cut > 0) add(key.slice(0, cut), languages);
  }
  return found;
}

/** The one text beside its parts that a translated marketing mail needs: without it the mail goes out in English. */
const MARKETING_FOOTER = 'notifications.marketing-footer' satisfies keyof typeof SHARED_MAIL_TEXTS;

const logger = new Logger('MailTextSummaries');

/** The admins who made the last changes, by name; null when identity does not answer: the list opens without names. */
async function authorsOf(
  deps: MailTextDependencies,
  context: CallContext,
  rows: readonly MailTextRow[],
): Promise<Awaited<ReturnType<MailTextDependencies['actors']['labelsOf']>> | null> {
  const authors = [...new Set(rows.map(({ changedBy }) => changedBy))];
  if (authors.length === 0) return null;
  try {
    return await deps.actors.labelsOf(context, authors);
  } catch (error) {
    logger.warn({
      msg: 'notifications.mail-text-authors-unavailable',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return null;
  }
}

/** Every mail of the registry, in its order, with what became of its text. */
export async function readMailTextSummaries(
  deps: MailTextDependencies,
  context: CallContext,
  { withNames }: { readonly withNames: boolean } = { withNames: true },
): Promise<Result<readonly MailTextSummary[], MailTextFailure>> {
  if (editorOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const read = await deps.unitOfWork.run<readonly MailTextRow[], never>(
    market,
    async () => ok(await deps.texts.all(market)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const keyOf = (mailId: string, stateId: string | null) => `${mailId} ${stateId ?? ''}`;
  const rows = new Map(read.value.map((row) => [keyOf(row.mailId, row.stateId), row]));
  const names = withNames ? await authorsOf(deps, context, read.value) : null;
  const outdated = await deps.languages.outdatedMailKeys(context);
  const behind = outdated === null ? null : outdatedByOwner(outdated);
  return ok(
    (Object.keys(MAILS) as RegisteredMailId[]).flatMap((mailId) => {
      const mail = mailDefinition(mailId);
      const isTranslated = Object.hasOwn(TRANSLATED_MAILS, mailId);
      const states = mail.states ?? [{ id: null, sentWhen: mail.sentWhen }];
      return states.map(({ id: stateId, sentWhen }): MailTextSummary => {
        const id = mailKey(mailId, stateId);
        const row = rows.get(keyOf(mailId, stateId));
        const { name, recipient, topic, family } = mail;
        const own = defaultMailTexts(mailId, stateId);
        const published = row?.published ?? null;
        const edited =
          own === null || published === null ? null : fittingText({ mailId, stateId }, published);
        const subject = own?.parts.find(({ type }) => type === 'subject') ?? null;
        const languages = !isTranslated
          ? NO_LANGUAGES
          : behind === null
            ? null
            : [
                ...new Set(
                  [
                    id,
                    ...sharedKeysOf(own),
                    ...(family === 'marketing' ? [MARKETING_FOOTER] : []),
                  ].flatMap((key) => [...(behind.get(key) ?? [])]),
                ),
              ].sort();
        const reason = attentionOf({ mailId, stateId }, published)?.reason;
        return {
          id,
          mailId,
          stateId,
          mail: { name, recipient, topic, family },
          sentWhen,
          subject: subject === null ? null : (edited?.text.texts[subject.id] ?? subject.text),
          words: own === null ? '' : spokenWords(edited?.text ?? defaultEdit(own)),
          version: row?.version ?? 0,
          editability: editabilityOf(mailId, mail),
          isEdited: published !== null,
          hasDraft: row !== undefined && row.draft !== null,
          attention: [
            ...(reason === undefined ? [] : [reason]),
            ...((languages?.length ?? 0) > 0 ? (['translation-outdated'] as const) : []),
          ],
          outdatedLanguages: languages,
          isTranslated,
          changedAt: row?.changedAt ?? null,
          changedBy: row?.changedBy ?? null,
          changedByName:
            row === undefined ? null : (names?.get(row.changedBy)?.displayName ?? null),
        };
      });
    }),
  );
}

export type MailPartView = MailPart & ReturnType<typeof partChoices>;

export interface MailTextView {
  readonly mailId: string;
  readonly stateId: string | null;
  readonly mail: MailDefinition;
  readonly editability: MailEditability;
  readonly isEditingOn: boolean;
  /** The code's own text; empty while the mail has no typed parts. */
  readonly parts: readonly MailPartView[];
  readonly samples: Readonly<Record<string, string>>;
  readonly limits: { readonly subject: number; readonly part: number };
  /** 0 when nobody has touched the text yet: the version the first draft names. */
  readonly version: number;
  readonly revision: number;
  /** The edited text in force; null while the default is sent, or when nobody can read it any more. */
  readonly published: EditedMailText | null;
  readonly attention: MailTextAttention | null;
  readonly draft: DraftView | null;
  readonly lastChanged: LastChanged | null;
  /**
   * In how many added languages the mail has a translation: 0 when it is sent in the default language only,
   * null when nobody can count them now.
   */
  readonly translationLanguages: number | null;
}

/** One mail with its default, the text in force and the draft. */
export async function viewMailText(
  deps: MailTextDependencies,
  context: CallContext,
  key: MailTextKey,
): Promise<Result<MailTextView, MailTextFailure>> {
  if (editorOf(context) === null) return err({ code: 'access.denied' });
  const named = namedMail(key);
  if (named === null) return err({ code: 'notifications.mail-text-not-found' });
  const { mailId, stateId, mail, texts } = named;
  const row = await readRow(deps, context.market, named);
  const draft = row === null || row.draft === null ? null : parseEditedText(row.draft.text);
  return ok({
    mailId,
    stateId,
    mail,
    editability: editabilityOf(mailId, mail),
    isEditingOn: deps.policy.isMailTextEditingOn(context.market),
    parts: texts?.parts.map((part) => ({ ...part, ...partChoices(mail, texts, part) })) ?? [],
    samples: texts?.samples ?? {},
    limits: { subject: MAX_SUBJECT_LENGTH, part: MAX_PART_LENGTH },
    version: row?.version ?? 0,
    revision: row?.revision ?? 0,
    published: parseEditedText(row?.published?.text),
    attention: attentionOf(named, row?.published ?? null),
    draft:
      row === null || draft === null || texts === null
        ? null
        : draftView({ mailId, stateId, texts }, row.version, {
            text: draft,
            baseFingerprint: row.draft!.baseFingerprint,
          }),
    lastChanged: await lastChangeOf(deps, context, row),
    translationLanguages: Object.hasOwn(TRANSLATED_MAILS, mailId)
      ? await deps.languages.mailLanguageCount(context, mailKey(mailId, stateId))
      : 0,
  });
}

export type HistoryInput = MailTextKey & {
  /** Below this revision; null for the newest. */
  readonly before: unknown;
};

export interface MailTextHistoryItem {
  readonly revision: number;
  readonly action: MailTextAction;
  readonly changeKind: MailTextChangeKind;
  readonly note: string | null;
  readonly at: Temporal.Instant;
  /** Null: the admin cannot be named any more. */
  readonly byDisplayName: string | null;
  /** What it changed. A default on either side is shown as the code has it today. */
  readonly changes: readonly (ChangedPart & { readonly name: string })[];
}

export interface MailTextHistoryView {
  readonly items: readonly MailTextHistoryItem[];
  /** The `before` of the next page, or null. */
  readonly next: number | null;
}

export interface FindMailTextInput {
  readonly textId: unknown;
}

/** An email and its state, by the names the other reads take. */
export type MailTextName = Pick<NamedMail, 'mailId' | 'stateId'>;

/** Which email a stored text is of: a notice and a System request know the text only by its id. */
export async function findMailText(
  deps: Pick<MailTextDependencies, 'texts' | 'unitOfWork'>,
  context: CallContext,
  { textId }: FindMailTextInput,
): Promise<Result<MailTextName, MailTextFailure>> {
  if (editorOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const id = typeof textId === 'string' ? parseId<'MailText'>(textId) : null;
  if (id?.ok !== true) return err({ code: 'notifications.mail-text-not-found' });
  const read = await deps.unitOfWork.run<MailTextRow | null, never>(
    market,
    async () => ok(await deps.texts.findById(market, id.value)),
    { readOnly: true },
  );
  // A text of an email that is not sent any more has nothing to open.
  const named = read.ok && read.value !== null ? namedMail(read.value) : null;
  return named === null
    ? err({ code: 'notifications.mail-text-not-found' })
    : ok({ mailId: named.mailId, stateId: named.stateId });
}

export const HISTORY_PAGE = 20;

/** Who changed the text in force, when, and which words. */
export async function viewMailTextHistory(
  deps: MailTextDependencies,
  context: CallContext,
  { before, ...key }: HistoryInput,
): Promise<Result<MailTextHistoryView, MailTextFailure>> {
  if (editorOf(context) === null) return err({ code: 'access.denied' });
  const named = namedMail(key);
  if (named === null) return err({ code: 'notifications.mail-text-not-found' });
  if (before !== null && !isVersion(before)) return err(invalid('before', 'range'));
  const { market } = context;
  const { mailId, stateId } = named;
  const texts = defaultMailTexts(mailId, stateId);
  if (texts === null) return ok({ items: [], next: null });
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const row = await deps.texts.find(market, mailId, stateId);
      // One more than the page: the text before its oldest change.
      const page = { before, limit: HISTORY_PAGE + 1 };
      return ok(row === null ? [] : await deps.texts.revisions(market, row.id, page));
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const revisions = read.value;
  const page = revisions.slice(0, HISTORY_PAGE);
  const names =
    page.length === 0
      ? new Map<string, never>()
      : await deps.actors.labelsOf(context, [...new Set(page.map(({ changedBy }) => changedBy))]);
  const nameOf = (part: string) =>
    texts.parts.find(({ id }) => id === part)?.name ??
    `Added paragraph ${part.replace('added-', '')}`;
  return ok({
    items: page.map((item, index) => {
      const was = textOrDefault(revisions[index + 1]?.text ?? null, texts);
      const is = textOrDefault(item.text, texts);
      return {
        revision: item.revision,
        action: item.action,
        changeKind: item.changeKind,
        note: item.note,
        at: item.changedAt,
        byDisplayName: names.get(item.changedBy)?.displayName ?? null,
        changes: [
          ...changedParts(was, is).map((change) => ({ ...change, name: nameOf(change.part) })),
          ...movedPlaces(was, is).map(({ part, before, after }) => ({
            part,
            name: `Place of added paragraph ${part.replace('added-', '')}`,
            before: `After ${nameOf(before)}`,
            after: `After ${nameOf(after)}`,
          })),
        ],
      };
    }),
    next: revisions.length > HISTORY_PAGE ? page.at(-1)!.revision : null,
  });
}
