import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { ConsumedStepUp, StepUpProofConsumer } from '../../../platform/authz';
import type { DocumentRefusal, DocumentType } from '../../../platform/documents/document';
import { reduceDatabaseError } from '../../../platform/persistence/database-error';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { secondAdminIssue, type TaxSecondAdminIssue } from '../../settings';
import { ADVISER_TOPICS, type AdviserTopic } from '../contracts/adviser-topics.contract';
import {
  TAX_ADVISER_ANSWER_RECORD_STEP_UP,
  TAX_ADVISER_ANSWER_WITHDRAW_STEP_UP,
} from '../contracts/step-up';
import {
  parseAnswer,
  topicState,
  type AdviserVerdict,
  type AnswerStatus,
  type TopicState,
} from '../domain/adviser-answer';
import { opensTopic } from '../domain/adviser-topic';
import {
  TaxAdviserAnswerCreated,
  TaxAdviserAnswerDiscarded,
  TaxAdviserAnswerRecorded,
  TaxAdviserAnswerWithdrawn,
  TaxAdviserLetterDownloaded,
  TaxAdviserLetterUploaded,
} from '../domain/audit';
import { parseReason, versionSubject, type FieldIssue } from '../domain/rate-version';
import type {
  AdviserAnswerRepository,
  AdviserLetter,
  AdviserLetterIntake,
  AdviserLetterRepository,
  AdviserLetterVault,
  AdviserPolicy,
  AnswerRecord,
} from './ports/adviser-answers';
import type { AdminNames } from './ports/admin-names';
import type { SecondAdminPolicy } from './ports/second-admin-policy';
import type { TaxPolicy } from './ports/tax-policy';
import { adminOf } from './rate-version-flow';

// The tax adviser's answers (ADR-0073 decision 4), for admins. An answer is prepared, with a letter
// or without one, and changes nothing; recording it takes a reason and a two-step code given for that row, and opens
// the topic when the adviser confirmed the plan. A recorded answer is never edited: a newer one
// replaces it, or an admin withdraws it, and the topic closes for what is new from then on.

/** How many answers the page shows, newest first. */
const LIST_LIMIT = 500;

/** What the use cases of the answers and letters need; one object built from the same ports. */
export interface AdviserDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly answers: AdviserAnswerRepository;
  readonly letters: AdviserLetterRepository;
  readonly letterVault: AdviserLetterVault;
  readonly letterIntake: AdviserLetterIntake;
  readonly adviserPolicy: AdviserPolicy;
  readonly policy: TaxPolicy;
  readonly adminNames: AdminNames;
  readonly secondAdmin: SecondAdminPolicy;
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export type AdviserFailure =
  | { readonly code: 'access.denied' | 'access.unavailable' | 'tax.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  /** The row, or the answer it replaces, is not what the admin saw. */
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'tax.adviser-answer-not-found' }
  /** The answer is not in the state the change needs. */
  | { readonly code: 'tax.adviser-answer-state' }
  /** The topic has a prepared answer already: record or discard it first. */
  | { readonly code: 'tax.adviser-answer-prepared' }
  | { readonly code: 'tax.adviser-letter-not-found' }
  /** A second admin is required, and this one prepared the answer or does not count yet. */
  | { readonly code: TaxSecondAdminIssue };

/** Who did a step and when; the name is null when the admin cannot be named. */
export interface AnswerStep {
  readonly at: Temporal.Instant;
  readonly by: string | null;
  readonly reason: string | null;
}

export interface AnswerView {
  readonly id: Id<'TaxAdviserAnswer'>;
  readonly version: number;
  readonly status: AnswerStatus;
  readonly verdict: AdviserVerdict;
  readonly answer: string;
  readonly adviserName: string;
  readonly adviserNumber: string;
  readonly answeredOn: Temporal.PlainDate;
  readonly letterId: Id<'TaxAdviserLetter'> | null;
  /** False once its content was removed after the retention period. */
  readonly letterStored: boolean;
  /** What the two-step code of a change to this answer is given for. */
  readonly subject: string;
  /** Of a prepared answer: what stops the admin who reads it from recording it; null: nothing. */
  readonly blockedBy: TaxSecondAdminIssue | null;
  readonly prepared: AnswerStep;
  readonly recorded: AnswerStep | null;
  /** Replaced (no reason of its own) or withdrawn. */
  readonly ended: AnswerStep | null;
}

