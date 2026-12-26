import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  checkEditedText,
  defaultEdit,
  defaultFingerprint,
  mailTextWarnings,
  parseEditedText,
  type EditedMailText,
  type MailTextProblem,
  type MailTextWarning,
} from '../../../platform/mail/texts/edited-text';
import type { MailTexts } from '../../../platform/mail/texts/mail-parts';
import { MailTextDraftDiscarded, MailTextDraftSaved } from '../domain/audit';
import { MAX_DRAFT_BYTES, type MailTextRow } from '../domain/mail-text';
import { mailTextProofSubject, textOrDefault } from './mail-text-words';
import {
  editableMail,
  editorOf,
  invalid,
  isVersion,
  type MailTextDependencies,
  type MailTextFailure,
  type MailTextKey,
  type NamedMail,
} from './mail-text-editing';

/** Where the words of a draft come from. */
export type DraftSource =
  | { readonly from: 'written'; readonly text: unknown }
  | { readonly from: 'default' }
  | { readonly from: 'history'; readonly revision: unknown };

export type SaveDraftInput = MailTextKey & {
  readonly expectedVersion: unknown;
  readonly source: DraftSource;
};

/** A NUL or half a surrogate pair, as JSON writes them: PostgreSQL's jsonb refuses both. */
const UNSTORABLE = /(?<!\\)(?:\\\\)*\\u(?:0000|d[89a-f])/i;

/** A saved draft and what stands between it and the reader of the mail. */
export interface DraftView {
  readonly version: number;
  readonly text: EditedMailText;
  /** The default changed since these words were written: save them again before a publish. */
  readonly isBaseChanged: boolean;
  /** Empty: nothing is wrong with the words. */
  readonly problems: readonly MailTextProblem[];
  readonly warnings: readonly MailTextWarning[];
  /** What the two-step code of its publish is for. */
  readonly publishSubject: string;
}

export function draftView(
  { mailId, stateId, texts }: Pick<NamedMail, 'mailId' | 'stateId'> & { readonly texts: MailTexts },
  version: number,
  { text, baseFingerprint }: { readonly text: EditedMailText; readonly baseFingerprint: string },
): DraftView {
  const checked = checkEditedText(mailId, stateId, text);
  return {
    version,
    text,
    isBaseChanged: baseFingerprint !== defaultFingerprint(texts),
    problems: checked.fits ? [] : checked.problems,
    warnings: mailTextWarnings(mailId, stateId, checked),
    publishSubject: mailTextProofSubject({ mailId, stateId, version }, text),
  };
}

/**
 * Saves a draft from the version the screen read. Any words may be saved, whatever is wrong with them:
 * the answer says what, and a publish refuses it. What is sent does not change.
 */
export async function saveDraft(
  deps: MailTextDependencies,
  context: CallContext,
  { expectedVersion, source, ...key }: SaveDraftInput,
): Promise<Result<DraftView, MailTextFailure>> {
  const by = editorOf(context);
  if (by === null) return err({ code: 'access.denied' });
  const named = editableMail(key);
  if (!named.ok) return named;
  const { mailId, stateId, texts } = named.value;
  if (!isVersion(expectedVersion)) return err(invalid('expectedVersion', 'range'));
  const written = source.from === 'written' ? parseEditedText(source.text) : null;
  if (source.from === 'written') {
    if (written === null) return err(invalid('text', 'format'));
    const json = JSON.stringify(written);
    if (Buffer.byteLength(json) > MAX_DRAFT_BYTES) return err(invalid('text', 'length'));
    if (UNSTORABLE.test(json)) return err(invalid('text', 'format'));
  }
  const fromRevision = source.from === 'history' ? source.revision : null;
  if (source.from === 'history' && !isVersion(fromRevision)) {
    return err(invalid('revision', 'range'));
  }
  const { market } = context;
  const write = { at: deps.clock.now(), by };
  return deps.unitOfWork.run<DraftView, MailTextFailure>(market, async () => {
    const row = await deps.texts.find(market, mailId, stateId);
    if ((row?.version ?? 0) !== expectedVersion) return err({ code: 'notifications.conflict' });
    let text = written ?? defaultEdit(texts);
    let baseFingerprint = defaultFingerprint(texts);
    if (isVersion(fromRevision)) {
      const kept = row === null ? null : await deps.texts.revision(market, row.id, fromRevision);
      if (kept === null) return err({ code: 'notifications.mail-text-not-found' });
      text = textOrDefault(kept.text, texts);
      // Written against an older default: the admin looks at it before it can be published again.
      baseFingerprint = kept.text?.baseFingerprint ?? baseFingerprint;
    }
    const draft = { text, baseFingerprint };
    const id = row?.id ?? deps.ids.next<'MailText'>();
    const saved =
      row === null
        ? await deps.texts.create(market, { id, mailId, stateId, draft }, write)
        : await deps.texts.setDraft(market, row, draft, write);
    if (!saved) return err({ code: 'notifications.conflict' });
    const version = expectedVersion + 1;
    await deps.audit.record(
      context,
      MailTextDraftSaved.entry(id, {
        before: { version: expectedVersion },
        after: {
          version,
          source: source.from,
          fromRevision: isVersion(fromRevision) ? fromRevision : null,
        },
      }),
    );
    return ok(draftView(named.value, version, draft));
  });
}

export type DiscardDraftInput = MailTextKey & { readonly expectedVersion: unknown };

/** Throws the draft away; without one it changes nothing. */
export async function discardDraft(
  deps: MailTextDependencies,
  context: CallContext,
  { expectedVersion, ...key }: DiscardDraftInput,
): Promise<Result<Pick<MailTextRow, 'version'>, MailTextFailure>> {
  const by = editorOf(context);
  if (by === null) return err({ code: 'access.denied' });
  const named = editableMail(key);
  if (!named.ok) return named;
  const { mailId, stateId } = named.value;
  if (!isVersion(expectedVersion)) return err(invalid('expectedVersion', 'range'));
  const { market } = context;
  const write = { at: deps.clock.now(), by };
  return deps.unitOfWork.run<Pick<MailTextRow, 'version'>, MailTextFailure>(market, async () => {
    const row = await deps.texts.find(market, mailId, stateId);
    if ((row?.version ?? 0) !== expectedVersion) return err({ code: 'notifications.conflict' });
    if (row === null || row.draft === null) return ok({ version: expectedVersion });
    if (!(await deps.texts.setDraft(market, row, null, write))) {
      return err({ code: 'notifications.conflict' });
    }
    const version = row.version + 1;
    await deps.audit.record(
      context,
      MailTextDraftDiscarded.entry(row.id, {
        before: { version: row.version },
        after: { version },
      }),
    );
    return ok({ version });
  });
}
