// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { READINESS_CHECKS } from './settings-types.ts';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', async (load) => ({
  ...(await load<object>()),
  // The code dialog has its own tests: here every call goes straight on.
  useGuardedCall:
    () => (method: string, path: string, body: object, csrf: string, proof?: object) =>
      callApi(method as 'POST', path, body, csrf, proof as never),
}));

import { callApi } from '../api/client.ts';
import { letterProblemOf } from './adviser-letter.tsx';
import { AnswersPanel } from './answers-panel.tsx';
import {
  isLegal,
  LEGAL_TOPICS,
  TAX_TOPICS,
  TOPICS,
  TOPICS_ON_HOLD,
  type AdviserAnswer,
  type AdviserAnswers,
  type AdviserTopic,
  type Topic,
} from './answers-types.ts';
import { QuestionList } from './question-list.tsx';

const call = vi.mocked(callApi);
const REASON = 'The letter came by post today.';
const PATH = 'tax/admin/adviser-answers';
const id = (n: number) => `01990000-0000-7000-8000-00000000000${String(n)}`;
const answerOf = (n: number, patch: Partial<AdviserAnswer> = {}): AdviserAnswer => ({
  id: id(n),
  version: 1,
  status: 'draft',
  verdict: 'confirmed',
  answer: 'A discount you pay lowers the taxable amount.',
  adviserName: 'Test Adviser',
  adviserNumber: 'T-100',
  answeredOn: '2027-01-12',
  letterId: id(9),
  letterStored: true,
  subject: `${id(n)}:1`,
  blockedBy: null,
  prepared: { at: '2027-01-13T00:00:00Z', by: 'Sara', reason: null },
  recorded: null,
  ended: null,
  ...patch,
});
const step = { at: '2027-01-13T01:00:00Z', by: 'Sara', reason: REASON };
const RECORDED = answerOf(2, { version: 2, status: 'recorded', recorded: step });
const answersOf = (patch: Partial<Record<Topic, Partial<AdviserTopic>>> = {}): AdviserAnswers => ({
  today: '2027-01-15',
  timeZone: 'Australia/Brisbane',
  topics: TOPICS.map((topic) => ({
    topic,
    state: 'waiting',
    draft: null,
    recorded: null,
    history: [],
    ...patch[topic],
  })),
});
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const fail = (status: number, code: string) => ({ ok: false as const, failure: { status, code } });
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const mount = (answers = answersOf(), canManage = true) =>
  render(wrap(<AnswersPanel initial={answers} canManage={canManage} csrfToken="csrf" />));