export interface TopicView {
  readonly topic: AdviserTopic;
  readonly state: TopicState;
  readonly draft: AnswerView | null;
  readonly recorded: AnswerView | null;
  /** The answers that ended, newest first. */
  readonly history: readonly AnswerView[];
}

export interface AdviserAnswersView {
  /** The Market's day: a letter is never dated after it. */
  readonly today: Temporal.PlainDate;
  readonly timeZone: string;
  /** Every topic, in the order of the closed list. */
  readonly topics: readonly TopicView[];
}

export interface AnswerChanged {
  readonly id: Id<'TaxAdviserAnswer'>;
  readonly version: number;
}

const logger = new Logger('TaxAdviserAnswers');

const invalid = (path: string, code: string): AdviserFailure => ({
  code: 'validation.failed',
  fields: [{ path, code }],
});

const idOf = <K extends string>(value: unknown): Id<K> | null => {
  const parsed = typeof value === 'string' ? parseId<K>(value) : null;
  return parsed?.ok === true ? parsed.value : null;
};

/** Logs the kind of a fault, never its message, and answers `code`. */
function fault<C extends string>(context: CallContext, msg: string, error: unknown, code: C) {
  logger.error({
    msg: `tax.adviser-${msg}`,
    error: error instanceof Error ? error.name : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return err({ code } as const);
}

/** Which of `topics` are open in the Market now. A fault is not a "no" (`AdviserTopicsFacade`). */
export async function readOpenTopics(
  deps: Pick<AdviserDependencies, 'unitOfWork'> & {
    readonly answers: Pick<AdviserAnswerRepository, 'confirmed'>;
  },
  context: CallContext,
  topics: readonly AdviserTopic[],
): Promise<Result<ReadonlySet<AdviserTopic>, { readonly code: 'tax.unavailable' }>> {
  const { market } = context;
  try {
    return await deps.unitOfWork.run<ReadonlySet<AdviserTopic>, never>(
      market,
      async () => {
        const confirmed = await deps.answers.confirmed(market, topics);
        return ok(new Set([...confirmed].filter((topic) => opensTopic(topic, 'confirmed'))));
      },
      { readOnly: true },
    );
  } catch (error) {
    return fault(context, 'topics-unreadable', error, 'tax.unavailable');
  }
}

/** An admin reads every topic with its answers. */
export async function listAdviserAnswers(
  deps: AdviserDependencies,
  context: CallContext,
): Promise<Result<AdviserAnswersView, AdviserFailure>> {
  const { market } = context;
  const reader = adminOf(context);
  if (reader === null) return err({ code: 'access.denied' });
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'tax.unavailable' });
  const rule = await deps.secondAdmin.rule(context);
  const read = await deps.unitOfWork.run(
    market,
    async () =>
      ok({
        current: await deps.answers.current(market),
        newest: await deps.answers.list(market, LIST_LIMIT),
      }),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { current, newest } = read.value;
  const ended = newest.filter(({ endedAt }) => endedAt !== null);
  const people = [...current, ...ended].flatMap(({ createdBy, recordedBy, endedBy }) =>
    [createdBy, recordedBy, endedBy].filter((id) => id !== null),
  );
  const names = await deps.adminNames.namesOf(context, people);
  const step = (
    at: Temporal.Instant | null,
    by: Id<'Account'> | null,
    reason: string | null,
  ): AnswerStep | null =>
    at === null ? null : { at, by: by === null ? null : (names.get(by) ?? null), reason };
  const viewOf = (record: AnswerRecord): AnswerView => ({
    id: record.id,
    version: record.version,
    status: record.status,
    verdict: record.verdict,
    answer: record.answer,
    adviserName: record.adviserName,
    adviserNumber: record.adviserNumber,
    answeredOn: record.answeredOn,
    letterId: record.letterId,
    letterStored: record.letterStored,
    subject: versionSubject(record),
    blockedBy:
      record.status === 'draft' ? secondAdminIssue(rule, reader.accountId, record.createdBy) : null,
    prepared: step(record.createdAt, record.createdBy, null)!,
    recorded: step(record.recordedAt, record.recordedBy, record.recordReason),
    ended: step(record.endedAt, record.endedBy, record.withdrawReason),
  });
  const switchedOn = await deps.adviserPolicy.switchedOn(context);
  return ok({
    today: deps.clock.now().toZonedDateTimeISO(settings.timeZone).toPlainDate(),
    timeZone: settings.timeZone,
    topics: ADVISER_TOPICS.map((topic) => {
      const of = (status: AnswerStatus) =>
        current.find((record) => record.topic === topic && record.status === status) ?? null;
      const draft = of('draft');
      const recorded = of('recorded');
      return {
        topic,
        state: topicState(recorded, switchedOn.has(topic)),
        draft: draft === null ? null : viewOf(draft),
        recorded: recorded === null ? null : viewOf(recorded),
        history: ended.filter((record) => record.topic === topic).map(viewOf),
      };
    }),
  });
}

/**
 * The guard trigger, a unique index or the letter's foreign key said no: another admin was faster than
 * this one's page.
 */
const refusedByDatabase = (error: unknown): boolean =>
  ['23001', '23503', '23505'].includes(reduceDatabaseError(error)?.sqlState ?? '');

interface Writing {
  readonly accountId: Id<'Account'>;
  readonly timeZone: string;
  readonly now: Temporal.Instant;
}

/** The shared frame of every write of an answer: the admin, the unit and the refusals. */
async function writeAnswers(
  deps: AdviserDependencies,
  context: CallContext,
  change: (writing: Writing) => Promise<Result<AnswerChanged, AdviserFailure>>,
): Promise<Result<AnswerChanged, AdviserFailure>> {
  const { market } = context;
  const actor = adminOf(context);
  if (actor === null) return err({ code: 'access.denied' });
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'tax.unavailable' });
  const { timeZone } = settings;
  const { accountId } = actor;
  try {
    return await deps.unitOfWork.run<AnswerChanged, AdviserFailure>(market, () =>
      change({ accountId, timeZone, now: deps.clock.now() }),
    );
  } catch (error) {
    if (error instanceof StaleAggregateError || refusedByDatabase(error)) {
      return err({ code: 'conflict.stale' });
    }
    return fault(context, 'answer-write-failed', error, 'access.unavailable');
  }
}

