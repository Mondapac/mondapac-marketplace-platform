// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import '../../test/confirm-question.ts';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('@mondapac/ui', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { toast } from '@mondapac/ui';
import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { CampaignEmailsSection } from './campaign-emails.tsx';
import {
  emailProblemOf,
  fieldProblemsOf,
  paragraphsOf,
  type CampaignEmail,
  type CampaignEmails,
} from './email-types.ts';
import type { CampaignDetail } from './types.ts';

const call = vi.mocked(callApi);
const id = (n: string) => `0190a000-0000-7000-8000-0000000000${n}`;
const EMAILS = `marketing/admin/campaigns/${id('a1')}/emails`;
const ONE = `marketing/admin/campaign-emails/${id('e1')}`;
const nobody = {
  sent: 0,
  heldOut: 0,
  weeklyLimit: 0,
  noConsent: 0,
  noAddress: 0,
  failed: 0,
  uncertain: 0,
};
const draft: CampaignEmail = {
  id: id('e1'),
  channel: 'email',
  kind: 'offers',
  texts: {
    en: {
      subject: 'Your iftar table',
      heading: 'Everything for iftar',
      paragraphs: ['From sellers near you.', 'Until Sunday.'],
      button: 'See the offers',
    },
  },
  linkId: id('c1'),
  groupId: null,
  status: 'DRAFT',
  version: 4,
  audience: 812,
  sampleAt: '2027-02-08T00:00:00Z',
  sendAt: null,
  startedAt: null,
  finishedAt: null,
  halt: null,
  recipients: nobody,
  blockers: [],
  approvable: false,
};
const link = {
  id: id('c1'),
  slug: 'iftar',
  label: 'Email button',
  path: '/offers',
  active: true,
  version: 1,
  createdAt: '2026-12-24T00:00:00Z',
  opens: 0,
};
const group = { groupId: id('d1'), name: 'Regulars', archived: false };
const read = (patch: Partial<CampaignEmails> = {}): CampaignEmails => ({
  mode: 'live',
  pushMode: 'off',
  languages: ['en', 'fa'],
  approvalAbove: 1000,
  holdOutBps: 500,
  linkCounting: true,
  emails: [draft],
  ...patch,
});
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const no = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
type Answer = ReturnType<typeof ok> | ReturnType<typeof no>;
interface Around {
  readonly links?: Answer;
  readonly groups?: Answer;
  /** The answers of the commands in turn; the last one repeats. */
  readonly commands?: readonly Answer[];
}
function answers(emails: Answer, around: Around = {}) {
  const { links = ok({ links: [link] }), groups = ok({ items: [group] }) } = around;
  const { commands = [ok({ id: id('e1') })] } = around;
  let turn = 0;
  call.mockImplementation((method, path) => {
    const answer =
      method !== 'GET'
        ? commands[Math.min(turn++, commands.length - 1)]!
        : path === EMAILS
          ? emails
          : path.endsWith('/links')
            ? links
            : groups;
    return Promise.resolve(answer as Awaited<ReturnType<typeof callApi>>);
  });
}
const toasts = () => vi.mocked(toast.success).mock.calls.map(([words]) => words);
const commands = () =>
  call.mock.calls
    .filter(([method]) => method !== 'GET')
    .map(([method, target, body]) =>
      body === undefined ? [method, target] : [method, target, body],
    );
const show = async (patch: { manage?: boolean; state?: CampaignDetail['state'] } = {}) => {
  const { manage = true, state = 'RUNNING' } = patch;
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <StepUpProvider>
        <CampaignEmailsSection
          campaign={{ id: id('a1'), state }}
          manage={manage}
          csrfToken="csrf-1"
          zone="Australia/Brisbane"
        />
      </StepUpProvider>
    </NextIntlClientProvider>,
  );
  await waitFor(() => expect(screen.queryByText('Loading the emails')).toBeNull());
};
const dialog = () => within(screen.getByRole('dialog'));
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const inDialog = (name: string) => fireEvent.click(dialog().getByRole('button', { name }));
const menu = (item: string) => {
  fireEvent.click(screen.getAllByRole('button', { name: /^Actions for Your iftar table/u })[0]!);
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};
const menuItems = () => {
  fireEvent.click(screen.getAllByRole('button', { name: /^Actions for Your iftar table/u })[0]!);
  return screen.getAllByRole('menuitem').map((item) => item.textContent);
};
const type = (label: string, value: string) =>
  fireEvent.change(dialog().getByLabelText(label), { target: { value } });

