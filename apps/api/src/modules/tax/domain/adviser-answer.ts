import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import { ADVISER_TOPICS, opensTopic, type AdviserTopic } from './adviser-topic';
import type { FieldIssue } from './rate-version';

// What the tax adviser answered on a topic (ADR-0073 decision 4): prepared as a draft, recorded with a
// reason and a two-step code, and ended by a newer answer or a withdrawal. Never edited.

export const MAX_ANSWER_LENGTH = 4000;
export const MAX_ADVISER_NAME_LENGTH = 200;
export const MAX_ADVISER_NUMBER_LENGTH = 32;
const EARLIEST_ANSWER = '2000-01-01';

export const ADVISER_VERDICTS = ['confirmed', 'must-change'] as const;
/** Only `confirmed` opens a topic; `must-change` records that the plan is wrong. */
export type AdviserVerdict = (typeof ADVISER_VERDICTS)[number];

export type AnswerStatus = 'draft' | 'recorded' | 'replaced' | 'withdrawn';

/**
 * What the page says of a topic. `on-hold`: confirmed, but closed until the software follows the answer;
 * `in-use`: open, and the software acts on it now.
 */
export const TOPIC_STATES = ['waiting', 'must-change', 'on-hold', 'answered', 'in-use'] as const;
export type TopicState = (typeof TOPIC_STATES)[number];

export interface AnswerContent {
  readonly topic: AdviserTopic;
  readonly verdict: AdviserVerdict;
  readonly answer: string;
  readonly adviserName: string;
  readonly adviserNumber: string;
  readonly answeredOn: Temporal.PlainDate;
  /** Null: no letter is kept with the answer. */
  readonly letterId: Id<'TaxAdviserLetter'> | null;
}

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  (list as readonly unknown[]).includes(value);

/** One line of text; null when it is empty, too long or holds a control character. */
function lineOf(raw: unknown, max: number): string | null {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const { length } = Array.from(text);
  return length >= 1 && length <= max && !/\p{C}/u.test(text) ? text : null;
}

function dayOf(raw: unknown, today: Temporal.PlainDate): Temporal.PlainDate | null {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  try {
    const day = Temporal.PlainDate.from(raw, { overflow: 'reject' });
    const beyond =
      Temporal.PlainDate.compare(day, EARLIEST_ANSWER) < 0 ||
      Temporal.PlainDate.compare(day, today) > 0;
    return beyond ? null : day;
  } catch {
    return null;
  }
}

/** The answer an admin typed; `today` is the Market's day, and an answer is never from the future. */
export function parseAnswer(
  body: unknown,
  today: Temporal.PlainDate,
): Result<AnswerContent, readonly FieldIssue[]> {
  const raw = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const issues: FieldIssue[] = [];
  const need = <T>(path: string, code: string, value: T | null): T => {
    if (value === null) issues.push({ path, code });
    return value as T;
  };
  const text = typeof raw.answer === 'string' ? raw.answer.trim() : '';
  const { length } = Array.from(text);
  const fits = length >= 1 && length <= MAX_ANSWER_LENGTH && !/[^\P{C}\n\r\t]/u.test(text);
  const letterId = raw.letterId ?? null;
  const letter = typeof letterId === 'string' ? parseId<'TaxAdviserLetter'>(letterId) : null;
  const content: AnswerContent = {
    topic: need('topic', 'value', isOneOf(ADVISER_TOPICS, raw.topic) ? raw.topic : null),
    verdict: need('verdict', 'value', isOneOf(ADVISER_VERDICTS, raw.verdict) ? raw.verdict : null),
    answer: need('answer', 'length', fits ? text : null),
    adviserName: need('adviserName', 'length', lineOf(raw.adviserName, MAX_ADVISER_NAME_LENGTH)),
    adviserNumber: need(
      'adviserNumber',
      'length',
      lineOf(raw.adviserNumber, MAX_ADVISER_NUMBER_LENGTH),
    ),
    answeredOn: need('answeredOn', 'range', dayOf(raw.answeredOn, today)),
    letterId:
      letterId === null
        ? null
        : need('letterId', 'format', letter?.ok === true ? letter.value : null),
  };
  return issues.length > 0 ? err(issues) : ok(content);
}

/** The state of a topic from its recorded answer; `acts`: the software's own switch is on as well. */
export function topicState(
  recorded: Pick<AnswerContent, 'topic' | 'verdict'> | null,
  acts: boolean,
): TopicState {
  if (recorded === null) return 'waiting';
  if (recorded.verdict !== 'confirmed') return 'must-change';
  if (!opensTopic(recorded.topic, recorded.verdict)) return 'on-hold';
  return acts ? 'in-use' : 'answered';
}
