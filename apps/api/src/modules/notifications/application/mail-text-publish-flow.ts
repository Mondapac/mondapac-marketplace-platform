import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { ConsumedStepUp } from '../../../platform/authz';
import type { ChangeReviewValues } from '../../../platform/change-review/change-review';
import {
  checkEditedText,
  defaultEdit,
  defaultFingerprint,
  parseEditedText,
  type EditedMailText,
} from '../../../platform/mail/texts/edited-text';
import {
  NOTIFICATIONS_MAIL_TEXT_PUBLISH_STEP_UP,
  NOTIFICATIONS_MAIL_TEXT_RETURN_STEP_UP,
} from '../contracts/step-up';
import { MailTextPublished, MailTextsReturned } from '../domain/audit';
import { MailTextChangedEvent, MailTextsReturnedEvent } from '../domain/events';
import {
  MAIL_TEXT_CHANGE_KINDS,
  MAX_NOTE_LENGTH,
  PUBLISHES_PER_HOUR,
  type MailTextAction,
  type MailTextChangeKind,
  type MailTextRow,
  type StoredMailText,
} from '../domain/mail-text';
import {
  changedParts,
  movedParagraphs,
  isSameText,
  keepsTranslations,
  mailTextProofSubject,
  textOrDefault,
  type ChangedPart,
} from './mail-text-words';
import {
  editableMail,
  editorOf,
  invalid,
  isVersion,
  type MailTextDependencies,
  type MailTextFailure,
  type MailTextKey,
} from './mail-text-editing';
import type { MailTextInForce, MailTextWrite } from './ports/mail-text-admin.repository';

// Putting a text in force. It is the one thing here that readers of a mail notice, so it asks for a
// two-step code, is counted, told to every publisher and, where the Market asks for it, looked at by a
// second admin (Admin Inbox › System requests).

export const MAIL_TEXT_REVIEW_AREA = 'content';
export const MAIL_TEXT_SUBJECT_KIND = 'notifications.mail-text';

export type PublishInput = MailTextKey & {
  readonly expectedVersion: unknown;
  readonly changeKind: unknown;
  readonly note: unknown;
};

export interface PublishView {
  readonly version: number;
  readonly revision: number;
  /** The number of the System request, when a second admin looks at it. */
  readonly requestNumber: number | null;
}

const HOUR = { hours: 1 } as const;

const isChangeKind = (value: unknown): value is MailTextChangeKind =>
  (MAIL_TEXT_CHANGE_KINDS as readonly unknown[]).includes(value);

/** The note without the space around it, null for none; undefined when it may not be kept. */
function noteOf(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return undefined;
  const note = value.trim();
  if (note === '') return null;
  return note.length > MAX_NOTE_LENGTH || /[^\P{C}\n]/u.test(note) ? undefined : note;
}

interface InForceChange {
  readonly action: MailTextAction;
  readonly text: StoredMailText | null;
  readonly changeKind: MailTextChangeKind;
  readonly note: string | null;
  readonly proof: ConsumedStepUp | null;
  readonly requestId: Id<'SystemRequest'> | null;
}

/** The history, the audit row and the event of a text in force that changed, in its open unit. */
async function recordChange(
  deps: MailTextDependencies,
  context: CallContext,
  { id, version, revision }: MailTextInForce,
  { action, text, changeKind, note, proof, requestId }: InForceChange,
  write: MailTextWrite,
): Promise<void> {
  await deps.texts.addRevision(
    context.market,
    id,
    { revision, action, text, changeKind, note },
    write,
  );
  await deps.audit.record(
    context,
    MailTextPublished.entry(id, {
      before: { version: version - 1, revision: revision - 1 },
      after: {
        version,
        revision,
        kind: action,
        changeKind,
        requestId,
        stepUpSessionId: proof?.sessionId ?? null,
        stepUpVerifiedAt: proof?.verifiedAt ?? null,
      },
    }),
  );
  await deps.outbox.append(context, [
    MailTextChangedEvent.record({
      aggregateId: id,
      aggregateVersion: version,
      occurredAt: write.at,
      payload: { revision, action, changeKind },
    }),
  ]);
}

/** Puts a text in force from the version that was read; null when the row is no longer at it. */
export async function putInForce(
  deps: MailTextDependencies,
  context: CallContext,
  row: MailTextRow,
  change: InForceChange,
  keepsDraft: boolean,
  write: MailTextWrite,
): Promise<MailTextInForce | null> {
  if (!(await deps.texts.setPublished(context.market, row, change.text, keepsDraft, write))) {
    return null;
  }
  const next = {
    id: row.id,
    mailId: row.mailId,
    version: row.version + 1,
    revision: row.revision + 1,
  };
  await recordChange(deps, context, next, change, write);
  return next;
}