const rowOf = (name: string) => screen.getByRole('cell', { name }).closest('tr')!;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const menu = (name: string) => press(`Actions for ${name}`);
const pick = (name: string, item: string) => {
  menu(name);
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const TOPIC = 'GST on commission';
const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => {
  call.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('the Adviser answers page', () => {
  it('shows every topic closed at the start, with what it unlocks', () => {
    mount();
    expect(screen.getAllByText('Waiting')).toHaveLength(TOPICS.length);
    const row = within(rowOf('Tax invoices for sellers'));
    expect(
      row.getByText(
        'Numbered invoices for paid orders, once invoices are also switched on for the Market.',
      ),
    ).toBeTruthy();
    expect(row.getByText('No answer yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Print question list' }).getAttribute('href')).toBe(
      '/settings/tax/answers/questions',
    );
  });

  it('only shows without the manage key', () => {
    mount(answersOf({ commission: { state: 'answered', recorded: RECORDED } }), false);
    expect(screen.queryByRole('button', { name: 'Record answer' })).toBeNull();
    menu(TOPIC);
    expect(screen.getAllByRole('menuitem').map(({ textContent }) => textContent)).toEqual(['View']);
    expect(screen.getByRole('button', { name: /^Download letter: 12 Jan 2027/ })).toBeTruthy();
  });

  it('prepares an answer with its letter, then asks for the reason and the code', async () => {
    const draft = answerOf(1);
    mount();
    pick(TOPIC, 'Record answer…');
    press('Continue');
    for (const text of [
      'Choose what the adviser says.',
      'Write the answer.',
      "Enter the adviser's name.",
      'Enter the registration number.',
      'Choose the date of the answer.',
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(writes()).toEqual([]);
    fireEvent.click(screen.getByLabelText('The plan is right'));
    type('Answer', draft.answer);
    type("Adviser's name", draft.adviserName);
    type('Registration number', draft.adviserNumber);
    type('Date of the answer', '2027-01-16');
    expect(screen.getByText('Choose a date from 2000 up to today.')).toBeTruthy();
    type('Date of the answer', draft.answeredOn);
    call.mockResolvedValueOnce(ok({ id: draft.letterId }));
    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: { files: [new File(['%PDF-1.7'], 'letter.pdf', { type: 'application/pdf' })] },
    });
    expect(await screen.findByText('letter.pdf')).toBeTruthy();
    expect(call).toHaveBeenLastCalledWith(
      'POST',
      'tax/admin/adviser-letters',
      { file: btoa('%PDF-1.7') },
      'csrf',
    );
    call.mockResolvedValueOnce(ok({ id: draft.id, version: 1 }));
    call.mockResolvedValueOnce(ok(answersOf({ commission: { draft } })));
    press('Continue');
    expect(await screen.findByText(`Record the answer on ${TOPIC}?`)).toBeTruthy();
    expect(writes().at(-1)!.slice(0, 3)).toEqual([
      'POST',
      PATH,
      {
        topic: 'commission',
        verdict: 'confirmed',
        answer: draft.answer,
        adviserName: draft.adviserName,
        adviserNumber: draft.adviserNumber,
        answeredOn: draft.answeredOn,
        letterId: draft.letterId,
      },
    ]);
    expect(
      within(screen.getByTestId('tax-answer-effect')).getByText(/This topic opens/),
    ).toBeTruthy();

    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Record answer' }));
    expect(screen.getByText('Write at least 10 characters.')).toBeTruthy();
    fireEvent.change(dialog.getByLabelText(/^Reason/), { target: { value: ` ${REASON} ` } });
    call.mockResolvedValueOnce(ok({ id: draft.id, version: 2 }));
    call.mockResolvedValueOnce(
      ok(answersOf({ commission: { state: 'answered', recorded: RECORDED } })),
    );
    fireEvent.click(dialog.getByRole('button', { name: 'Record answer' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes().at(-1)).toEqual([
      'POST',
      `${PATH}/${draft.id}/record`,
      { version: 1, reason: REASON, replacesId: null },
      'csrf',
      { actionKey: 'tax.adviser-answer.record', subject: draft.subject },
    ]);
    expect(within(rowOf(TOPIC)).getByText('Answered')).toBeTruthy();
  });

  it('takes an answer without a letter, also after a chosen file was cleared', async () => {
    const draft = answerOf(1, { letterId: null, letterStored: false });
    mount();
    pick(TOPIC, 'Record answer…');
    fireEvent.click(screen.getByLabelText('The plan is right'));
    type('Answer', draft.answer);
    type("Adviser's name", draft.adviserName);
    type('Registration number', draft.adviserNumber);
    type('Date of the answer', draft.answeredOn);
    call.mockResolvedValueOnce(ok({ id: id(9) }));
    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: { files: [new File(['%PDF-1.7'], 'wrong.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Clear: wrong.pdf' }));
    expect(screen.queryByText('wrong.pdf')).toBeNull();
    call.mockResolvedValueOnce(ok({ id: draft.id, version: 1 }));
    call.mockResolvedValueOnce(ok(answersOf({ commission: { draft } })));
    press('Continue');
    expect(await screen.findByText(`Record the answer on ${TOPIC}?`)).toBeTruthy();
    expect(writes().at(-1)![2]).toMatchObject({ letterId: null });
    // Said again before the code: a refused file may have been taken for a sent one.
    expect(within(screen.getByRole('dialog')).getByText('No letter added')).toBeTruthy();
  });

  it('says that no letter was added', () => {
    const recorded = { ...RECORDED, letterId: null, letterStored: false };
    mount(answersOf({ commission: { state: 'in-use', recorded } }));
    expect(within(rowOf(TOPIC)).getByText('No letter added')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Download letter/ })).toBeNull();
  });

  it('says that a topic on hold stays closed when its answer is confirmed', () => {
    mount(answersOf({ 'platform-free-delivery': { draft: answerOf(1) } }));
    pick('Free delivery Mondapac pays', 'Record prepared answer…');
    const effect = within(screen.getByTestId('tax-answer-effect'));
    expect(effect.getByText(/This topic stays closed/)).toBeTruthy();
    expect(effect.getByText(/part of it is not settled/)).toBeTruthy();
  });

  it('does not promise in the form that a topic on hold opens', () => {
    mount();
    pick(TOPIC, 'Record answer…');
    expect(screen.getByText(/^Opens the topic once/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Topic'), {
      target: { value: 'platform-free-delivery' },
    });
    expect(screen.queryByText(/^Opens the topic once/)).toBeNull();
    expect(screen.getByText(/^The topic stays closed until a new release/)).toBeTruthy();
  });

  it('offers a letter that is already here for another topic', () => {
    mount(answersOf({ commission: { state: 'answered', recorded: RECORDED } }));
    press('Record answer');
    const letters = screen.getByLabelText('Or use a letter that is already here');
    expect(within(letters).getAllByRole('option')).toHaveLength(2);
    fireEvent.change(letters, { target: { value: RECORDED.letterId } });
    expect((letters as HTMLSelectElement).value).toBe(RECORDED.letterId);
  });

  it('says that an answer against the plan closes the topic, and names what it replaces', () => {
    const draft = answerOf(1, { verdict: 'must-change' });
    mount(answersOf({ commission: { state: 'in-use', recorded: RECORDED, draft } }));
    pick(TOPIC, 'Record prepared answer…');
    const effect = within(screen.getByTestId('tax-answer-effect'));
    expect(effect.getByText(/This topic closes/)).toBeTruthy();
    expect(effect.getByText(/It replaces the answer of 12 Jan 2027/)).toBeTruthy();
  });

  it('withdraws with a reason; another admin was first: it is read again', async () => {
    mount(answersOf({ commission: { state: 'in-use', recorded: RECORDED } }));
    pick(TOPIC, 'Withdraw answer…');
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText(/^Reason/), { target: { value: REASON } });
    call.mockResolvedValueOnce(fail(409, 'tax.adviser-answer-state'));
    fireEvent.click(dialog.getByRole('button', { name: 'Withdraw answer' }));
    expect(await screen.findByText(/Another admin recorded, discarded or withdrew/)).toBeTruthy();
    expect(writes().at(-1)!.slice(1)).toEqual([
      `${PATH}/${RECORDED.id}/withdraw`,
      { version: 2, reason: REASON },
      'csrf',
      { actionKey: 'tax.adviser-answer.withdraw', subject: RECORDED.subject },
    ]);
    call.mockResolvedValueOnce(ok(answersOf()));
    fireEvent.click(dialog.getByRole('button', { name: 'Show it as it is now' }));
    expect(await screen.findByText('This answer has changed')).toBeTruthy();
  });

  it('keeps Record off for the admin who prepared it while a second admin is required', () => {
    const draft = answerOf(1, { blockedBy: 'tax.second-admin-required' });
    mount(answersOf({ commission: { draft } }));
    pick(TOPIC, 'Record prepared answer…');
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/another admin has to approve it/)).toBeTruthy();
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Record answer' }).disabled).toBe(
      true,
    );
  });

  it('asks before a prepared answer is discarded', async () => {
    mount(answersOf({ commission: { draft: answerOf(1) } }));
    pick(TOPIC, 'Discard prepared answer…');
    expect(writes()).toEqual([]);
    call.mockResolvedValueOnce(ok({ id: id(1), version: 2 }));
    call.mockResolvedValueOnce(ok(answersOf()));
    press('Discard answer');
    await waitFor(() => expect(screen.queryByText('Prepared')).toBeNull());
    expect(writes()[0]!.slice(1, 3)).toEqual([`${PATH}/${id(1)}/discard`, { version: 1 }]);
  });

  it('shows an answer with its history, and a letter past its retention', () => {
    const old = answerOf(3, {
      status: 'withdrawn',
      letterStored: false,
      recorded: step,
      ended: { ...step, by: null },
    });
    mount(answersOf({ commission: { history: [old] } }));
    pick(TOPIC, 'View');
    expect(screen.getByRole('heading', { name: 'Earlier answer, withdrawn' })).toBeTruthy();
    expect(screen.getByText('The letter was deleted after its retention period.')).toBeTruthy();
    expect(screen.getByText(/Unknown admin/)).toBeTruthy();
  });

  it('names what is wrong with a letter', () => {
    const problems = [
      fail(415, 'file.unsupported-type'),
      fail(413, 'other'),
      fail(503, 'file.scan-unavailable'),
      fail(403, 'other'),
      fail(500, 'internal'),
    ].map(({ failure }) => letterProblemOf(failure));
    expect(problems).toEqual(['type', 'size', 'scan', 'denied', 'unavailable']);
    for (const problem of problems) {
      expect(messages['tax-answers']['letter-error']).toHaveProperty(problem);
    }
  });
});

