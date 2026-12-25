import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import { isHumanOnlyText } from '@mondapac/translation-kit';
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from '../domain/supported-languages';
import { judgeSave, type SyncKey } from '../domain/translation';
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

/** What `carryTexts` needs, read before the old keys become Obsolete. */
export async function textsToCarry(
  deps: TranslationsDependencies,
  market: MarketContext,
  moves: readonly KeyMove[],
  current: readonly CatalogueKey[],
  inserted: readonly SyncKey[],
): Promise<readonly CarriedText[]> {
  const old = new Map(current.map((entry) => [entry.key, entry]));
  const fresh = new Map(inserted.map((entry) => [entry.key, entry]));
  const due: KeyMove[] = [];
  for (const move of moves) {
    const from = old.get(move.from);
    if (from?.state !== 'active' || from.fingerprint !== move.fingerprint) continue;
    // Holds the old key until the unit ends: a save under way finishes first and is read below.
    if (await deps.translations.holdKey(market, move.from, move.fingerprint)) due.push(move);
  }
  if (due.length === 0) return [];
  const carried: CarriedText[] = [];
  for (const language of SUPPORTED_LANGUAGES) {
    const rows = await deps.translations.findMany(
      market,
      language.code,
      due.map((move) => move.from),
    );
    for (const row of rows) {
      if (row.status === 'obsolete') continue;
      const pieces = due.find((move) => move.from === row.key)?.split(row.text) ?? null;
      for (const [name, text] of pieces ?? []) {
        const key = fresh.get(name);
        const sensitive = key === undefined ? null : judgePiece(row, language, key, text);
        if (key !== undefined && sensitive !== null) carried.push({ row, key, text, sensitive });
      }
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
  if (row.ai !== null && isHumanOnlyText(key)) return null;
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
  return row.status === 'reviewed' && sensitive && row.approvedByAccountId === null
    ? null
    : sensitive;
}

/** Writes the carried texts; the new keys exist by now. Answers how many were written. */
export async function carryTexts(
  deps: TranslationsDependencies,
  market: MarketContext,
  carried: readonly CarriedText[],
): Promise<number> {
  let written = 0;
  for (const piece of carried) if (await carryOne(deps, market, piece)) written += 1;
  return written;
}

async function carryOne(
  deps: TranslationsDependencies,
  market: MarketContext,
  { row, key, text, sensitive }: CarriedText,
): Promise<boolean> {
  const id = deps.ids.next<'Translation'>();
  // A Changed text was written for older English: it keeps saying so.
  const englishFingerprint = row.status === 'changed' ? row.englishFingerprint : key.fingerprint;
  const approved = row.status === 'reviewed' ? row.approvedByAccountId : null;
  // An approved text has the history it earned: saved by its author, then approved.
  const first = approved === null ? row.status : row.ai === null ? 'needs-approval' : 'draft';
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
  if (!saved || approved === null) return saved;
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
      approvedByAccountId: approved,
      at: row.updatedAt,
    },
    {
      ...revision(2, row.updatedAt),
      action: 'approve',
      status: 'reviewed',
      changedBy: approved,
      ai: null,
    },
  );
}