/** The most bytes of words a review carries; its own limit is 10,240 for both sides. */
const MAX_REVIEW_BYTES = 9000;

/** The longest text one value of a review may have; a longer one is shown in pieces. */
const MAX_REVIEW_TEXT = 500;
/** How much of each text is shown, the most that fits; the names of the parts always are. */
const REVIEW_CUTS = [Infinity, 400, 200, 100, 40, 10, 0];
const CUT_MARK = '\u2026 [shortened]';

/** Where a cut text starts: a little before the first sign that the other side does not have. */
function firstChange({ before, after }: ChangedPart): number {
  const [old, now] = [[...(before ?? '')], [...(after ?? '')]];
  const at = now.findIndex((sign, n) => sign !== old[n]);
  return Math.max(0, (at === -1 ? now.length : at) - 5);
}

function reviewText(
  words: string | null,
  cut: number,
  from: number,
): string | null | readonly string[] {
  if (words === null) return null;
  const signs = [...words];
  if (signs.length > cut) {
    return `${from > 0 ? '\u2026 ' : ''}${signs.slice(from, from + cut).join('')}${CUT_MARK}`;
  }
  return signs.length <= MAX_REVIEW_TEXT
    ? words
    : [signs.slice(0, MAX_REVIEW_TEXT).join(''), signs.slice(MAX_REVIEW_TEXT).join('')];
}

/**
 * What the second admin sees; the reverter reads the revisions. Words that do not fit are cut where the
 * reader sees it, and `isShortened` says to read them in the history: a review never hides a part.
 */
export function reviewValues(
  row: Pick<MailTextRow, 'mailId' | 'stateId' | 'revision'>,
  changes: readonly ChangedPart[],
  moved: ReturnType<typeof movedParagraphs>,
  changeKind: MailTextChangeKind,
): { readonly before: ChangeReviewValues; readonly after: ChangeReviewValues } {
  const valuesAt = (cut: number) => {
    const side = (revision: number, words: 'before' | 'after') => ({
      email: row.mailId,
      state: row.stateId,
      revision,
      // "Small fix" keeps the translations: the second admin judges that too.
      ...(words === 'after' ? { changeKind } : {}),
      ...(cut === Infinity || words === 'before' ? {} : { isShortened: true }),
      ...(moved === null ? {} : { paragraphs: moved[words] }),
      texts: Object.fromEntries(
        changes.map((change) => [change.part, reviewText(change[words], cut, firstChange(change))]),
      ),
    });
    return { before: side(row.revision, 'before'), after: side(row.revision + 1, 'after') };
  };
  const fits = (cut: number) =>
    Buffer.byteLength(JSON.stringify(valuesAt(cut))) <= MAX_REVIEW_BYTES;
  return valuesAt(REVIEW_CUTS.find(fits) ?? 0);
}

/**
 * Publishes the saved draft of the version the screen read. The admin's two-step code is for exactly
 * these words, and is spent in the unit that puts them in force.
 */
