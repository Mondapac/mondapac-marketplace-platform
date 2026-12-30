'use client';

import {
  Banner,
  RadioGroup,
  Select,
  SettingsDrawer,
  TextAreaField,
  TextField,
  toast,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useDrawerLabels } from '../settings/drawer-labels.ts';
import { LetterField, type PickedLetter } from './adviser-letter.tsx';
import {
  ADVISER_NAME_MAX,
  ADVISER_NUMBER_MAX,
  ANSWER_MAX,
  ANSWERS_PATH,
  FIRST_ANSWER_DAY,
  isLegal,
  TOPICS_ON_HOLD,
  type AdviserAnswers,
  type Topic,
  type Verdict,
} from './answers-types.ts';
import { isOutdated } from './errors.ts';
import { useAnswerWords } from './use-answer-words.ts';
import { useTaxCall } from './use-tax-call.ts';

/**
 * Writes down what the tax adviser answered on a topic. It is stored as a prepared answer, which opens
 * nothing; the page then asks for the reason and the two-step code. A prepared answer is never edited:
 * it is discarded and written again. The drawer is mounted per opening.
 */
export function AnswerDrawer({
  answers,
  initialTopic,
  csrfToken,
  onClose,
  onPrepared,
  onReload,
}: {
  readonly answers: AdviserAnswers;
  readonly initialTopic: Topic | null;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onPrepared: (topic: Topic) => void;
  readonly onReload: () => void;
}) {
  const t = useTranslations('tax-answers.form');
  const tt = useTranslations('tax-answers');
  const { errorOf, letterLabel } = useAnswerWords();
  const { send, pending, problem } = useTaxCall(csrfToken);
  const labels = useDrawerLabels(t('save'));
  const [topic, setTopic] = useState<string>(initialTopic ?? '');
  const [verdict, setVerdict] = useState<Verdict | ''>('');
  const [answer, setAnswer] = useState('');
  const [name, setName] = useState('');
  const [number, setNumber] = useState('');
  const [day, setDay] = useState('');
  const [letter, setLetter] = useState<PickedLetter | null>(null);
  const [sending, setSending] = useState(false);
  const [tries, setTries] = useState(0);
  const fields = useRef<HTMLDivElement>(null);
  const refusal = useRef<HTMLDivElement>(null);
  const tried = tries > 0;

  // Every letter an answer holds, once each: one letter often answers more than one topic.
  const stored = new Map<string, string>();
  for (const { draft, recorded, history } of answers.topics) {
    for (const one of [draft, recorded, ...history]) {
      if (one?.letterStored === true && one.letterId !== null)
        stored.set(one.letterId, letterLabel(one));
    }
  }

  const { length } = Array.from(answer.trim());
  const wrong = {
    topic: topic === '' ? t('topic-required') : undefined,
    verdict: verdict === '' ? t('verdict-required') : undefined,
    answer:
      length === 0
        ? t('answer-required')
        : length > ANSWER_MAX
          ? t('answer-long', { max: ANSWER_MAX })
          : undefined,
    name: name.trim() === '' ? t('name-required') : undefined,
    number: number.trim() === '' ? t('number-required') : undefined,
    day:
      day === ''
        ? t('day-required')
        : day > answers.today || day < FIRST_ANSWER_DAY
          ? t('day-wrong')
          : undefined,
  };
  const shown = (key: keyof typeof wrong) => (tried ? wrong[key] : undefined);

  useEffect(() => {
    if (tries === 0) return;
    const first = fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    first?.focus();
    first?.scrollIntoView?.({ block: 'center' });
  }, [tries]);
  // The refusal stands above the fields; the button is pressed at the other end.
  useEffect(() => {
    if (problem !== null) refusal.current?.scrollIntoView?.({ block: 'start' });
  }, [problem]);

  async function save() {
    if (sending) return;
    setTries((n) => n + 1);
    if (Object.values(wrong).some((text) => text !== undefined)) return;
    const saved = await send('POST', ANSWERS_PATH, {
      topic,
      verdict,
      answer: answer.trim(),
      adviserName: name.trim(),
      adviserNumber: number.trim(),
      answeredOn: day,
      letterId: letter?.id ?? null,
    });
    if (saved === null) return;
    toast.success(t('saved'));
    onPrepared(topic as Topic);
  }

  return (
    <SettingsDrawer
      open
      title={t('title')}
      description={t('about')}
      onClose={() => {
        onClose();
        // Another admin prepared an answer to this topic first.
        if (isOutdated(problem)) onReload();
      }}
      onSubmit={() => void save()}
      pending={pending || sending}
      dirty={
        topic !== (initialTopic ?? '') ||
        [verdict, answer, name, number, day].some((text) => text !== '') ||
        letter !== null
      }
      labels={labels}
      notice={
        problem === null ? undefined : (
          <div ref={refusal}>
            <Banner tone="critical">{errorOf(problem)}</Banner>
          </div>
        )
      }
    >
      <div ref={fields} className="flex flex-col gap-4">
        <Select
          label={t('topic')}
          value={topic}
          error={shown('topic')}
          options={[
            { value: '', label: t('topic-choose') },
            ...answers.topics
              .filter(({ draft }) => draft === null)
              .map((one) => ({ value: one.topic, label: tt(`topic.${one.topic}`) })),
          ]}
          onChange={(event) => setTopic(event.target.value)}
        />
        <RadioGroup
          legend={t('verdict')}
          name="tax-answer-verdict"
          value={verdict}
          error={shown('verdict')}
          options={(['confirmed', 'must-change'] as const).map((value) => ({
            value,
            label: tt(`verdict.${value}`),
            help: t(
              value === 'confirmed' && TOPICS_ON_HOLD.some((held) => held === topic)
                ? 'on-hold-help'
                : `${value}-help`,
            ),
          }))}
          onChange={(value) => setVerdict(value as Verdict)}
        />
        <TextAreaField
          label={t('answer')}
          help={t('answer-help')}
          rows={6}
          autoComplete="off"
          value={answer}
          error={length > ANSWER_MAX ? wrong.answer : shown('answer')}
          onChange={(event) => setAnswer(event.target.value)}
        />
        <TextField
          label={t('name')}
          maxLength={ADVISER_NAME_MAX}
          autoComplete="off"
          value={name}
          error={shown('name')}
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          label={t('number')}
          help={t(isLegal(topic) ? 'number-help-legal' : 'number-help')}
          maxLength={ADVISER_NUMBER_MAX}
          autoComplete="off"
          value={number}
          error={shown('number')}
          onChange={(event) => setNumber(event.target.value)}
        />
        <TextField
          type="date"
          label={t('day')}
          min={FIRST_ANSWER_DAY}
          max={answers.today}
          value={day}
          error={shown('day')}
          onChange={(event) => setDay(event.target.value)}
        />
        <LetterField
          letter={letter}
          stored={[...stored].map(([id, label]) => ({ id, label }))}
          csrfToken={csrfToken}
          disabled={pending}
          onLetter={setLetter}
          onBusy={setSending}
        />
      </div>
    </SettingsDrawer>
  );
}
