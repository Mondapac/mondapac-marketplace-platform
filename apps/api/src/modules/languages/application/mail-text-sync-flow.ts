import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { fingerprintOf } from '@mondapac/translation-kit';
import { SUPPORTED_LANGUAGES } from '../domain/supported-languages';
import {
  isApproved,
  keepsTranslationsSince,
  NEVER_EDITED,
  planIsEmpty,
  planMailSync,
  type KeySyncPlan,
} from '../domain/translation';
import { judgeSave, needsApprovalCode } from './judge';
import type { FieldIssue } from './languages-flow';
import type { TranslationKeyRecord, TranslationRecord } from './ports/translation.repository';
import type { TranslationsDependencies } from './translations-dependencies';
import { CATALOGUE_BATCH_WINDOW_MS } from './translations-flow';

// The translations follow the English of a mail that an admin put in force (email texts plan PR 1.3,
// ADR-0075). `notifications` says which text is in force; here its keys take over the words, and the
// translations either become Changed or, after a small fix, go on with the new words.

const logger = new Logger('MailTextSyncFlow');

/** What the keys of a mail start with, without the dot: `<mail id>`, or `<mail id>.<state id>`. */
const MAIL = /^(?=.{3,140}$)[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/u;
const PART = /^[a-z][a-z0-9-]{0,63}$/u;
/** More than an edited text may have (`edited-text.ts`). */
const MAX_PARTS = 60;
const MAX_ENGLISH = 2000;
const LANGUAGE_CODES: readonly string[] = SUPPORTED_LANGUAGES.map(({ code }) => code);

export interface MailTextSyncInput {
  readonly mail: unknown;
  /** The last revision of the text of the mail. */
  readonly revision: unknown;
  /** Every revision after this one is a small fix; the revision itself when its meaning changed. */
  readonly sameMeaningSince: unknown;
  /** False: the text of the revision does not fit the code, so the default is sent. */
  readonly inForce: unknown;
  /** Every part that an admin may write, with its words in force; empty while the default is sent. */
  readonly parts: unknown;
}

export interface MailTextSyncReport {
  /**
   * `late`: a newer revision is followed already. `older-release`: a newer release has its keys here.
   * `catalogue-behind`: the keys of this release are not all here yet.
   */
  readonly outcome: 'synced' | 'up-to-date' | 'late' | 'older-release' | 'catalogue-behind';
  /** Texts whose English is another one now. */
  readonly moved: number;
  /** Translations that a small fix kept. */
  readonly kept: number;
}

export type MailTextSyncFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] };

interface MailTextInForce {
  readonly mail: string;
  readonly revision: number;
  readonly sameMeaningSince: number;
  readonly inForce: boolean;
  readonly texts: readonly { key: string; english: string; fingerprint: string }[];
}

const isCount = (value: unknown, least: number): value is number =>
  Number.isSafeInteger(value) && (value as number) >= least && (value as number) < 2 ** 31;

function readInput(input: MailTextSyncInput): Result<MailTextInForce, readonly FieldIssue[]> {
  const fields: FieldIssue[] = [];
  const { mail, revision, sameMeaningSince, inForce, parts } = input ?? {};
  if (typeof mail !== 'string' || !MAIL.test(mail)) fields.push({ path: 'mail', code: 'format' });
  if (!isCount(revision, 1)) fields.push({ path: 'revision', code: 'value' });
  if (!isCount(sameMeaningSince, 0) || sameMeaningSince > (revision as number)) {
    fields.push({ path: 'sameMeaningSince', code: 'value' });
  }
  if (typeof inForce !== 'boolean') fields.push({ path: 'inForce', code: 'type' });
  if (
    !Array.isArray(parts) ||
    parts.length > MAX_PARTS ||
    (inForce === false && parts.length > 0)
  ) {
    fields.push({ path: 'parts', code: 'format' });
  }
  if (fields.length > 0) return err(fields);
  const texts = new Map<string, MailTextInForce['texts'][number]>();
  (parts as readonly unknown[]).forEach((entry, index) => {
    const { id, english } = (entry ?? {}) as { readonly id?: unknown; readonly english?: unknown };
    const key = `${mail as string}.${String(id)}`;
    if (typeof id !== 'string' || !PART.test(id) || texts.has(key)) {
      fields.push({ path: `parts.${index}.id`, code: 'format' });
    } else if (
      typeof english !== 'string' ||
      english.trim() === '' ||
      english.length > MAX_ENGLISH
    ) {
      fields.push({ path: `parts.${index}.english`, code: 'format' });
    } else {
      texts.set(key, { key, english, fingerprint: fingerprintOf(english) });
    }
  });
  return fields.length > 0
    ? err(fields)
    : ok({
        mail: mail as string,
        revision: revision as number,
        sameMeaningSince: sameMeaningSince as number,
        inForce: inForce as boolean,
        texts: [...texts.values()],
      });
}

