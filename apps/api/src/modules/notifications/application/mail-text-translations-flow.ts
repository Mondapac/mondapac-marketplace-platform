import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  checkEditedText,
  defaultFingerprint,
  defaultMailTexts,
} from '../../../platform/mail/texts/edited-text';
import { TRANSLATED_MAILS } from '../../../platform/mail/texts/mail-registry';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { LanguagesFacade, MailTextInForce } from '../../languages';
import type { MailTextRow } from '../domain/mail-text';
import type { MailTextAdminRepository } from './ports/mail-text-admin.repository';

// The translations of a mail follow its English in force (email texts plan PR 1.3, ADR-0075). This module
// knows the words and their history; `languages` owns the keys and the translations.

export interface MailTextTranslationsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly texts: Pick<
    MailTextAdminRepository,
    'all' | 'findById' | 'revision' | 'lastMeaningChange'
  >;
  readonly languages: Pick<LanguagesFacade, 'syncMailText'>;
}

/** What the translation keys of a mail start with, without the last dot. */
export const translatedMailKey = (mailId: string, stateId: string | null): string =>
  stateId === null ? mailId : `${mailId}.${stateId}`;

const isTranslated = ({ mailId }: MailTextRow): boolean => Object.hasOwn(TRANSLATED_MAILS, mailId);
/** The mail, or its state, left the code. */
const isGone = ({ mailId, stateId }: MailTextRow): boolean =>
  defaultMailTexts(mailId, stateId) === null;

/**
 * Every revision after this one is a small fix. A revision was judged against the default of the node that
 * published it: when that is not the default of this worker, as during a deploy, nothing is known to be small. A
 * reset stores no default, so the one of the text before it tells.
 */
async function sameMeaningSince(
  texts: MailTextTranslationsDependencies['texts'],
  market: MarketContext,
  { id, mailId, stateId, revision, published }: MailTextRow,
): Promise<number> {
  const own = defaultMailTexts(mailId, stateId);
  // Not in the code any more: nothing of it is sent.
  if (own === null) return revision;
  const fingerprint = defaultFingerprint(own);
  if (published === null) {
    const before = await texts.revision(market, id, revision - 1);
    if (before?.text?.baseFingerprint !== fingerprint) return revision;
  }
  // Up to the row's own revision, so that a publish at this moment does not mix two states.
  return texts.lastMeaningChange(market, id, revision, fingerprint);
}

/** The words of a mail that are sent now, as `composeInForce` reads them. */
function inForceOf(row: MailTextRow, since: number): MailTextInForce {
  const mail = translatedMailKey(row.mailId, row.stateId);
  const { revision } = row;
  const base = { mail, revision, sameMeaningSince: since };
  // Not in the code any more: nothing of it is sent, so a paragraph that was added ends too.
  if (!isTranslated(row)) return { ...base, inForce: false, parts: [] };
  if (row.published === null) return { ...base, inForce: true, parts: [] };
  const checked = checkEditedText(row.mailId, row.stateId, row.published.text);
  if (!checked.fits) return { ...base, inForce: false, parts: [] };
  return {
    ...base,
    inForce: true,
    parts: checked.texts.parts.flatMap(({ id, lock, text }) =>
      lock === null ? [{ id, english: text }] : [],
    ),
  };
}

async function follow(
  { texts, languages }: MailTextTranslationsDependencies,
  context: CallContext,
  row: MailTextRow,
  inUnit: <T>(read: () => Promise<T>) => Promise<T>,
): Promise<string> {
  const since = await inUnit(() => sameMeaningSince(texts, context.market, row));
  const synced = await languages.syncMailText(context, inForceOf(row, since));
  return synced.ok ? 'followed' : synced.code;
}

/** A read-only unit of this module; `languages` is asked outside of it. */
const reader =
  ({ unitOfWork }: MailTextTranslationsDependencies, { market }: CallContext) =>
  async <T>(read: () => Promise<T>): Promise<T> => {
    const unit = await unitOfWork.run<T, never>(market, async () => ok(await read()), {
      readOnly: true,
    });
    if (!unit.ok) throw new Error('notifications.follow-mail-texts: the unit was refused');
    return unit.value;
  };

/** `followed`, `skipped` (the mail is sent in English only), or why `languages` refused. */
export type FollowOutcome = string;

/**
 * Hands the text in force of one changed mail to `languages`. It reads the row as it is now, whatever
 * event asked for it, so repeated and late deliveries end in the same state.
 */
export async function followMailText(
  deps: MailTextTranslationsDependencies,
  context: CallContext,
  textId: Id<'MailText'>,
): Promise<FollowOutcome> {
  const inUnit = reader(deps, context);
  const row = await inUnit(() => deps.texts.findById(context.market, textId));
  if (row === null || row.revision === 0 || !isTranslated(row)) return 'skipped';
  return follow(deps, context, row, inUnit);
}

export interface FollowReport {
  readonly followed: number;
  /** Why `languages` refused, one for each such mail: the next run tries them again. */
  readonly refused: readonly FollowOutcome[];
}

/**
 * The same for every mail that was ever published: the texts from before this subscriber, those that
 * no longer fit after a release, those of a mail that left the code, and any event that was lost.
 */
export async function followMailTexts(
  deps: MailTextTranslationsDependencies,
  context: CallContext,
): Promise<Result<FollowReport, never>> {
  const inUnit = reader(deps, context);
  const rows = await inUnit(() => deps.texts.all(context.market));
  let followed = 0;
  const refused: FollowOutcome[] = [];
  for (const row of rows) {
    if (row.revision === 0 || (!isTranslated(row) && !isGone(row))) continue;
    const outcome = await follow(deps, context, row, inUnit);
    if (outcome === 'followed') followed += 1;
    else refused.push(outcome);
  }
  return ok({ followed, refused });
}