/** The stored answer an admin names, at the row version the admin saw. */
async function seenAnswer(
  deps: AdviserDependencies,
  context: CallContext,
  input: AnswerInput,
  status: AnswerStatus,
): Promise<Result<AnswerRecord, AdviserFailure>> {
  const id = idOf<'TaxAdviserAnswer'>(input.answerId);
  if (id === null) return err(invalid('answerId', 'format'));
  if (typeof input.version !== 'number' || !Number.isSafeInteger(input.version)) {
    return err(invalid('version', 'range'));
  }
  const record = await deps.answers.find(context.market, id);
  if (record === null) return err({ code: 'tax.adviser-answer-not-found' });
  if (record.version !== input.version) return err({ code: 'conflict.stale' });
  return record.status === status ? ok(record) : err({ code: 'tax.adviser-answer-state' });
}

/** Why a two-step code was not taken. */
export type CodeRefusal =
  | { readonly code: 'access.denied' | 'access.unavailable' }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    };

/** Spends the two-step code given for this version of the row, in the open unit. */
export async function spendCode(
  deps: Pick<AdviserDependencies, 'stepUp'>,
  context: CallContext,
  actionKey: string,
  record: Parameters<typeof versionSubject>[0],
): Promise<Result<ConsumedStepUp, CodeRefusal>> {
  const spent = await deps.stepUp.consume(context, actionKey, versionSubject(record));
  if (spent.ok) return spent;
  const { error } = spent;
  if (
    error.code === 'second-factor.required' ||
    error.code === 'second-factor.enrolment-required'
  ) {
    return err({ code: error.code, actionKey: error.actionKey });
  }
  return err({ code: error.code === 'access.unavailable' ? error.code : 'access.denied' });
}

