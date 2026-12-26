'use client';

import { Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useInstant } from '../shared/panel-zone.tsx';
import { LetterDownload } from './adviser-letter.tsx';
import type { AdviserAnswer, AdviserTopic, AnswerStep } from './answers-types.ts';
import { useAnswerWords } from './use-answer-words.ts';

/** A topic with its answers: the recorded one, the prepared one and the ended ones, newest first. */
export function AnswerView({
  topic,
  onClose,
}: {
  readonly topic: AdviserTopic;
  readonly onClose: () => void;
}) {
  const t = useTranslations('tax-answers');
  const tv = useTranslations('tax-answers.view');
  const { recorded, draft, history } = topic;
  const parts = [
    ...(recorded === null ? [] : [{ answer: recorded, title: tv('recorded') }]),
    ...(draft === null ? [] : [{ answer: draft, title: tv('prepared') }]),
    ...history.map((answer) => ({ answer, title: tv(answer.status) })),
  ];
  return (
    <Dialog
      open
      size="form"
      title={t(`topic.${topic.topic}`)}
      onClose={onClose}
      actions={
        <Button variant="secondary" onClick={onClose}>
          {tv('close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-6">
        <Lines
          lines={[
            [t('col.status'), `${t(`state.${topic.state}`)}. ${t(`state-about.${topic.state}`)}`],
            [t('col.unlocks'), t(`unlocks.${topic.topic}`)],
          ]}
        />
        {parts.length === 0 ? <p className="m-0">{tv('none')}</p> : null}
        {parts.map(({ answer, title }) => (
          <section key={answer.id} className="flex flex-col gap-2 border-t border-line pt-4">
            <h3 className="m-0 text-base font-medium text-fg">{title}</h3>
            <Answer answer={answer} />
          </section>
        ))}
      </div>
    </Dialog>
  );
}

function Lines({ lines }: { readonly lines: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="m-0 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-y-2">
      {lines.map(([label, text]) => (
        <div key={label} className="contents">
          <dt className="text-sm text-fg-muted">{label}</dt>
          <dd className="m-0 mb-2 whitespace-pre-line wrap-anywhere sm:mb-0">
            <bdi>{text}</bdi>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Answer({ answer }: { readonly answer: AdviserAnswer }) {
  const t = useTranslations('tax-answers');
  const tv = useTranslations('tax-answers.view');
  const { dayText, letterLabel } = useAnswerWords();
  const instant = useInstant();
  const step = (label: string, made: AnswerStep | null): [string, string][] =>
    made === null
      ? []
      : [
          [
            label,
            [
              tv('by-at', { name: made.by ?? t('unknown-admin'), at: instant(made.at) }),
              ...(made.reason === null ? [] : [made.reason]),
            ].join('\n'),
          ],
        ];
  return (
    <Lines
      lines={[
        [tv('verdict'), t(`verdict.${answer.verdict}`)],
        [tv('answer'), answer.answer],
        [tv('adviser'), answer.adviserName],
        [tv('number'), answer.adviserNumber],
        [tv('day'), dayText(answer.answeredOn)],
        [
          tv('letter'),
          answer.letterId === null ? (
            t('letter.none')
          ) : answer.letterStored ? (
            <LetterDownload
              letterId={answer.letterId}
              answeredOn={answer.answeredOn}
              name={letterLabel(answer)}
            />
          ) : (
            t('letter.deleted')
          ),
        ],
        ...step(tv('prepared-by'), answer.prepared),
        ...step(tv('recorded-by'), answer.recorded),
        ...step(tv(answer.status === 'withdrawn' ? 'withdrawn-by' : 'replaced-by'), answer.ended),
      ]}
    />
  );
}