export async function publishMailText(
  deps: MailTextDependencies,
  context: CallContext,
  { expectedVersion, changeKind, note: sentNote, ...key }: PublishInput,
): Promise<Result<PublishView, MailTextFailure>> {
  const by = editorOf(context);
  if (by === null) return err({ code: 'access.denied' });
  const named = editableMail(key);
  if (!named.ok) return named;
  const { mailId, stateId, texts } = named.value;
  if (!isVersion(expectedVersion)) return err(invalid('expectedVersion', 'range'));
  if (!isChangeKind(changeKind)) return err(invalid('changeKind', 'value'));
  const note = noteOf(sentNote);
  if (note === undefined) return err(invalid('note', 'format'));
  const { market } = context;
  if (!deps.policy.isMailTextEditingOn(market)) {
    return err({ code: 'notifications.mail-text-editing-off' });
  }
  const write = { at: deps.clock.now(), by };
  return deps.unitOfWork.run<PublishView, MailTextFailure>(market, async () => {
    const row = await deps.texts.find(market, mailId, stateId);
    if ((row?.version ?? 0) !== expectedVersion) return err({ code: 'notifications.conflict' });
    if (row === null || row.draft === null)
      return err({ code: 'notifications.mail-text-no-draft' });
    const checked = checkEditedText(mailId, stateId, row.draft.text);
    if (!checked.fits) {
      return err({ code: 'notifications.mail-text-problems', problems: checked.problems });
    }
    const baseFingerprint = defaultFingerprint(texts);
    if (row.draft.baseFingerprint !== baseFingerprint) {
      return err({ code: 'notifications.mail-text-default-changed' });
    }
    const draft = parseEditedText(checked.edit)!;
    const isDefault = isSameText(draft, defaultEdit(texts));
    const inForce = textOrDefault(row.published, texts);
    // The same words again are worth a publish only when the default under them changed: "Keep my text".
    const isKept = row.published !== null && row.published.baseFingerprint !== baseFingerprint;
    if (isDefault ? row.published === null : isSameText(draft, inForce) && !isKept) {
      return err({ code: 'notifications.mail-text-unchanged' });
    }
    if (changeKind === 'small-fix' && !keepsTranslations(inForce, draft)) {
      return err({ code: 'notifications.mail-text-not-a-small-fix' });
    }
    const recent = await deps.texts.publishedSince(
      market,
      by,
      write.at.subtract(HOUR),
      PUBLISHES_PER_HOUR,
    );
    if (recent.length >= PUBLISHES_PER_HOUR) {
      return err({ code: 'notifications.mail-text-limit', retryAt: recent.at(-1)!.add(HOUR) });
    }
    const spent = await deps.stepUp.consume(
      context,
      NOTIFICATIONS_MAIL_TEXT_PUBLISH_STEP_UP,
      mailTextProofSubject(row, draft),
    );
    if (!spent.ok) return spent;
    const published = await putInForce(
      deps,
      context,
      row,
      {
        action: isDefault ? 'reset' : 'published',
        text: isDefault ? null : { text: draft, baseFingerprint },
        changeKind,
        note,
        proof: spent.value,
        requestId: null,
      },
      false,
      write,
    );
    if (published === null) return err({ code: 'notifications.conflict' });
    const review = await deps.review.openReview(context, {
      area: MAIL_TEXT_REVIEW_AREA,
      subjectKind: MAIL_TEXT_SUBJECT_KIND,
      subjectRef: row.id,
      ...reviewValues(
        row,
        changedParts(inForce, draft),
        movedParagraphs(inForce, draft),
        changeKind,
      ),
      note,
      risk: 'high',
    });
    if (!review.ok) return review;
    const { version, revision } = published;
    return ok({ version, revision, requestNumber: review.value?.number ?? null });
  });
}

/** Room for every mail of the registry, one after the other. */
const RETURN_TIMEOUT_MS = 30_000;

/**
 * The emergency return: every edited text out of force at once, whatever the Market's switch says and
 * without the hourly limit. Drafts stay. Needs a two-step code of its own.
 */
export async function returnAllMailTexts(
  deps: MailTextDependencies,
  context: CallContext,
): Promise<Result<{ readonly mails: number }, MailTextFailure>> {
  const by = editorOf(context);
  if (by === null) return err({ code: 'access.denied' });
  const { market } = context;
  const write = { at: deps.clock.now(), by };
  return deps.unitOfWork.run<{ readonly mails: number }, MailTextFailure>(
    market,
    async () => {
      const spent = await deps.stepUp.consume(context, NOTIFICATIONS_MAIL_TEXT_RETURN_STEP_UP);
      if (!spent.ok) return spent;
      const { sessionId, verifiedAt } = spent.value;
      const emptied = await deps.texts.emptyPublished(market, write);
      for (const text of emptied) {
        await recordChange(
          deps,
          context,
          text,
          {
            action: 'all-reset',
            text: null,
            changeKind: 'meaning-changed',
            note: null,
            proof: spent.value,
            requestId: null,
          },
          write,
        );
      }
      const id = deps.ids.next<'MailTextsReturn'>();
      const mails = emptied.length;
      await deps.audit.record(
        context,
        MailTextsReturned.entry(id, {
          after: { mails, stepUpSessionId: sessionId, stepUpVerifiedAt: verifiedAt },
        }),
      );
      const [first] = emptied;
      if (first !== undefined) {
        await deps.outbox.append(context, [
          MailTextsReturnedEvent.record({
            aggregateId: id,
            aggregateVersion: 1,
            occurredAt: write.at,
            payload: { mails, text: first.id, revision: first.revision },
          }),
        ]);
      }
      return ok({ mails });
    },
    { timeoutMs: RETURN_TIMEOUT_MS },
  );
}

/** The words of a stored text that still fits its mail, or null: the default is what is left. */
export function fittingText(
  row: Pick<MailTextRow, 'mailId' | 'stateId'>,
  stored: StoredMailText | null,
): (StoredMailText & { readonly text: EditedMailText }) | null {
  if (stored === null) return null;
  const checked = checkEditedText(row.mailId, row.stateId, stored.text);
  return checked.fits ? { text: checked.edit, baseFingerprint: stored.baseFingerprint } : null;
}
