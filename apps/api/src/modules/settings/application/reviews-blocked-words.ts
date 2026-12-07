import { err, ok, parseId } from '@mondapac/shared-kernel';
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
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { ReviewsBlockedWordAdded, ReviewsBlockedWordRemoved } from '../domain/audit';
import { DEFAULT_BLOCKED_WORD_CATEGORY } from '../domain/blocked-words';
import { SETTINGS_REVIEWS_STEP_UP } from '../contracts/step-up';
import {
  blockedWordLanguage,
  ensureStarterCategories,
  foldBlockedWord,
  markListChanged,
  MAX_WORDS_PER_ADD,
  MAX_WORDS_PER_LANGUAGE,
} from './blocked-words-list';
import type { MarketSettingRepository } from './ports/market-setting.repository';
import type { BlockedWordRecord, BlockedWordRepository } from './ports/blocked-word.repository';
import {
  adminAccountId,
  stepUpFailure,
  type FieldIssue,
  type SettingsFailure,
} from './settings-flow';

// The Market's blocked words as the Reviews page manages them (reviews v2 phase 0, PR 1b; settings
// proposal section 2.4): admins add and remove words per language. Since unified blocked words
// phase 2 these are the Market's ONE live list (`settings.blocked_words`): a word added here goes
// to the starter category Profanity, and the starter words seeded from the Market file show here
// too (and may be removed, owner decision Q1). The words are shown only to admins holding the
// Reviews view key; every other reader gets them through the live snapshot and never shows them.
// Every add and remove asks the admin's fresh two-step code, is audited by the word's row id (no
// free text in the audit row) and moves the list version, with `settings.blocked-words-changed.v1`.

export {
  blockedWordLanguage,
  foldBlockedWord,
  MAX_WORDS_PER_ADD,
  MAX_WORDS_PER_LANGUAGE,
} from './blocked-words-list';

export interface BlockedWordsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly words: BlockedWordRepository;
  /** For the Reviews page lock: adds and removes of one Market run one after the other. */
  readonly settings: MarketSettingRepository;
  readonly audit: AuditWriter;
  readonly stepUp: StepUpProofConsumer;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  /**
   * Called after a change is committed, so this server's snapshot follows at once (the others
   * follow the list version within their refresh time). Never fails the change.
   */
  readonly listChanged?: (market: CallContext['market']) => Promise<void>;
}

export interface BlockedWordView {
  readonly id: Id<'ReviewsBlockedWord'>;
  readonly language: string;
  readonly word: string;
  readonly addedAt: Temporal.Instant;
}

const view = (record: BlockedWordRecord): BlockedWordView => ({
  id: record.id,
  language: record.language,
  word: record.word,
  addedAt: record.addedAt,
});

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
  const result = await deps.unitOfWork.run<AddedBlockedWords, SettingsFailure>(
    context.market,
    async () => {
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
      if (fresh.length === 0) return ok({ added: [], alreadyListed: words.length });
      // Only a change spends the proof: words that are all listed already change nothing.
      const spent = await deps.stepUp.consume(context, SETTINGS_REVIEWS_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      // The Reviews page has no category choice: its words go to Profanity (made here if the
      // Market's starter categories were never seeded).
      const categories = await ensureStarterCategories(deps, context.market, now);
      const category =
        categories.find((row) => row.code === DEFAULT_BLOCKED_WORD_CATEGORY && !row.archived) ??
        categories.find((row) => !row.archived);
      if (category === undefined) return err({ code: 'access.unavailable' as const });
      const added: BlockedWordView[] = [];
      for (const word of fresh) {
        const record: BlockedWordRecord = {
          id: deps.ids.next<'ReviewsBlockedWord'>(),
          language,
          word,
          categoryId: category.id,
          source: 'admin',
          note: null,
          addedAt: now,
          addedBy: adminId,
        };
        if (!(await deps.words.addIfAbsent(context.market, record))) continue;
        await deps.audit.record(context, ReviewsBlockedWordAdded.entry(record.id, {}));
        added.push(view(record));
      }
      if (added.length > 0) await markListChanged(deps, context, now, 'words-added');
      return ok({ added, alreadyListed: words.length - added.length });
    },
  );
  if (result.ok && result.value.added.length > 0) await followChange(deps, context);
  return result;
}

/** This server's snapshot follows a committed change; a failure leaves it to the next refresh. */
async function followChange(deps: BlockedWordsDependencies, context: CallContext): Promise<void> {
  try {
    await deps.listChanged?.(context.market);
  } catch {
    // The periodic refresh reads the list again.
  }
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
  let removed = false;
  const result = await deps.unitOfWork.run<
    { readonly id: Id<'ReviewsBlockedWord'> },
    SettingsFailure
  >(context.market, async () => {
    await deps.settings.lockPage(context.market, 'reviews');
    const live = await deps.words.listLive(context.market);
    // Removing a word that is gone already is the same answer and spends no proof.
    if (!live.some((row) => row.id === id.value)) return ok({ id: id.value });
    const spent = await deps.stepUp.consume(context, SETTINGS_REVIEWS_STEP_UP);
    if (!spent.ok) return err(stepUpFailure(spent.error));
    if (await deps.words.remove(context.market, id.value, now, adminId)) {
      await deps.audit.record(context, ReviewsBlockedWordRemoved.entry(id.value, {}));
      await markListChanged(deps, context, now, 'word-removed');
      removed = true;
    }
    return ok({ id: id.value });
  });
  if (result.ok && removed) await followChange(deps, context);
  return result;
}
