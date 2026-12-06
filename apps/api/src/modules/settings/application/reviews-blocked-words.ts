import { err, ok, parseId, parsePlainText } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { ReviewsBlockedWordAdded, ReviewsBlockedWordRemoved } from '../domain/audit';
import { SETTINGS_REVIEWS_STEP_UP } from '../contracts/step-up';
import type { MarketSettingRepository } from './ports/market-setting.repository';
import type {
  ReviewsBlockedWordRecord,
  ReviewsBlockedWordRepository,
} from './ports/reviews-blocked-word.repository';
import {
  adminAccountId,
  stepUpFailure,
  type FieldIssue,
  type SettingsFailure,
} from './settings-flow';

// The Market's reviews blocked words (reviews v2 phase 0, PR 1b; settings proposal section 2.4):
// admins add and remove words per language; the reviews profanity check holds a review whose title
// or text has a live word of any language (a review may mix languages), together with Market
// config's list. The words are shown only to admins holding the Reviews view key; reviews reads
// them through the facade and never shows them. Every add and remove asks the admin's fresh
// two-step code and is audited by the word's row id (no free text in the audit row).

/** Words one request may add. */
export const MAX_WORDS_PER_ADD = 50;
/** Live words one Market may have in one language. */
export const MAX_WORDS_PER_LANGUAGE = 500;
const WORD_MIN = 2;
const WORD_MAX = 64;

export interface BlockedWordsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly words: ReviewsBlockedWordRepository;
  /** For the Reviews page lock: adds and removes of one Market run one after the other. */
  readonly settings: MarketSettingRepository;
  readonly audit: AuditWriter;
  readonly stepUp: StepUpProofConsumer;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface BlockedWordView {
  readonly id: Id<'ReviewsBlockedWord'>;
  readonly language: string;
  readonly word: string;
  readonly addedAt: Temporal.Instant;
}

const view = (record: ReviewsBlockedWordRecord): BlockedWordView => ({
  id: record.id,
  language: record.language,
  word: record.word,
  addedAt: record.addedAt,
});

/** An ISO 639 language code (2 or 3 lower-case letters) that Intl knows as a language. */
export function blockedWordLanguage(value: unknown): string | null {
  if (typeof value !== 'string' || !/^[a-z]{2,3}$/.test(value)) return null;
  try {
    return Intl.getCanonicalLocales(value)[0] === value ? value : null;
  } catch {
    return null;
  }
}

/**
 * The stored form of a word: compatibility forms folded (NFKC), lower case, trimmed, inner spaces
 * single; 2 to 64 characters, no invisible or control character. Null when it is not a word.
 */
export function foldBlockedWord(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const folded = value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
  const length = Array.from(folded).length;
  if (length < WORD_MIN || length > WORD_MAX) return null;
  return parsePlainText(folded).ok ? folded : null;
}

/** The live words, by language then word (the caller holds the Reviews view key). */
export async function viewBlockedWords(
  deps: Pick<BlockedWordsDependencies, 'unitOfWork' | 'words'>,
  context: CallContext,
): Promise<Result<readonly BlockedWordView[], SettingsFailure>> {
  return deps.unitOfWork.run<readonly BlockedWordView[], SettingsFailure>(
    context.market,
    async () => ok((await deps.words.listLive(context.market)).map(view)),
    { readOnly: true },
  );
}

/** Every live word of the Market, any language, for the reviews check (null: unreadable). */
export async function readBlockedWords(
  deps: Pick<BlockedWordsDependencies, 'unitOfWork' | 'words'>,
  context: CallContext,
): Promise<readonly string[] | null> {
  try {
    const read = await deps.unitOfWork.run(
      context.market,
      async () => ok((await deps.words.listLive(context.market)).map((row) => row.word)),
      { readOnly: true },
    );
    return read.ok ? Object.freeze([...new Set(read.value)]) : null;
  } catch {
    return null;
  }
}