/** Who approved, as the audit says it. */
export const approved = (spent: ConsumedStepUp, decision: 'single-admin' | 'second-admin') => ({
  decision,
  reasonGiven: true,
  stepUpSessionId: spent.sessionId,
  stepUpVerifiedAt: spent.verifiedAt,
});

const auditAnswer = ({ topic, verdict, letterId, version }: AnswerRecord) => ({
  topic,
  verdict,
  letterId,
  version,
});

/** A topic as the audit names it: open or not, and by which recorded answer. */
const auditTopic = (recorded: Pick<AnswerRecord, 'id' | 'topic' | 'verdict'> | null) => ({
  topicOpen: recorded !== null && opensTopic(recorded.topic, recorded.verdict),
  inForceAnswerId: recorded?.id ?? null,
});

export interface AnswerInput {
  readonly answerId: unknown;
  readonly version: unknown;
}
export interface AnswerDecisionInput extends AnswerInput {
  readonly reason: unknown;
}

/**
 * An admin prepares an answer, with or without a letter: one this admin uploaded, or one an answer of
 * the Market has already (one letter may answer several topics). It opens nothing.
 */
export function createAdviserAnswer(
  deps: AdviserDependencies,
  context: CallContext,
  { body }: { readonly body: unknown },
): Promise<Result<AnswerChanged, AdviserFailure>> {
  const { market } = context;
  return writeAnswers(deps, context, async ({ accountId, timeZone, now }) => {
    const parsed = parseAnswer(body, now.toZonedDateTimeISO(timeZone).toPlainDate());
    if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.error });
    const content = parsed.value;
    if (content.letterId !== null) {
      const letter = await deps.letters.find(market, content.letterId);
      const mine =
        letter !== null &&
        letter.purgedAt === null &&
        (letter.uploadedBy === accountId || (await deps.letters.isUsed(market, letter.id)));
      if (!mine) return err({ code: 'tax.adviser-letter-not-found' });
    }
    const prepared = (await deps.answers.current(market)).some(
      ({ topic, status }) => topic === content.topic && status === 'draft',
    );
    if (prepared) return err({ code: 'tax.adviser-answer-prepared' });
    const id = deps.ids.next<'TaxAdviserAnswer'>();
    await deps.answers.insertDraft(market, { ...content, id, at: now, by: accountId });
    const { topic, verdict, letterId } = content;
    await deps.audit.record(
      context,
      TaxAdviserAnswerCreated.entry(id, { after: { topic, verdict, letterId, version: 1 } }),
    );
    return ok({ id, version: 1 });
  });
}

/** An admin discards a prepared answer. Its letter goes with the purge, unless another answer has it. */
export function discardAdviserAnswer(
  deps: AdviserDependencies,
  context: CallContext,
  input: AnswerInput,
): Promise<Result<AnswerChanged, AdviserFailure>> {
  return writeAnswers(deps, context, async () => {
    const seen = await seenAnswer(deps, context, input, 'draft');
    if (!seen.ok) return seen;
    const { id, version } = seen.value;
    await deps.answers.removeDraft(context.market, id);
    await deps.audit.record(
      context,
      TaxAdviserAnswerDiscarded.entry(id, { before: auditAnswer(seen.value) }),
    );
    return ok({ id, version });
  });
}

/**
 * An admin records a prepared answer. `replacesId` is the recorded answer the admin saw on the topic
 * (null: none); when it changed since, the admin looks again. While a second admin is required, the one
 * who prepared the answer cannot (decision 10.2). Withdrawing stays with one admin: it only closes.
 */