describe('the topics of the lawyer', () => {
  it('stand in a table of their own', () => {
    mount();
    for (const [name, topics] of [
      ['Tax adviser', TAX_TOPICS],
      ['Lawyer', LEGAL_TOPICS],
    ] as const) {
      const table = within(screen.getByRole('table', { name }));
      for (const topic of topics) {
        expect(table.getByText(messages['tax-answers'].topic[topic])).toBeTruthy();
      }
      // The header row and one row for each topic.
      expect(table.getAllByRole('row')).toHaveLength(topics.length + 1);
    }
  });

  it('are the same as in the API, and sales do not wait for them', () => {
    const port = join(__dirname, '../../../api/src/platform/market-config/legal-topics.ts');
    const list = /LEGAL_TOPICS = \[([^\]]*)\]/u.exec(readFileSync(port, 'utf8'))?.[1];
    expect([...list!.matchAll(/'([^']+)'/gu)].map(([, topic]) => topic)).toEqual([...LEGAL_TOPICS]);
    const { countOf } = READINESS_CHECKS.find(({ id }) => id === 'answers')!;
    const topics = TOPICS.map((topic) => ({
      topic,
      state: isLegal(topic) ? 'waiting' : 'answered',
    }));
    expect(countOf({ topics })).toEqual({ open: 0, total: TAX_TOPICS.length });
  });
});

describe('the topics on hold', () => {
  it('are the same as in the API', () => {
    const domain = join(__dirname, '../../../api/src/modules/tax/domain/adviser-topic.ts');
    const list = /TOPICS_ON_HOLD[^=]*= new Set<AdviserTopic>\(\[([^\]]*)\]/u.exec(
      readFileSync(domain, 'utf8'),
    )?.[1];
    expect([...list!.matchAll(/'([^']+)'/gu)].map(([, topic]) => topic)).toEqual([
      ...TOPICS_ON_HOLD,
    ]);
  });
});

describe('the printed question list', () => {
  it('asks at least one question with an example on every topic', () => {
    render(wrap(<QuestionList />));
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(TAX_TOPICS.length);
    for (const topic of TAX_TOPICS) {
      const list = messages['tax-answers'].questions.list[topic];
      expect(list.length).toBeGreaterThan(0);
      for (const { ask, example } of list) {
        expect(
          screen.getByText(new RegExp(ask.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))),
        ).toBeTruthy();
        expect(example).not.toBe('');
      }
    }
  });
});
