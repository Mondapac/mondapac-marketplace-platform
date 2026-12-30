import { setImmediate } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { recheckDraft } from '@mondapac/translation-kit';
import { MAX_UNIT_TIMEOUT_MS } from '../../../platform/unit-of-work/unit-of-work';
import { TranslationsSeeded } from '../domain/audit';
import type { OwnerOrder } from '../domain/owner-order';
import { supportedLanguage, type SupportedLanguageCode } from '../domain/supported-languages';
import { kindsOfSurface, LANGUAGE_SURFACES, type LanguageSurface } from '../domain/surfaces';
import {
  humanReviewOf,
  isByOwnerOrder,
  isUnapprovedAi,
  sameWords,
  type KeyKind,
} from '../domain/translation';
import { judgeSave } from './judge';
import { addLanguage, changeLanguageState } from './languages-flow';
import type { PanelLanguagesDependencies } from './panel-languages-dependencies';
import { changePanelLanguageState, markPanelPagesSeen } from './panel-languages-flow';
import type {
  LanguageSeedSource,
  MarketLanguageSeed,
  SeededText,
  SeededTexts,
} from './ports/language-seed';
import type {
  TranslationKeyRecord,
  TranslationRecord,
  TranslationRevision,
} from './ports/translation.repository';
import type { TranslationsDependencies } from './translations-dependencies';
import { noteTextChange, type SaveTarget } from './translations-flow';

// The languages a Market starts with (ADR-0068 decision 5, amended 30 Dec 2026). Their texts come with the
// release and a model wrote them; the owner of the platform ordered them live. This loads them into the
// store through the checks of a save, and publishes each language once per surface through the gate of an
// admin. What a person did stays: a text that a person wrote or approved, a language that a person removed,
// turned off or published.

const logger = new Logger('SeedLanguagesFlow');

export type SeedLanguagesDependencies = PanelLanguagesDependencies &
  Pick<TranslationsDependencies, 'manifest'> & { readonly seed: LanguageSeedSource };

/** Texts of one unit of work. */
export const SEED_UNIT_TEXTS = 200;
/** The checks run on the event loop: after so long another request gets its turn. */
const CHECK_MS = 25;
/** Keys read in one statement. */
const READ_KEYS = 1000;

export type SeedLanguagesFailure = { readonly code: 'access.denied' };

export interface SeedLanguagesReport {
  /**
   * `none`: the Market starts with its default language alone. `waiting`: its keys are not at this release
   * yet. `stopped`: the time was up, the next run goes on.
   */
  readonly outcome: 'none' | 'waiting' | 'stopped' | 'done';
  readonly written: number;
  /** Texts of the release that a check refused; their keys are in the log. */
  readonly refused: number;
  /** Keys that the release brings no text for. */
  readonly missing: number;
  readonly published: number;
  /** Surfaces whose gate is not green yet. */
  readonly unpublished: number;
}

interface Tally {
  written: number;
  refused: number;
  missing: number;
  published: number;
  unpublished: number;
}

const report = (outcome: SeedLanguagesReport['outcome'], tally?: Tally): SeedLanguagesReport => ({
  outcome,
  ...(tally ?? { written: 0, refused: 0, missing: 0, published: 0, unpublished: 0 }),
});

/** What the seed may do on one surface of one language. */
type SurfaceTurn = 'publish' | 'fill' | 'leave';

/**
 * Loads and publishes the starting languages of the Market. Safe to run again and beside itself: every unit
 * writes only what is not there. `settled` says that this process went through all of it: only pages and mails
 * get other English while it runs, so nothing else is read; `until` stops between two units.
 */