export async function recordAdviserAnswer(
  deps: AdviserDependencies,
  context: CallContext,
  input: AnswerDecisionInput & { readonly replacesId: unknown },
): Promise<Result<AnswerChanged, AdviserFailure>> {
  const { market } = context;
  // settings' and identity's own reads, before the unit (units do not nest).
  const rule = await deps.secondAdmin.rule(context);
  return writeAnswers(deps, context, async ({ accountId, now }) => {
    const reason = parseReason(input.reason);
    if (reason === null) return err(invalid('reason', 'length'));
    const replacesId =
      input.replacesId === null ? null : idOf<'TaxAdviserAnswer'>(input.replacesId);
    if (replacesId === null && input.replacesId !== null) {
      return err(invalid('replacesId', 'format'));
    }
    const seen = await seenAnswer(deps, context, input, 'draft');
    if (!seen.ok) return seen;
    const record = seen.value;
    const issue = secondAdminIssue(rule, accountId, record.createdBy);
    if (issue !== null) return err({ code: issue });
    if (record.letterId !== null && !record.letterStored)
      return err({ code: 'tax.adviser-letter-not-found' });
    const replaced =
      (await deps.answers.current(market)).find(
        ({ topic, status }) => topic === record.topic && status === 'recorded',
      ) ?? null;
    if ((replaced?.id ?? null) !== replacesId) return err({ code: 'conflict.stale' });

    const by = { at: now, by: accountId };
    if (replaced !== null) {
      await deps.answers.end(market, { id: replaced.id, ...by, reason: null });
    }
    await deps.answers.record(market, { id: record.id, ...by, reason });
    const spent = await spendCode(deps, context, TAX_ADVISER_ANSWER_RECORD_STEP_UP, record);
    if (!spent.ok) return spent;
    const version = record.version + 1;
    await deps.audit.record(
      context,
      TaxAdviserAnswerRecorded.entry(record.id, {
        before: auditTopic(replaced),
        after: {
          ...auditAnswer(record),
          version,
          ...auditTopic(record),
          ...approved(
            spent.value,
            record.createdBy === accountId ? 'single-admin' : 'second-admin',
          ),
        },
      }),
    );
    return ok({ id: record.id, version });
  });
}

/** An admin withdraws a recorded answer: the topic closes for what is new, whatever it said. */
export function withdrawAdviserAnswer(
  deps: AdviserDependencies,
  context: CallContext,
  input: AnswerDecisionInput,
): Promise<Result<AnswerChanged, AdviserFailure>> {
  return writeAnswers(deps, context, async ({ accountId, now }) => {
    const reason = parseReason(input.reason);
    if (reason === null) return err(invalid('reason', 'length'));
    const seen = await seenAnswer(deps, context, input, 'recorded');
    if (!seen.ok) return seen;
    const record = seen.value;
    await deps.answers.end(context.market, { id: record.id, at: now, by: accountId, reason });
    const spent = await spendCode(deps, context, TAX_ADVISER_ANSWER_WITHDRAW_STEP_UP, record);
    if (!spent.ok) return spent;
    const version = record.version + 1;
    await deps.audit.record(
      context,
      TaxAdviserAnswerWithdrawn.entry(record.id, {
        before: { ...auditAnswer(record), ...auditTopic(record) },
        after: { version, ...auditTopic(null), ...approved(spent.value, 'single-admin') },
      }),
    );
    return ok({ id: record.id, version });
  });
}

export interface UploadedLetter {
  readonly id: Id<'TaxAdviserLetter'>;
  readonly mediaType: DocumentType;
  readonly byteSize: number;
}

const auditLetter = ({ mediaType, byteSize }: Pick<AdviserLetter, 'mediaType' | 'byteSize'>) => ({
  fileType: mediaType === 'application/pdf' ? ('pdf' as const) : ('jpeg' as const),
  byteSize,
});

/**
 * An admin uploads a letter (ADR-0073 decision 10.4): judged by its content, scanned (no scanner or no
 * clean answer: refused) and encrypted before anything is kept. The row comes first and the object after
 * it, so no object is ever without a row; when storing it fails both go again. A letter no answer
 * takes is removed after a day.
 */
