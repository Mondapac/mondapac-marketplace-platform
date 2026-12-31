import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { needsHumanReview } from '@mondapac/translation-kit';
import { TranslationTakenBack } from '../domain/audit';
import { SUPPORTED_LANGUAGES, type SupportedLanguageCode } from '../domain/supported-languages';
import { SITE_KINDS, type KeyKind } from '../domain/translation';
import { judgeReviewed } from './judge';
import { TransactionConflictError } from '../../../platform/unit-of-work/errors';
import type { KeySyncState, StoredText } from './ports/translation.repository';
import type { TranslationsDependencies } from './translations-dependencies';
import { takeTurns } from './take-turns';
import { noteTextChange } from './translations-flow';

// Claim words are looked at when a text is saved or approved, so a list that grows, or a language
// whose list was just checked (`claimWordsCovered`), says nothing about the texts
// that are there already. This judges them again (ADR-0068 decision 1).

const logger = new Logger('ClaimRejudgeFlow');

/** Texts read in one statement; their claim checks take one or two tenths of a second, in turns. */
export const JUDGE_PAGE_TEXTS = 100;
/** Texts taken back per unit of work. */
export const TAKE_BACK_TEXTS = 20;

const MAIL_KINDS: readonly KeyKind[] = ['email'];

/** Attempts of a unit that waited too long for a lock (each waits for seconds by itself). */
const LOCK_ATTEMPTS = 3;

export interface ClaimRejudgeReport {
  readonly judged: number;
  readonly takenBack: number;
}

/**
 * Judges every Reviewed text of the site, its mails and its pages again, in each language whose claim
 * words are covered, and those of the mails in every language, and takes back those that may not stay
 * live. The languages are the registry's,
 * not the ones added to the Market: texts of a removed Draft are kept and return with it.
 *
 * It runs after every key sync, so in each worker start and daily, because a node of the release
 * before may save a text after the first run. The publish gate waits for the end of a run of the
 * running release. A fault throws before that is noted, so the gate stays closed. Null when the
 * catalogue is not at this release: then its own worker judges.
 */
export async function judgeStoredClaims(
  deps: TranslationsDependencies,
  context: CallContext,
  runs = 3,
): Promise<ClaimRejudgeReport | null> {
  const { market } = context;
  const { release } = deps.manifest.current();
  const defaultLanguage = deps.defaults.defaultLanguage(market);

  /** Under the sync lock: where the catalogue stands; null when it is not (or no longer) at this release. */
  const currentState = async (): Promise<KeySyncState | null> => {
    await deps.translations.lockKeySync(market);
    const state = await deps.translations.syncState(market);
    const { recorded, syncing } = state;
    const current = recorded?.release === release && (syncing === null || syncing <= release);
    return current ? state : null;
  };

  const begun = await deps.unitOfWork.run<KeySyncState | null, never>(market, async () =>
    ok(await currentState()),
  );
  if (!begun.ok || begun.value === null) return null;
  const { olderSaves } = begun.value;

  const turn = takeTurns();
  let judged = 0;
  let takenBack = 0;
  for (const { code: language, claimWordsCovered } of SUPPORTED_LANGUAGES) {
    if (language === defaultLanguage) continue;
    // The rules of the mails have words in every language (email texts plan PR 1.3).
    const kinds = claimWordsCovered ? SITE_KINDS : MAIL_KINDS;
    let after: string | null = null;
    for (;;) {
      const page = await readPage(deps, context, language, kinds, after);
      judged += page.length;
      const found: StoredText[] = [];
      for (const text of page) {
        await turn();
        if (judgeReviewed(text.key, text.row) !== null) found.push(text);
      }
      for (let start = 0; start < found.length; start += TAKE_BACK_TEXTS) {
        const batch = found.slice(start, start + TAKE_BACK_TEXTS);
        const moved = await patiently(() =>
          deps.unitOfWork.run<number | null, never>(market, async () =>
            ok(
              (await currentState()) === null
                ? null
                : await takeBack(deps, context, language, batch),
            ),
          ),
        );
        if (!moved.ok || moved.value === null) return null;
        takenBack += moved.value;
      }
      if (page.length < JUDGE_PAGE_TEXTS) break;
      after = page.at(-1)?.key.key ?? null;
    }
  }

  const noted = await deps.unitOfWork.run<boolean | null, never>(market, async () =>
    ok(
      (await currentState()) === null
        ? null
        : await deps.translations.recordClaimsJudged(market, release, olderSaves),
    ),
  );
  if (!noted.ok || noted.value === null) return null;
  logger.log({
    msg: 'languages.stored-claims-judged',
    noted: noted.value,
    release,
    judged,
    takenBack,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  // A node of an older release saved a text meanwhile, perhaps on a page read before: once more. When it
  // goes on, the gate stays closed until the next run.
  if (!noted.value) {
    if (runs > 1) return judgeStoredClaims(deps, context, runs - 1);
    logger.warn({
      msg: 'languages.stored-claims-not-noted',
      release,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
  }
  return { judged, takenBack };
}

/** A slow import may hold a key past the lock timeout: one such wait must not end the whole run. */
async function patiently<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof TransactionConflictError) || attempt === LOCK_ATTEMPTS) throw error;
    }
  }
}