export async function seedStartingLanguages(
  deps: SeedLanguagesDependencies,
  context: CallContext,
  options: { readonly settled?: boolean; readonly until?: number } = {},
): Promise<Result<SeedLanguagesReport, SeedLanguagesFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const { market } = context;
  const seed = deps.seed.forMarket(market);
  if (seed === null) return ok(report('none'));
  if (!(await atThisRelease(deps, context))) return ok(report('waiting'));

  const tally: Tally = { written: 0, refused: 0, missing: 0, published: 0, unpublished: 0 };
  const order: OwnerOrder = { ownerOrder: seed.order };
  const until = options.until ?? Infinity;
  const keys = new Map<KeyKind, readonly TranslationKeyRecord[]>();
  const fallback = deps.defaults.defaultLanguage(market);
  // The site in every language first, then the panels: a buyer waits for no admin text.
  for (const surface of LANGUAGE_SURFACES) {
    for (const { language, surfaces } of seed.languages) {
      if (language === fallback || !surfaces.includes(surface)) continue;
      const held = await languageOf(deps, context, language, order);
      if (held === null) continue;
      const turn = await turnOf(deps, context, language, surface);
      // Added again by the person who removed it: publishing it is theirs.
      if (turn === 'leave' || (turn === 'publish' && held.removed)) continue;
      const kinds = kindsOfSurface(surface).filter(
        (kind) => options.settled !== true || kind === 'page' || kind === 'email',
      );
      for (const kind of kinds) {
        const ofKind = keys.get(kind) ?? (await activeKeys(deps, context, kind));
        keys.set(kind, ofKind);
        const ended = await fill(deps, context, tally, {
          language,
          languageId: held.id,
          kind,
          keys: ofKind,
          order,
          surface,
          firstTime: turn === 'publish',
          until,
        });
        if (!ended) return ok(report('stopped', tally));
      }
      if (turn !== 'publish') continue;
      if (await publish(deps, context, seed, order, { language, id: held.id, surface }))
        tally.published += 1;
      else tally.unpublished += 1;
    }
  }
  return ok(report('done', tally));
}

/** Whether the Market's keys are those of the running release, so that the gate counts all of them. */
async function atThisRelease(
  deps: SeedLanguagesDependencies,
  { market }: CallContext,
): Promise<boolean> {
  const { release } = deps.manifest.current();
  const read = await deps.unitOfWork.run<boolean, never>(
    market,
    async () => {
      const { recorded, syncing } = await deps.translations.syncState(market);
      return ok(recorded?.release === release && syncing === null);
    },
    { readOnly: true },
  );
  return read.ok && read.value;
}