beforeEach(() => {
  call.mockReset();
  vi.mocked(toast.success).mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the emails of a campaign', () => {
  it('shows who gets an email, how many, and what became of it', async () => {
    const recipients = { ...nobody, sent: 1204, heldOut: 60, weeklyLimit: 3 };
    answers(
      ok(
        read({
          emails: [
            {
              ...draft,
              groupId: id('d1'),
              status: 'SENT',
              audience: 1300,
              startedAt: '2027-02-09T00:00:00Z',
              finishedAt: '2027-02-09T01:00:00Z',
              recipients,
            },
          ],
        }),
      ),
    );
    await show();
    expect(screen.getAllByText('Offers · Regulars').length).toBeGreaterThan(0);
    expect(screen.getAllByText('1,204').length).toBeGreaterThan(0);
    expect(screen.getAllByText('60 left out to compare').length).toBeGreaterThan(0);
    expect(screen.getAllByText('3 already had the most messages allowed').length).toBeGreaterThan(
      0,
    );
    expect(screen.queryByText(/refused by the mail service/)).toBeNull();
    expect(screen.getByText(/5% of the customers get nothing/)).toBeTruthy();
    expect(menuItems()).toEqual(['Read']);
  });

  it('says why nothing is sent while the Market has it switched off', async () => {
    answers(ok(read({ mode: 'off', emails: [{ ...draft, blockers: ['switched-off'] }] })));
    await show();
    expect(screen.getByText(/Sending is switched off in this market. You can write/)).toBeTruthy();
    expect(menuItems()).toEqual(['Edit…', 'Delete…']);
  });

  it('writes a draft: each line a paragraph, an empty language left out', async () => {
    answers(ok(read({ emails: [] })));
    await show();
    press('Write email…');
    fireEvent.change(dialog().getByLabelText('Customers'), { target: { value: id('d1') } });
    type('Subject', 'Dates week');
    type('Heading', 'Fresh dates');
    type('Text', 'First line.\n\n  Second line.  \n');
    type('Words on the button', 'See dates');
    inDialog('Save draft');
    await waitFor(() => expect(commands()).toHaveLength(1));
    expect(commands()[0]).toEqual([
      'POST',
      EMAILS,
      {
        kind: 'offers',
        linkId: id('c1'),
        groupId: id('d1'),
        texts: {
          en: {
            subject: 'Dates week',
            heading: 'Fresh dates',
            button: 'See dates',
            paragraphs: ['First line.', 'Second line.'],
          },
        },
      },
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('puts what the API found at its field, in the language it is in', async () => {
    const fields = [{ path: 'texts.fa.paragraphs.1', code: 'address' }];
    answers(ok(read()), { commands: [no(400, 'validation.failed', { fields })] });
    await show();
    menu('Edit…');
    fireEvent.change(dialog().getByLabelText('Language'), { target: { value: 'fa' } });
    type('Subject', 'موضوع');
    fireEvent.change(dialog().getByLabelText('Language'), { target: { value: 'en' } });
    inDialog('Save draft');
    await dialog().findByText(/^Paragraph 2: Leave out web and email addresses/);
    expect(dialog().getByLabelText<HTMLSelectElement>('Language').value).toBe('fa');
    expect(commands()[0]![2]).toMatchObject({ expectedVersion: 4 });
    expect(document.activeElement).toBe(dialog().getByLabelText('Text'));
    expect(dialog().getByRole('option', { name: 'Persian (needs a change)' })).toBeTruthy();
    // It goes once the field is changed.
    type('Text', 'خط');
    expect(dialog().queryByText(/^Paragraph 2/)).toBeNull();
  });

  it('asks before a text that was changed is thrown away', async () => {
    answers(ok(read()));
    await show();
    menu('Edit…');
    type('Subject', 'Changed');
    inDialog('Cancel');
    expect(screen.getByText(/unsaved/i)).toBeTruthy();
    expect(commands()).toEqual([]);
  });

  it('needs a link that is switched on before an email is written', async () => {
    answers(ok(read({ emails: [] })), { links: ok({ links: [{ ...link, active: false }] }) });
    await show();
    expect(screen.getByText(/First add a campaign link/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Write email…' })).toBeNull();
  });

  it('names what is missing instead of scheduling', async () => {
    answers(
      ok(read({ emails: [{ ...draft, blockers: ['not-counted', 'no-sample', 'link-off'] }] })),
    );
    await show();
    menu('Schedule…');
    expect(dialog().getByText('Send a test to yourself and read it.')).toBeTruthy();
    expect(dialog().getByText('The count is too old. Count the customers again.')).toBeTruthy();
    expect(dialog().queryByRole('button', { name: 'Schedule email' })).toBeNull();
  });

  it('schedules on the clock of the Market with a code for this very version', async () => {
    const asked = no(403, 'second-factor.required', {
      actionKey: 'marketing.campaign-email.send',
    });
    answers(ok(read()), {
      commands: [asked, ok({}), ok({ ...draft, status: 'AWAITING_APPROVAL' })],
    });
    await show();
    menu('Schedule…');
    expect(dialog().getByText('It goes to about 812 customers who agreed.')).toBeTruthy();
    expect(dialog().getByText(/more than 1,000 customers, a second admin/)).toBeTruthy();
    inDialog('Schedule email');
    expect(dialog().getByText('Choose a day and a time.')).toBeTruthy();
    expect(commands()).toEqual([]);
    type('Send on', '2027-02-10T10:00');
    inDialog('Schedule email');
    const code = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    fireEvent.paste(within(code).getAllByRole('textbox')[0]!, {
      clipboardData: { getData: () => '123456' },
    });
    await waitFor(() => expect(commands()).toHaveLength(3));
    const request = [
      'POST',
      `${ONE}/schedule`,
      { expectedVersion: 4, sendAt: '2027-02-10T00:00:00.000Z' },
    ];
    expect(commands()[0]).toEqual(request);
    expect(commands()[1]![2]).toMatchObject({ subject: `${id('e1')}:4` });
    expect(commands()[2]).toEqual(request);
    // It is not scheduled when the answer says that a second admin comes first.
    await waitFor(() => expect(toasts()).toEqual([expect.stringContaining('Not scheduled yet')]));
  });

  it('says at the time field that no email leaves at night', async () => {
    const fields = [{ path: 'sendAt', code: 'quiet-hours' }];
    answers(ok(read()), { commands: [no(400, 'validation.failed', { fields })] });
    await show();
    menu('Schedule…');
    type('Send on', '2027-02-10T22:00');
    inDialog('Schedule email');
    await dialog().findByText(/No marketing email is sent at this hour/);
  });

  it('lets the second person read the email before the yes', async () => {
    const waiting: CampaignEmail = {
      ...draft,
      status: 'AWAITING_APPROVAL',
      sendAt: '2020-02-10T00:00:00Z',
      startedAt: '2020-02-10T00:00:00Z',
      halt: 'audience-grew',
      recipients: { ...nobody, sent: 40 },
      approvable: true,
    };
    answers(ok(read({ emails: [waiting] })));
    await show();
    menu('Read and approve…');
    expect(dialog().getByText('From sellers near you.')).toBeTruthy();
    expect(dialog().getByText(/sending starts soon after you approve/)).toBeTruthy();
    expect(dialog().getByText(/More customers than were counted/)).toBeTruthy();
    expect(dialog().getByText('Already sent')).toBeTruthy();
    expect(dialog().getByText('Email button · /offers')).toBeTruthy();
    inDialog('Approve email');
    await waitFor(() =>
      expect(commands()).toEqual([['POST', `${ONE}/approve`, { expectedVersion: 4 }]]),
    );
  });

  it('offers no yes to who wrote it, and nothing but reading to a viewer', async () => {
    const waiting: CampaignEmail = { ...draft, status: 'AWAITING_APPROVAL' };
    answers(ok(read({ emails: [waiting] })));
    await show();
    expect(menuItems()).toEqual(['Read', 'Back to draft…', 'Stop…']);
    cleanup();
    await show({ manage: false });
    expect(menuItems()).toEqual(['Read']);
    expect(screen.queryByRole('button', { name: 'Write email…' })).toBeNull();
  });

  it('stops a running email after saying how many got it, and never takes it back', async () => {
    const sending: CampaignEmail = {
      ...draft,
      status: 'SENDING',
      startedAt: '2027-02-09T00:00:00Z',
      recipients: { ...nobody, sent: 40 },
    };
    answers(ok(read({ emails: [sending] })));
    await show();
    expect(menuItems()).toEqual(['Read', 'Stop…']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Stop…' }));
    expect(dialog().getByText(/40 customers already got it/)).toBeTruthy();
    inDialog('Stop email');
    await waitFor(() => expect(commands()).toEqual([['POST', `${ONE}/stop`, {}]]));
  });

  it('asks before a draft is deleted', async () => {
    answers(ok(read()));
    await show();
    menu('Delete…');
    expect(commands()).toEqual([]);
    inDialog('Delete draft');
    await waitFor(() => expect(commands()).toEqual([['DELETE', `${ONE}?expectedVersion=4`]]));
  });

  it('sends a test only to the admin, and says when their address is not confirmed', async () => {
    answers(ok(read()), { commands: [no(409, 'marketing.sample-no-address')] });
    await show();
    menu('Send a test to meTo your own email address, marked as a test.');
    await waitFor(() =>
      expect(commands()).toEqual([['POST', `${ONE}/sample`, { expectedVersion: 4 }]]),
    );
  });

  it('reads again while the customers are counted, not once they are', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    answers(ok(read({ emails: [{ ...draft, audience: null, blockers: ['not-counted'] }] })));
    await show();
    const readings = () => call.mock.calls.filter(([, path]) => path === EMAILS).length;
    const before = readings();
    answers(ok(read()));
    await act(() => vi.advanceTimersByTimeAsync(21_000));
    expect(readings()).toBe(before + 1);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(readings()).toBe(before + 1);
  });

  it('keeps the emails when the groups may not be read', async () => {
    answers(ok(read({ emails: [{ ...draft, groupId: id('d1') }] })), {
      groups: no(403, 'permission.denied'),
    });
    await show();
    expect(screen.getAllByText('Offers · A customer group').length).toBeGreaterThan(0);
    menu('Edit…');
    // The group it has stays chosen.
    expect(dialog().getByLabelText<HTMLSelectElement>('Customers').value).toBe(id('d1'));
    expect(dialog().getByText(/You can’t see the customer groups/)).toBeTruthy();
  });

  it('offers another try when it cannot be read', async () => {
    answers(no(503, 'marketing.unavailable'));
    await show();
    answers(ok(read()));
    press('Try again');
    expect((await screen.findAllByText('Your iftar table')).length).toBeGreaterThan(0);
  });
});

describe('the phone notifications of a campaign', () => {
  const notification: CampaignEmail = {
    ...draft,
    channel: 'push',
    texts: { en: { title: 'Your iftar table', body: 'Offers until Sunday.' } },
  };

  it('are not mentioned while the Market has them off', async () => {
    answers(ok(read()));
    await show();
    expect(screen.queryByRole('button', { name: 'Write notification…' })).toBeNull();
    expect(screen.queryByText(/notification/iu)).toBeNull();
  });

  it('writes one with a title and a text', async () => {
    answers(ok(read({ pushMode: 'live', emails: [] })));
    await show();
    press('Write notification…');
    expect(dialog().queryByLabelText('Subject')).toBeNull();
    type('Title', 'Fresh dates');
    type('Text', 'New season dates are in.');
    inDialog('Save draft');
    await waitFor(() => expect(commands()).toHaveLength(1));
    expect(commands()[0]).toEqual([
      'POST',
      EMAILS,
      {
        channel: 'push',
        kind: 'offers',
        linkId: id('c1'),
        groupId: null,
        texts: { en: { title: 'Fresh dates', body: 'New season dates are in.' } },
      },
    ]);
  });

  it('changes a draft as what it is, and puts a refused text at its field', async () => {
    const refused = no(422, 'validation.failed', {
      fields: [{ path: 'texts.en.body', code: 'address' }],
    });
    answers(ok(read({ pushMode: 'live', emails: [notification] })), { commands: [refused] });
    await show();
    menu('Edit…');
    type('Text', 'See shop.example');
    inDialog('Save draft');
    expect(await dialog().findByText(/A tap opens the link you choose/u)).toBeTruthy();
    expect(commands()[0]).toMatchObject([
      'PATCH',
      ONE,
      { channel: 'push', texts: { en: { title: 'Your iftar table', body: 'See shop.example' } } },
    ]);
  });

  it('has a mode of its own, and says which of the two is switched off', async () => {
    answers(ok(read({ mode: 'off', pushMode: 'live', emails: [draft, notification] })));
    await show();
    expect(screen.getByText('Emails')).toBeTruthy();
    expect(screen.queryByText('Phone notifications')).toBeNull();
    expect(screen.getByText(/Sending is switched off in this market. You can write/u)).toBeTruthy();
    // The two say the same, so the name of each button also says which one it is.
    const open = (channel: string) => {
      const name = `Actions for Your iftar table, ${channel}`;
      fireEvent.click(screen.getAllByRole('button', { name })[0]!);
      const items = screen.getAllByRole('menuitem').map((item) => item.textContent);
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      return items;
    };
    expect(open('Email')).not.toContain('Schedule…');
    expect(open('Phone notification')).toContain('Schedule…');
  });

  it('says of an email too that the week holds messages of both kinds', async () => {
    const sent = {
      ...draft,
      status: 'SENT',
      startedAt: '2027-02-20T01:00:00Z',
      recipients: { ...draft.recipients, weeklyLimit: 3 },
    } as const;
    answers(ok(read({ pushMode: 'live', emails: [sent] })));
    await show();
    expect(screen.getAllByText('3 already had the most messages allowed').length).toBeGreaterThan(
      0,
    );
  });

  it('shows its second person the title and the text', async () => {
    const waits = { ...notification, status: 'AWAITING_APPROVAL', approvable: true } as const;
    answers(ok(read({ pushMode: 'live', emails: [waits] })));
    await show();
    menu('Read and approve…');
    expect(dialog().getByText('Offers until Sunday.')).toBeTruthy();
    expect(dialog().getByRole('button', { name: 'Approve notification' })).toBeTruthy();
    expect(dialog().queryByText(/Subject:|Button:/u)).toBeNull();
  });
});

describe('the answers of the API', () => {
  it('reads the place of a refused text and leaves the rest to the general words', () => {
    const failure = (fields: readonly { path: string; code: string }[]) => ({
      status: 400,
      code: 'validation.failed',
      details: { fields },
    });
    expect(
      fieldProblemsOf(
        failure([
          { path: 'texts.en.heading', code: 'end-mark' },
          { path: 'texts.en.paragraphs', code: 'count' },
          { path: 'linkId', code: 'not-found' },
          { path: 'texts.en.subject', code: 'something-new' },
        ]),
      ),
    ).toEqual([
      { language: 'en', field: 'heading', code: 'end-mark', paragraph: null },
      { language: 'en', field: 'text', code: 'count', paragraph: null },
      { language: null, field: 'linkId', code: 'gone', paragraph: null },
      { language: 'en', field: 'subject', code: 'other', paragraph: null },
    ]);
    expect(fieldProblemsOf(failure([{ path: '', code: 'too-many' }]))).toBeNull();
    expect(emailProblemOf(failure([{ path: '', code: 'too-many' }]))).toBe('too-many');
    expect(emailProblemOf(failure([{ path: 'sendAt', code: 'value' }]))).toBe('time');
    expect(emailProblemOf({ status: 403, code: 'permission.denied' })).toBe('denied');
    expect(emailProblemOf({ status: 500, code: 'x' })).toBe('generic');
  });

  it('takes the lines of the field as paragraphs', () => {
    expect(paragraphsOf(' a \n\n\nb\n')).toEqual(['a', 'b']);
    expect(paragraphsOf(' \n')).toEqual([]);
  });
});