export async function uploadAdviserLetter(
  deps: AdviserDependencies,
  context: CallContext,
  { bytes }: { readonly bytes: unknown },
): Promise<Result<UploadedLetter, AdviserFailure | DocumentRefusal>> {
  const { market } = context;
  const actor = adminOf(context);
  if (actor === null) return err({ code: 'access.denied' });
  if (!Buffer.isBuffer(bytes)) return err({ code: 'file.unreadable' });
  const { unitOfWork, letters, letterVault } = deps;
  try {
    const inspected = await deps.letterIntake.inspect(bytes);
    if (!inspected.ok) return inspected;
    const { mediaType, bytes: clean } = inspected.value;
    const id = deps.ids.next<'TaxAdviserLetter'>();
    const added = await unitOfWork.run(market, async () => {
      const { stored, ...vaulted } = await letterVault.seal(market, id, clean);
      const letter: AdviserLetter = {
        ...vaulted,
        id,
        mediaType,
        byteSize: clean.length,
        uploadedBy: actor.accountId,
        uploadedAt: deps.clock.now(),
        purgedAt: null,
      };
      await letters.add(market, letter);
      await deps.audit.record(
        context,
        TaxAdviserLetterUploaded.entry(id, { after: auditLetter(letter) }),
      );
      return ok({ stored, objectKey: vaulted.objectKey });
    });
    if (!added.ok) return err({ code: 'tax.unavailable' });
    const { stored, objectKey } = added.value;
    try {
      await letterVault.put(objectKey, stored);
    } catch (error) {
      // The store may have kept it. If this fails too, the purge removes both after a day.
      await letterVault.discard(objectKey);
      await removeUnusedLetter(deps, context, id);
      return fault(context, 'letter-not-stored', error, 'tax.unavailable');
    }
    return ok({ id, mediaType, byteSize: clean.length });
  } catch (error) {
    return fault(context, 'letter-upload-failed', error, 'tax.unavailable');
  }
}

/** Removes the row and the key of a letter no answer names; false when one took it meanwhile. */
export async function removeUnusedLetter(
  deps: Pick<AdviserDependencies, 'unitOfWork' | 'letters' | 'letterVault'>,
  { market }: CallContext,
  id: Id<'TaxAdviserLetter'>,
): Promise<boolean> {
  const removed = await deps.unitOfWork.run<boolean, never>(market, async () => {
    if (!(await deps.letters.removeUnused(market, id))) return ok(false);
    await deps.letterVault.forget(market, id);
    return ok(true);
  });
  return removed.ok && removed.value;
}

export interface DownloadedLetter {
  readonly mediaType: DocumentType;
  readonly bytes: Buffer;
}

/**
 * An admin opens a letter. One no answer names yet is only its uploader's. The audit row is written
 * before the bytes are sent; one past its retention period is not found.
 */
export async function downloadAdviserLetter(
  deps: AdviserDependencies,
  context: CallContext,
  input: { readonly letterId: unknown },
): Promise<Result<DownloadedLetter, AdviserFailure>> {
  const { market } = context;
  const actor = adminOf(context);
  if (actor === null) return err({ code: 'access.denied' });
  const missing = err({ code: 'tax.adviser-letter-not-found' } as const);
  const id = idOf<'TaxAdviserLetter'>(input.letterId);
  if (id === null) return missing;
  try {
    const found = await deps.unitOfWork.run(
      market,
      async () => {
        const letter = await deps.letters.find(market, id);
        if (letter === null || letter.purgedAt !== null) return ok(null);
        const mine = letter.uploadedBy === actor.accountId;
        return ok(mine || (await deps.letters.isUsed(market, id)) ? letter : null);
      },
      { readOnly: true },
    );
    if (!found.ok || found.value === null) return missing;
    const letter = found.value;
    const bytes = await deps.letterVault.open(market, id, letter);
    if (bytes === null) return missing;
    await deps.unitOfWork.run(market, async () => {
      await deps.audit.record(
        context,
        TaxAdviserLetterDownloaded.entry(id, { after: auditLetter(letter) }),
      );
      return ok(undefined);
    });
    return ok({ mediaType: letter.mediaType, bytes });
  } catch (error) {
    return fault(context, 'letter-download-failed', error, 'tax.unavailable');
  }
}