/** The language's row, added when the Market never had it; null when a person removed it. */
async function languageOf(
  deps: SeedLanguagesDependencies,
  context: CallContext,
  language: string,
  order: OwnerOrder,
): Promise<{ readonly id: Id<'MarketLanguage'>; readonly removed: boolean } | null> {
  const { market } = context;
  const find = async () => {
    const read = await deps.unitOfWork.run(
      market,
      async () =>
        ok({
          row: await deps.languages.find(market, language),
          removed: await deps.languages.everRemoved(market, language),
        }),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('languages.seed-starting-languages: the read failed');
    return read.value;
  };
  const { row, removed } = await find();
  if (row !== null) return { id: row.id, removed };
  if (removed) return null;
  await addLanguage(deps, context, { language }, order);
  const added = (await find()).row;
  return added === null ? null : { id: added.id, removed };
}

/** Whether the surface still waits for its first publish, or a person has the last word on it. */
async function turnOf(
  deps: SeedLanguagesDependencies,
  { market }: CallContext,
  language: string,
  surface: LanguageSurface,
): Promise<SurfaceTurn> {
  const read = await deps.unitOfWork.run<SurfaceTurn, never>(
    market,
    async () => {
      const row =
        surface === 'site'
          ? await deps.languages.find(market, language)
          : await deps.panels.find(market, language, surface);
      if (row === null || row.state === 'draft') return ok('publish');
      return ok(row.state === 'published' ? 'fill' : 'leave');
    },
    { readOnly: true },
  );
  if (!read.ok) throw new Error('languages.seed-starting-languages: the read failed');
  return read.value;
}

async function activeKeys(
  deps: SeedLanguagesDependencies,
  { market }: CallContext,
  kind: KeyKind,
): Promise<readonly TranslationKeyRecord[]> {
  const read = await deps.unitOfWork.run<readonly TranslationKeyRecord[], never>(
    market,
    async () => {
      const names = await deps.translations.activeKeyNames(market, kind);
      const found: TranslationKeyRecord[] = [];
      for (let start = 0; start < names.length; start += READ_KEYS) {
        found.push(
          ...(await deps.translations.catalogueKeys(market, names.slice(start, start + READ_KEYS))),
        );
      }
      return ok(found.filter(({ state }) => state === 'active'));
    },
    { readOnly: true },
  );
  if (!read.ok) throw new Error('languages.seed-starting-languages: the read failed');
  return read.value;
}

// ---- texts -----------------------------------------------------------------------------------

interface Part {
  readonly language: string;
  readonly languageId: Id<'MarketLanguage'>;
  readonly kind: KeyKind;
  readonly keys: readonly TranslationKeyRecord[];
  readonly order: OwnerOrder;
  readonly surface: LanguageSurface;
  /** The surface was never published: an AI draft that waits there gives way to the release's text. */
  readonly firstTime: boolean;
  readonly until: number;
}

interface SeedText {
  readonly key: TranslationKeyRecord;
  readonly seeded: SeededText;
  readonly sensitive: boolean;
}

/** Whether the release's text may take the place of what the language has for the key. */
function mayTake(
  key: TranslationKeyRecord,
  row: TranslationRecord,
  seeded: SeededText,
  firstTime: boolean,
): boolean {
  // A person's word, written or approved, is never replaced; nor is it once the English moved.
  if (!isUnapprovedAi(row)) return false;
  switch (row.status) {
    case 'draft':
      return firstTime || (sameWords(row.text, seeded.text) && isCurrent(key, row));
    case 'changed':
      // The release's own text for older English follows with the new release.
      return isByOwnerOrder(row) || firstTime;
    default:
      return false;
  }
}

const isCurrent = (key: TranslationKeyRecord, row: TranslationRecord): boolean =>
  row.englishFingerprint === key.fingerprint;

/** Fills what the language misses of one kind; false when the time was up. */
async function fill(
  deps: SeedLanguagesDependencies,
  context: CallContext,
  tally: Tally,
  part: Part,
): Promise<boolean> {
  const { market } = context;
  const entry = supportedLanguage(part.language);
  if (entry === null) return true;
  const target: SaveTarget = { language: entry.code, plurals: entry.pluralCategories };
  let texts: SeededTexts | null = null;
  const refused: string[] = [];
  const names = part.keys.map(({ key }) => key);
  for (let start = 0; start < names.length; start += SEED_UNIT_TEXTS) {
    if (deps.clock.now().epochMilliseconds >= part.until) return false;
    const chunk = part.keys.slice(start, start + SEED_UNIT_TEXTS);
    const read = await deps.unitOfWork.run<readonly TranslationRecord[], never>(
      market,
      async () =>
        ok(
          await deps.translations.findMany(
            market,
            part.language,
            chunk.map(({ key }) => key),
          ),
        ),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('languages.seed-starting-languages: the read failed');
    const rows = new Map(read.value.map((row) => [row.key, row]));
    const open = chunk.filter((key) => {
      const row = rows.get(key.key);
      return row === undefined || (isUnapprovedAi(row) && row.status !== 'reviewed');
    });
    if (open.length === 0) continue;
    texts ??= deps.seed.texts(part.language, part.kind);

    const passed: SeedText[] = [];
    let since = performance.now();
    for (const key of open) {
      const seeded = texts.find(key.key, key.fingerprint);
      if (seeded === null) {
        tally.missing += 1;
        continue;
      }
      const row = rows.get(key.key);
      if (row !== undefined && !mayTake(key, row, seeded, part.firstTime)) continue;
      if (performance.now() - since >= CHECK_MS) {
        await setImmediate();
        since = performance.now();
      }
      const judged = judgeSave({
        language: target.language,
        key: key.key,
        kind: key.kind,
        english: key.english,
        text: seeded.text,
        pluralCategories: target.plurals,
        asDraft: false,
      });
      // The checks of an AI file on top, as the import makes them: digits, addresses, invisible signs.
      const again = recheckDraft({
        language: target.language,
        english: key.english,
        text: seeded.text,
      });
      if (!judged.ok || again.errors.length > 0) {
        refused.push(key.key);
        continue;
      }
      const doubts = [...new Set([...seeded.doubts, ...again.doubts])];
      passed.push({ key, seeded: { ...seeded, doubts }, sensitive: judged.value.sensitive });
    }
    if (passed.length > 0) tally.written += await writeUnit(deps, context, part, passed);
  }
  if (refused.length > 0) {
    tally.refused += refused.length;
    logger.warn({
      msg: 'languages.seeded-texts-refused',
      language: part.language,
      kind: part.kind,
      refused: refused.length,
      keys: refused.slice(0, 50),
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
  }
  return true;
}

/** Writes some texts in one unit: the first ones of their keys in one statement, the others one by one. */
async function writeUnit(
  deps: SeedLanguagesDependencies,
  context: CallContext,
  part: Part,
  texts: readonly SeedText[],
): Promise<number> {
  const { market } = context;
  const now = deps.clock.now();
  const done = await deps.unitOfWork.run<number, never>(
    market,
    async () => {
      await deps.translations.lockKeySync(market);
      const held = await deps.translations.holdKeys(
        market,
        texts.map(({ key }) => key),
      );
      const standing = texts.filter(({ key }) => held.has(key.key));
      const rows = new Map(
        (
          await deps.translations.findMany(
            market,
            part.language,
            standing.map(({ key }) => key.key),
          )
        ).map((row) => [row.key, row]),
      );
      const first = standing.filter(({ key }) => !rows.has(key.key));
      const stored = first.map((text) => firstText(deps, part, text, now));
      let written = await deps.translations.insertSeeded(market, stored);
      // A key that another run filled first is not written: the audit row then counts at most what was.
      let sensitive = Math.min(written, first.filter((text) => text.sensitive).length);
      for (const text of standing) {
        const row = rows.get(text.key.key);
        if (row === undefined || !mayTake(text.key, row, text.seeded, part.firstTime)) continue;
        if (!(await replace(deps, context, part, text, row, now))) continue;
        written += 1;
        if (text.sensitive) sensitive += 1;
      }
      if (written === 0) return ok(0);
      await deps.audit.record(
        context,
        TranslationsSeeded.entry(part.languageId, {
          after: {
            language: part.language as SupportedLanguageCode,
            kind: part.kind,
            texts: written,
            sensitive,
          },
        }),
      );
      await noteTextChange(deps, market, part.language, part.surface, now);
      return ok(written);
      // Texts that replace a draft go one by one: a full unit of them needs more than the usual time.
    },
    { timeoutMs: MAX_UNIT_TIMEOUT_MS },
  );
  if (!done.ok) throw new Error('languages.seed-starting-languages: the write failed');
  return done.value;
}

/** The flag "Needs human review" of a text of the release, by the rule of an import. */
const flagOf = ({ key: { key, english }, seeded }: SeedText): boolean =>
  humanReviewOf({ key, english, text: seeded.text, ai: aiOf(seeded), asked: seeded.review }, null);

const aiOf = ({ model, run, doubts }: SeededText) => ({ model, run, doubts, note: null });

function revisionOf(
  deps: SeedLanguagesDependencies,
  translationId: Id<'Translation'>,
  part: Part,
  { key, seeded }: SeedText,
  version: number,
  now: Temporal.Instant,
  action: 'save' | 'approve',
): TranslationRevision {
  const saved = action === 'save';
  return {
    id: deps.ids.next<'TranslationRevision'>(),
    translationId,
    language: part.language,
    key: key.key,
    version,
    action,
    text: seeded.text,
    // The history of a model's text always starts as a draft; the order makes it live.
    status: saved ? 'draft' : 'reviewed',
    englishFingerprint: key.fingerprint,
    changedAt: now,
    changedBy: null,
    changedByOrder: saved ? null : part.order.ownerOrder,
    ai: saved ? { model: seeded.model, run: seeded.run } : null,
  };
}

/** The first text of a key as it is stored: the model's draft and the order that made it live. */
function firstText(
  deps: SeedLanguagesDependencies,
  part: Part,
  text: SeedText,
  now: Temporal.Instant,
): { readonly record: TranslationRecord; readonly revisions: readonly TranslationRevision[] } {
  const id = deps.ids.next<'Translation'>();
  return {
    record: {
      id,
      language: part.language,
      key: text.key.key,
      text: text.seeded.text,
      status: 'reviewed',
      englishFingerprint: text.key.fingerprint,
      sensitive: text.sensitive,
      version: 2,
      authorAccountId: null,
      ai: aiOf(text.seeded),
      approvedByAccountId: null,
      approvedByOrder: part.order.ownerOrder,
      needsHumanReview: flagOf(text),
      createdAt: now,
      updatedAt: now,
    },
    revisions: [
      revisionOf(deps, id, part, text, 1, now, 'save'),
      revisionOf(deps, id, part, text, 2, now, 'approve'),
    ],
  };
}

/** The release's text in the place of an AI text that no person approved. */
async function replace(
  deps: SeedLanguagesDependencies,
  { market }: CallContext,
  part: Part,
  text: SeedText,
  row: TranslationRecord,
  now: Temporal.Instant,
): Promise<boolean> {
  const { key, seeded, sensitive } = text;
  const english = { key: key.key, english: key.english };
  // The same words keep what stands on the row: its note, and the flag that a person may have taken away.
  const same = row.text === seeded.text && row.ai !== null;
  const ai = same ? row.ai : aiOf(seeded);
  const flag = same
    ? {}
    : {
        needsHumanReview: humanReviewOf(
          { ...english, text: seeded.text, ai, asked: seeded.review },
          row,
        ),
      };
  // The clocks of two nodes differ: a row is never older than its first save.
  const at = Temporal.Instant.compare(row.createdAt, now) > 0 ? row.createdAt : now;
  const base = {
    id: row.id,
    text: seeded.text,
    englishFingerprint: key.fingerprint,
    sensitive,
    authorAccountId: null,
    ai,
    approvedByAccountId: null,
    ...flag,
    at,
  };
  let version = row.version;
  // The same words that wait as a draft are only made live.
  if (row.status !== 'draft' || row.text !== seeded.text || !isCurrent(key, row)) {
    const saved = await deps.translations.update(
      market,
      { ...base, expectedVersion: version, status: 'draft' },
      revisionOf(deps, row.id, part, text, version + 1, at, 'save'),
    );
    if (!saved) return false;
    version += 1;
  }
  return deps.translations.update(
    market,
    {
      ...base,
      expectedVersion: version,
      status: 'reviewed',
      approvedByOrder: part.order.ownerOrder,
    },
    revisionOf(deps, row.id, part, text, version + 1, at, 'approve'),
  );
}

// ---- publishing ------------------------------------------------------------------------------

/** Publishes the language on the surface when its gate is green; false when it stays a Draft. */
async function publish(
  deps: SeedLanguagesDependencies,
  context: CallContext,
  seed: MarketLanguageSeed,
  order: OwnerOrder,
  {
    language,
    id,
    surface,
  }: {
    readonly language: string;
    readonly id: Id<'MarketLanguage'>;
    readonly surface: LanguageSurface;
  },
): Promise<boolean> {
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () =>
      ok({
        site: await deps.languages.find(market, language),
        panel: surface === 'site' ? null : await deps.panels.find(market, language, surface),
      }),
    { readOnly: true },
  );
  if (!read.ok || read.value.site === null) return false;
  const { site, panel } = read.value;
  // Removed and added again while the texts were written: the new row is the admin's.
  if (site.id !== id) return false;
  // The texts took a while: an admin may have published it and turned it off since. Only a Draft goes live.
  const state = surface === 'site' ? site.state : (panel?.state ?? 'draft');
  if (state !== 'draft') return false;
  if (surface === 'site') {
    const result = await changeLanguageState(
      deps,
      context,
      'publish',
      // No native reader looked at it: the history says so.
      { language, expectedVersion: site.version, withoutNativeReview: true },
      { ...order, beforeLegalPages: seed.beforeLegalPages },
    );
    return result.ok;
  }
  let version = panel?.version ?? 0;
  // A panel with a row and no look had one: an admin took it back, and it is theirs to give again.
  if (panel !== null && panel.pagesSeen === null) return false;
  if (panel === null) {
    const check = seed.releaseCheck;
    // Nobody looked at this panel in this language: the gate asks an admin to.
    if (!check?.panels.some((one) => one.language === language && one.surface === surface)) {
      return false;
    }
    const seen = await markPanelPagesSeen(
      deps,
      context,
      { language, surface, seen: true, expectedVersion: version },
      { ...order, check: { at: check.at, by: { releaseCheck: check.name } } },
    );
    if (!seen.ok) return false;
    version = seen.value.version;
  }
  const result = await changePanelLanguageState(
    deps,
    context,
    'publish',
    { language, surface, expectedVersion: version },
    order,
  );
  return result.ok;
}