async function readPage(
  deps: TranslationsDependencies,
  { market }: CallContext,
  language: string,
  kinds: readonly KeyKind[],
  after: string | null,
): Promise<readonly StoredText[]> {
  const page = await deps.unitOfWork.run<readonly StoredText[], never>(
    market,
    async () =>
      ok(
        await deps.translations.reviewedPage(market, {
          language,
          kinds,
          after,
          limit: JUDGE_PAGE_TEXTS,
        }),
      ),
    { readOnly: true },
  );
  if (!page.ok) throw new Error('languages.judge-stored-claims: the read failed');
  return page.value;
}

/** Takes these texts back inside the caller's unit; answers how many. */
async function takeBack(
  deps: TranslationsDependencies,
  context: CallContext,
  language: string,
  found: readonly StoredText[],
): Promise<number> {
  const { market } = context;
  const now = deps.clock.now();
  let count = 0;
  for (const { key } of found) {
    // A save and a page sync hold the key too, so the text read below is the one that is live. When
    // the English moved since the page was read, the sync has already made the text Changed.
    if (!(await deps.translations.holdKey(market, key.key, key.fingerprint))) continue;
    const row = await deps.translations.find(market, language, key.key);
    if (row === null || row.status !== 'reviewed') continue;
    const verdict = judgeReviewed(key, row);
    if (verdict === null) continue;
    // A text saved after `now` was read never changes before it was made.
    const at = Temporal.Instant.compare(row.createdAt, now) > 0 ? row.createdAt : now;
    const version = row.version + 1;
    const written = await deps.translations.update(
      market,
      {
        id: row.id,
        expectedVersion: row.version,
        text: row.text,
        status: verdict.status,
        englishFingerprint: row.englishFingerprint,
        sensitive: true,
        authorAccountId: row.authorAccountId,
        ai: verdict.ai,
        approvedByAccountId: null,
        // Raised only, never taken away: a flag that somebody ended meanwhile stays as they left it.
        ...(verdict.ai !== null && needsHumanReview({ ...key, doubts: verdict.ai.doubts })
          ? { needsHumanReview: true }
          : {}),
        at,
      },
      {
        id: deps.ids.next<'TranslationRevision'>(),
        translationId: row.id,
        language,
        key: key.key,
        version,
        action: 'rejudge',
        text: row.text,
        status: verdict.status,
        englishFingerprint: row.englishFingerprint,
        changedAt: at,
        changedBy: null,
        ai: null,
      },
    );
    // Nothing moves a Reviewed text without its key; if something did, this run may not count.
    if (!written) throw new Error('languages.judge-stored-claims: a text moved under its key');
    await deps.audit.record(
      context,
      TranslationTakenBack.entry(row.id, {
        before: { status: row.status },
        after: {
          language: language as SupportedLanguageCode,
          status: verdict.status,
          version,
          author: row.ai === null ? 'person' : 'ai',
        },
      }),
    );
    count += 1;
  }
  // Last, as a save does it, so that neither holds the version while it waits for the other's key.
  if (count > 0) await noteTextChange(deps, market, language, 'site', now);
  return count;
}
