import type { CallContext, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { needsHumanReview } from '@mondapac/translation-kit';
import { TranslationCarriedOver } from '../domain/audit';
import {
  SUPPORTED_LANGUAGES,
  type SupportedLanguage,
  type SupportedLanguageCode,
} from '../domain/supported-languages';
import { isApproved, isByOwnerOrder, type SyncKey } from '../domain/translation';
import { judgeSave } from './judge';
import type { CatalogueKey, TranslationRecord } from './ports/translation.repository';
import type { KeyMove } from './ports/translation-manifest-source';
import type { TranslationsDependencies } from './translations-dependencies';

// A release may cut one text of the code into several (a mail into its parts: email texts plan
// PR 0.1). The key sync then carries the translations of the old key over to the new ones, once: in
// the unit that inserts the new keys and makes the old one Obsolete. A text keeps its status, its
// author and its approver. Nothing is ever raised: a piece that today's checks refuse, or that would
// now need an approval it does not have, stays Missing, and the reader gets English.

/** A translation to write for a new key, copied from the old key's row. */
export interface CarriedText {
  readonly row: TranslationRecord;
  readonly key: SyncKey;
  readonly text: string;
  readonly sensitive: boolean;
}

/** What `carryTexts` needs, read before the old key becomes Obsolete. */
export async function textsToCarry(
  deps: TranslationsDependencies,
  market: MarketContext,
  move: KeyMove,
  current: readonly CatalogueKey[],
  inserted: readonly SyncKey[],
): Promise<readonly CarriedText[]> {
  const from = current.find((entry) => entry.key === move.from);
  if (from?.state !== 'active' || from.fingerprint !== move.fingerprint) return [];
  // Holds the old key until the unit ends: a save under way finishes first and is read below.
  if (!(await deps.translations.holdKey(market, move.from, move.fingerprint))) return [];
  const fresh = new Map(inserted.map((entry) => [entry.key, entry]));
  const carried: CarriedText[] = [];
  for (const language of SUPPORTED_LANGUAGES) {
    const row = await deps.translations.find(market, language.code, move.from);
    if (row === null || row.status === 'obsolete') continue;
    // A text for other English is Changed; one that is not would come out newer than it is.
    if (row.status !== 'changed' && row.englishFingerprint !== move.fingerprint) continue;
    for (const [name, text] of move.split(row.text) ?? []) {
      const key = fresh.get(name);
      const sensitive = key === undefined ? null : judgePiece(row, language, key, text);
      if (key !== undefined && sensitive !== null) carried.push({ row, key, text, sensitive });
    }
  }
  return carried;
}

/** Whether a piece is sensitive; null when it may not take over what the whole text had. */
function judgePiece(
  row: TranslationRecord,
  language: SupportedLanguage,
  key: SyncKey,
  text: string,
): boolean | null {
  const judged = judgeSave({
    language: language.code,
    key: key.key,
    kind: key.kind,
    english: key.english,
    text,
    pluralCategories: language.pluralCategories,
    asDraft: false,
  });
  if (!judged.ok) return null;
  const { sensitive } = judged.value;
  return row.status === 'reviewed' && sensitive && !isApproved(row) ? null : sensitive;
}

/** Writes the carried texts; the new keys exist by now. Answers how many were written. */
export async function carryTexts(
  deps: TranslationsDependencies,
  context: CallContext,
  carried: readonly CarriedText[],
): Promise<number> {
  let written = 0;
  for (const piece of carried) {
    const { row } = piece;
    const id = deps.ids.next<'Translation'>();
    if (!(await carryOne(deps, context.market, id, piece))) continue;
    await deps.audit.record(
      context,
      TranslationCarriedOver.entry(id, {
        after: {
          from: row.id,
          language: row.language as SupportedLanguageCode,
          status: row.status,
          author: row.ai === null ? 'person' : 'ai',
        },
      }),
    );
    written += 1;
  }
  return written;
}

async function carryOne(
  deps: TranslationsDependencies,
  market: MarketContext,
  id: Id<'Translation'>,
  { row, key, text, sensitive }: CarriedText,
): Promise<boolean> {
  // A Changed text was written for older English: it keeps saying so.
  const englishFingerprint = row.status === 'changed' ? row.englishFingerprint : key.fingerprint;
  const approved = row.status === 'reviewed' && isApproved(row);
  // An approved text has the history it earned: saved by its author, then approved.
  const first = !approved ? row.status : row.ai === null ? 'needs-approval' : 'draft';
  const revision = (version: number, at: Temporal.Instant) => ({
    id: deps.ids.next<'TranslationRevision'>(),
    translationId: id,
    language: row.language,
    key: key.key,
    version,
    text,
    englishFingerprint,
    changedAt: at,
  });
  const saved = await deps.translations.insert(
    market,
    {
      ...row,
      id,
      key: key.key,
      text,
      status: first,
      englishFingerprint,
      sensitive,
      version: 1,
      approvedByAccountId: row.status === 'changed' ? row.approvedByAccountId : null,
      approvedByOrder: row.status === 'changed' ? row.approvedByOrder : null,
      // The new key may be one that a specialist reads, where the old one was not.
      needsHumanReview:
        row.needsHumanReview ||
        (row.ai !== null &&
          needsHumanReview({ key: key.key, english: key.english, doubts: row.ai.doubts })),
    },
    {
      ...revision(1, row.updatedAt),
      action: 'save',
      // The history of a model's text always starts as a draft.
      status: row.ai === null ? first : 'draft',
      changedBy: row.authorAccountId,
      ai: row.ai,
    },
  );
  if (!saved || !approved) return saved;
  return deps.translations.update(
    market,
    {
      id,
      expectedVersion: 1,
      text,
      status: 'reviewed',
      englishFingerprint,
      sensitive,
      authorAccountId: row.authorAccountId,
      ai: row.ai,
      approvedByAccountId: row.approvedByAccountId,
      approvedByOrder: row.approvedByOrder,
      at: row.updatedAt,
    },
    {
      ...revision(2, row.updatedAt),
      action: 'approve',
      status: 'reviewed',
      changedBy: row.approvedByAccountId,
      changedByOrder: row.approvedByOrder,
      ai: null,
    },
  );
}
