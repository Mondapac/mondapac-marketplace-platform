import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';
import { AnswersPanel } from '../../src/tax/answers-panel.tsx';
import {
  TOPICS,
  type AdviserAnswer,
  type AdviserAnswers,
  type AdviserTopic,
  type Topic,
} from '../../src/tax/answers-types.ts';
import { QuestionList } from '../../src/tax/question-list.tsx';

// A throwaway page: Adviser answers with a mocked relay. `?v=` picks the case: start (every topic
// waits), answers (every state; the answers are made up), read, questions (the printed list).
const variant = new URLSearchParams(location.search).get('v') ?? 'answers';
const id = (n: number) => `01990000-0000-7000-8000-00000000000${String(n)}`;
const step = (at: string) => ({ at, by: 'John Smith', reason: 'The sample letter came today.' });
const answer = (n: number, patch: Partial<AdviserAnswer> = {}): AdviserAnswer => ({
  id: id(n),
  version: 2,
  status: 'recorded',
  verdict: 'confirmed',
  answer: 'Sample answer: the plan is right for goods and for delivery.',
  adviserName: 'Sample Adviser',
  adviserNumber: 'SAMPLE-100',
  answeredOn: '2027-01-12',
  letterId: id(9),
  letterStored: true,
  subject: `${id(n)}:2`,
  blockedBy: null,
  prepared: { ...step('2027-01-13T00:10:00Z'), reason: null },
  recorded: step('2027-01-13T00:12:00Z'),
  ended: null,
  ...patch,
});
const draft = (n: number) => answer(n, { status: 'draft', version: 1, recorded: null });
const filled: Partial<Record<Topic, Partial<AdviserTopic>>> = {
  'unregistered-sellers': { draft: draft(1) },
  commission: {
    state: 'in-use',
    recorded: answer(4),
    draft: { ...draft(5), verdict: 'must-change' },
    history: [
      answer(6, {
        status: 'replaced',
        answeredOn: '2026-11-02',
        letterStored: false,
        ended: { ...step('2027-01-13T00:12:00Z'), reason: null },
      }),
    ],
  },
  delivery: {
    state: 'must-change',
    recorded: answer(3, {
      verdict: 'must-change',
      answer:
        'Sample answer: split the delivery fee by the value of the goods, and show the two parts on the invoice. The long text of an answer is cut in the table and whole in View.',
    }),
  },
  costs: { state: 'answered', recorded: answer(7) },
  'platform-discounts': {
    state: 'on-hold',
    recorded: answer(2, { letterId: null, letterStored: false }),
  },
};
const answers: AdviserAnswers = {
  today: '2027-01-15',
  timeZone: 'Australia/Brisbane',
  topics: TOPICS.map((topic) => ({
    topic,
    state: 'waiting',
    draft: null,
    recorded: null,
    history: [],
    ...(variant === 'start' ? {} : filled[topic]),
  })),
};
window.fetch = ((url: string) =>
  Promise.resolve(
    url.includes('letters')
      ? new Response(JSON.stringify({ code: 'file.scan-unavailable' }), { status: 503 })
      : new Response(
          JSON.stringify({
            code: 'second-factor.required',
            details: { actionKey: 'tax.adviser-answer.record' },
          }),
          { status: 403 },
        ),
  )) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <StepUpProvider>
      <div className="p-4">
        {variant === 'questions' ? (
          <QuestionList />
        ) : (
          <AnswersPanel initial={answers} canManage={variant !== 'read'} csrfToken="tok" />
        )}
      </div>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