export interface AddBlockedWordsInput {
  readonly language?: unknown;
  /** 1 to 50 words or short phrases. */
  readonly words?: unknown;
}

export interface AddedBlockedWords {
  /** The words newly added (one already live in the language is not added again). */
  readonly added: readonly BlockedWordView[];
  /** How many of the words asked for were live already. */
  readonly alreadyListed: number;
}

/** Words added to one language, all or nothing, with the admin's fresh two-step code. */
export async function addBlockedWords(
  deps: BlockedWordsDependencies,
  context: CallContext,
  input: AddBlockedWordsInput,
): Promise<Result<AddedBlockedWords, SettingsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const fields: FieldIssue[] = [];
  const language = blockedWordLanguage(input?.language);
  if (language === null) fields.push({ path: 'language', code: 'value' });
  const raw = input?.words;
  const words: string[] = [];
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_WORDS_PER_ADD) {
    fields.push({ path: 'words', code: 'length' });
  } else {
    raw.forEach((item: unknown, index) => {
      const word = foldBlockedWord(item);
      if (word === null) fields.push({ path: `words.${index}`, code: 'value' });
      else if (!words.includes(word)) words.push(word);
    });
  }
  if (fields.length > 0 || language === null) return err({ code: 'validation.failed', fields });

  const now = deps.clock.now();
  return deps.unitOfWork.run<AddedBlockedWords, SettingsFailure>(context.market, async () => {
    await deps.settings.lockPage(context.market, 'reviews');
    const live = (await deps.words.listLive(context.market)).filter(
      (row) => row.language === language,
    );
    const fresh = words.filter((word) => !live.some((row) => row.word === word));
    if (live.length + fresh.length > MAX_WORDS_PER_LANGUAGE) {
      return err({
        code: 'validation.failed' as const,
        fields: [{ path: 'words', code: 'too-many' }],
      });
    }
    // Only a change spends the proof: words that are all listed already change nothing.
    if (fresh.length > 0) {
      const spent = await deps.stepUp.consume(context, SETTINGS_REVIEWS_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
    }
    const added: BlockedWordView[] = [];
    for (const word of fresh) {
      const record: ReviewsBlockedWordRecord = {
        id: deps.ids.next<'ReviewsBlockedWord'>(),
        language,
        word,
        addedAt: now,
        addedBy: adminId,
      };
      if (!(await deps.words.addIfAbsent(context.market, record))) continue;
      await deps.audit.record(context, ReviewsBlockedWordAdded.entry(record.id, {}));
      added.push(view(record));
    }
    return ok({ added, alreadyListed: words.length - added.length });
  });
}

/** One live word removed, with the admin's fresh two-step code. */
export async function removeBlockedWord(
  deps: BlockedWordsDependencies,
  context: CallContext,
  input: { readonly id?: unknown },
): Promise<Result<{ readonly id: Id<'ReviewsBlockedWord'> }, SettingsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const id = typeof input?.id === 'string' ? parseId<'ReviewsBlockedWord'>(input.id) : null;
  if (id === null || !id.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'id', code: 'format' }] });
  }
  const now = deps.clock.now();
  return deps.unitOfWork.run<{ readonly id: Id<'ReviewsBlockedWord'> }, SettingsFailure>(
    context.market,
    async () => {
      await deps.settings.lockPage(context.market, 'reviews');
      const live = await deps.words.listLive(context.market);
      // Removing a word that is gone already is the same answer and spends no proof.
      if (!live.some((row) => row.id === id.value)) return ok({ id: id.value });
      const spent = await deps.stepUp.consume(context, SETTINGS_REVIEWS_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      if (await deps.words.remove(context.market, id.value, now, adminId)) {
        await deps.audit.record(context, ReviewsBlockedWordRemoved.entry(id.value, {}));
      }
      return ok({ id: id.value });
    },
  );
}