/**
 * Makes the keys of one mail follow its text in force. Under the Market's key-sync lock, like a release
 * sync: the parts an admin may write take over the words and are marked as edited, a paragraph that was added
 * gets a key, and every other edited key of the mail goes back to the code's English or, when the code
 * has none, becomes Obsolete. A translation of other English becomes Changed; after small fixes alone a live
 * one goes on with the new words. A Changed text is never revived.
 *
 * Deliveries may come twice, late and in any order: an older revision than the followed one changes
 * nothing, and the same one again finds everything done. Rule `system`.
 */
export async function syncMailText(
  deps: TranslationsDependencies,
  context: CallContext,
  input: MailTextSyncInput,
): Promise<Result<MailTextSyncReport, MailTextSyncFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const parsed = readInput(input);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.error });
  const next = parsed.value;
  const { market } = context;
  const nothing = (outcome: MailTextSyncReport['outcome']) => ok({ outcome, moved: 0, kept: 0 });

  const result = await deps.unitOfWork.run<MailTextSyncReport, MailTextSyncFailure>(
    market,
    async () => {
      await deps.translations.lockKeySync(market);
      const { recorded, syncing } = await deps.translations.syncState(market);
      const { release } = deps.manifest.current();
      // A worker of the release before may read the text against parts that the code no longer has.
      if (Math.max(recorded?.release ?? 0, syncing ?? 0) > release) return nothing('older-release');
      // The keys may still hold the default of the release before: a small fix of the new default would
      // keep translations of the old one.
      if (recorded?.release !== release || syncing !== null) return nothing('catalogue-behind');
      const followed = await deps.translations.followedMailText(market, next.mail);
      if (followed !== null && followed.revision > next.revision) return nothing('late');

      const plan = planMailSync(next.texts, await keysOfMail(deps, context, next.mail));
      const now = deps.clock.now();
      const keeps = keepsTranslationsSince(followed ?? NEVER_EDITED, next);
      const kept = keeps ? await followSmallFix(deps, context, plan, now) : NOTHING_KEPT;
      const taken = planIsEmpty(plan)
        ? []
        : await deps.translations.applySync(market, plan, release, now);
      if (followed?.revision !== next.revision || followed.inForce !== next.inForce) {
        await deps.translations.recordMailText(
          market,
          next.mail,
          { revision: next.revision, inForce: next.inForce },
          now,
        );
      }
      // The surface of a mail is the site: its texts are in the site's catalogue.
      const languages = new Set([...taken.map(({ language }) => language), ...kept.taken]);
      for (const language of [...languages].sort()) {
        await deps.translations.noteChange(
          market,
          language,
          'site',
          now,
          CATALOGUE_BATCH_WINDOW_MS,
        );
      }
      const moved = plan.insert.length + plan.changed.length + plan.revived.length;
      return ok({
        outcome: planIsEmpty(plan) ? 'up-to-date' : 'synced',
        moved: moved + plan.obsolete.length,
        kept: kept.count,
      });
    },
  );
  if (result.ok) {
    // The mail, its revision and counts only: never a text.
    logger.log({
      msg: 'languages.mail-text-synced',
      mail: next.mail,
      revision: next.revision,
      ...result.value,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
  }
  return result;
}

/** The keys of the mail itself: `<mail>.<part>`, not those of another mail whose id goes on after it. */
async function keysOfMail(
  deps: TranslationsDependencies,
  { market }: CallContext,
  mail: string,
): Promise<readonly TranslationKeyRecord[]> {
  const prefix = `${mail}.`;
  return (await deps.translations.keysWithPrefix(market, prefix)).filter(
    ({ key, kind }) =>
      kind === 'email' && key.startsWith(prefix) && !key.slice(prefix.length).includes('.'),
  );
}

interface Kept {
  readonly count: number;
  /** The languages in which a text that was live waits for a person again. */
  readonly taken: ReadonlySet<string>;
}
const NOTHING_KEPT: Kept = { count: 0, taken: new Set() };

/**
 * Moves the live translations of the plan's changed keys to the new English. The checks of a save run
 * against it; a text they refuse stays behind, and the plan makes it Changed.
 */
async function followSmallFix(
  deps: TranslationsDependencies,
  { market }: CallContext,
  plan: KeySyncPlan,
  now: Temporal.Instant,
): Promise<Kept> {
  const before = new Map(
    (
      await deps.translations.catalogueKeys(
        market,
        plan.changed.map(({ key }) => key),
      )
    ).map((key) => [key.key, key]),
  );
  const moving = plan.changed.filter(
    ({ key, fingerprint }) => before.get(key)?.fingerprint !== fingerprint,
  );
  let count = 0;
  const taken = new Set<string>();
  for (const key of moving) {
    const old = before.get(key.key);
    // A save under way holds the key: it ends first, and its text is read below.
    if (old === undefined || !(await deps.translations.holdKey(market, key.key, old.fingerprint))) {
      continue;
    }
    for (const row of await deps.translations.textsOfKeys(market, [key.key], LANGUAGE_CODES)) {
      if (row.status === 'changed' || row.englishFingerprint !== old.fingerprint) continue;
      const status = statusAfterFix(old, key, row);
      if (status === null) continue;
      // A text saved after `now` was read never changes before it was made.
      const at = Temporal.Instant.compare(row.createdAt, now) > 0 ? row.createdAt : now;
      const written = await deps.translations.update(
        market,
        {
          id: row.id,
          expectedVersion: row.version,
          text: row.text,
          status: status.status,
          englishFingerprint: key.fingerprint,
          sensitive: status.sensitive,
          authorAccountId: row.authorAccountId,
          ai: row.ai,
          approvedByAccountId: status.status === 'reviewed' ? row.approvedByAccountId : null,
          approvedByOrder: status.status === 'reviewed' ? row.approvedByOrder : null,
          needsHumanReview: row.needsHumanReview,
          at,
        },
        {
          id: deps.ids.next<'TranslationRevision'>(),
          translationId: row.id,
          language: row.language,
          key: key.key,
          version: row.version + 1,
          action: 'follow',
          text: row.text,
          status: status.status,
          englishFingerprint: key.fingerprint,
          changedAt: at,
          changedBy: null,
          ai: null,
        },
      );
      // An approval that ran meanwhile won: the plan makes the text Changed, and a person looks again.
      if (!written) continue;
      count += 1;
      if (row.status === 'reviewed' && status.status !== 'reviewed') taken.add(row.language);
    }
  }
  return { count, taken };
}

/** The status and the mark of a text beside the new English; null when a check refuses it now. */
function statusAfterFix(
  old: TranslationKeyRecord,
  key: { readonly key: string; readonly english: string },
  row: TranslationRecord,
): Pick<TranslationRecord, 'status' | 'sensitive'> | null {
  const language = SUPPORTED_LANGUAGES.find(({ code }) => code === row.language);
  if (language === undefined) return null;
  const judged = judgeSave({
    language: row.language,
    key: key.key,
    kind: 'email',
    english: key.english,
    text: row.text,
    pluralCategories: language.pluralCategories,
    asDraft: row.status === 'draft',
  });
  if (!judged.ok) return null;
  const sensitive = judged.value.sensitive || row.sensitive;
  if (row.status !== 'reviewed') return { status: row.status, sensitive };
  // Protected only now: whoever approved it did so without a code, so somebody does it again.
  const newlyProtected =
    needsApprovalCode({ ...key, kind: 'email' }) && !needsApprovalCode({ ...old, kind: 'email' });
  if (newlyProtected) return { status: row.ai === null ? 'needs-approval' : 'draft', sensitive };
  // Sensitive now, and one person stood behind it so far: it waits for the second.
  return {
    status: sensitive && !isApproved(row) ? 'needs-approval' : 'reviewed',
    sensitive,
  };
}

async function addedLanguages(
  deps: TranslationsDependencies,
  { market }: CallContext,
): Promise<readonly string[]> {
  const fallback = deps.defaults.defaultLanguage(market);
  return (await deps.languages.list(market))
    .map(({ language }) => language)
    .filter((language) => language !== fallback);
}

/** In how many of the Market's added languages a mail has a translation, whatever its status. */
export async function countMailLanguages(
  deps: TranslationsDependencies,
  context: CallContext,
  mail: unknown,
): Promise<number | null> {
  if (typeof mail !== 'string' || !MAIL.test(mail)) return null;
  const unit = await deps.unitOfWork.run<number, never>(
    context.market,
    async () => {
      const added = await addedLanguages(deps, context);
      return ok(await deps.translations.languagesWithTexts(context.market, `${mail}.`, added));
    },
    { readOnly: true },
  );
  return unit.ok ? unit.value : null;
}

/** The added languages in which a text of a mail is behind its English, by translation key. */
export async function outdatedMailKeys(
  deps: TranslationsDependencies,
  context: CallContext,
): Promise<ReadonlyMap<string, readonly string[]> | null> {
  const unit = await deps.unitOfWork.run<
    readonly { readonly key: string; readonly language: string }[],
    never
  >(
    context.market,
    async () =>
      ok(
        await deps.translations.changedMailTexts(
          context.market,
          await addedLanguages(deps, context),
        ),
      ),
    { readOnly: true },
  );
  if (!unit.ok) return null;
  const found = new Map<string, string[]>();
  for (const { key, language } of unit.value) {
    found.set(key, [...(found.get(key) ?? []), language]);
  }
  return found;
}
