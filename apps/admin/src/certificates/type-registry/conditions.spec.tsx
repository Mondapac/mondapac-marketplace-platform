// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { agree } from '../../../test/confirm-question.ts';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../../server/server-fetch.ts', () => ({ serverGet: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { serverGet } from '../../server/server-fetch.ts';
import {
  conditionProblems,
  conditionsContent,
  conditionsOf,
  daysIn,
  fixedRows,
  newKey,
} from './conditions.ts';
import { readActivities } from './read-activities.ts';
import { TypeDetailView } from './type-detail.tsx';
import { TypeNewForm } from './type-new-form.tsx';
import { TypeRevisionForm } from './type-revision-form.tsx';
import {
  DEFAULT_CONDITION_LIMITS as LIMITS,
  type ActivityOption,
  type DiffEntry,
  type TypeContent,
  type TypeDetail,
  type TypeNewOptions,
  type TypeProposal,
  type TypeRequirement,
} from './types.ts';

const call = vi.mocked(callApi);
const get = vi.mocked(serverGet);
const TYPE = '0190a000-0000-7000-8000-0000000000a1';
const BUTCHER = '0190a000-0000-7000-8000-00000000ac01';
const BAKERY = '0190a000-0000-7000-8000-00000000ac02';
const RETIRED = '0190a000-0000-7000-8000-00000000ac03';
const activities: readonly ActivityOption[] = [
  { id: BUTCHER, name: 'Butcher', active: true },
  { id: BAKERY, name: 'Bakery', active: true },
  { id: RETIRED, name: 'Market stall', active: false },
];
const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );

const text = (key: string, title: string, required = true): TypeRequirement => ({
  key,
  kind: 'short-text',
  required,
  locales: { 'en-AU': { title, help: null } },
  choices: [],
});
const content = (over: Partial<TypeContent> = {}): TypeContent => ({
  verificationMode: 'THIRD_PARTY_DOCUMENT',
  requiresIssuerRegistry: true,
  requiresDocument: true,
  requiresExpiry: true,
  defaultBasis: 'SELLER_REQUIRED',
  autoApproveSelfDeclaration: false,
  badgeIconKey: 'text',
  locales: {
    'en-AU': {
      name: 'Halal',
      customerDescription: 'Halal certified',
      claimTerms: ['halal'],
      sellerGuide: 'Scan both sides.',
    },
  },
  requirements: [text('site', 'Slaughter site'), text('contact', 'Contact at the issuer', false)],
  eligibleActivityIds: [BUTCHER],
  maxValidityMonths: 12,
  minDaysLeft: 30,
  reminderDays: [30, 7],
  reviewChecks: [{ key: 'logo', text: 'The logo matches the issuer.' }],
  ...over,
});
const detail = (over: Partial<TypeContent> = {}, type: Partial<TypeDetail> = {}): TypeDetail => ({
  typeId: TYPE,
  code: 'halal',
  status: 'active',
  version: 3,
  published: { revisionNo: 2, createdAt: '2026-11-01T01:00:00.000Z', content: content(over) },
  activeIssuers: 1,
  pendingRevision: null,
  pendingReactivation: null,
  ...type,
});
const edit = (type = detail(), known: readonly ActivityOption[] | null = activities) =>
  wrap(<TypeRevisionForm type={type} csrfToken="c" activities={known} />);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const review = () => {
  click('Review changes');
  return screen.getByRole('dialog', { name: 'Save this change?' });
};
const sent = () => (call.mock.calls.at(-1)?.[2] as { content: TypeContent }).content;
const saved = () =>
  call.mockResolvedValue({
    ok: true,
    status: 200,
    body: { outcome: 'published', typeId: TYPE, revisionNo: 3 },
  });

let assigned = '';
beforeEach(() => {
  call.mockReset();
  get.mockReset();
  assigned = '';
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  vi.stubGlobal('location', {
    ...window.location,
    assign: (url: string) => {
      assigned = url;
    },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('conditions of a type', () => {
  it('reads what it sends: a saved type gives the same content back', () => {
    const saved = content();
    const draft = conditionsOf(saved, ['en-AU']);
    expect(conditionsContent(draft, true, LIMITS)).toEqual({
      requirements: saved.requirements,
      eligibleActivityIds: [BUTCHER],
      maxValidityMonths: 12,
      minDaysLeft: 30,
      reminderDays: [30, 7],
      reviewChecks: saved.reviewChecks,
    });
    // The dates are about an expiry date: without one the API refuses them.
    expect(conditionsContent(draft, false, LIMITS)).toMatchObject({
      maxValidityMonths: null,
      minDaysLeft: null,
      reminderDays: [],
    });
  });

  it('reads reminder days in any order, and refuses anything that is not a short list of days', () => {
    expect(daysIn(' 7, 30 1', LIMITS)).toEqual([30, 7, 1]);
    expect(daysIn('', LIMITS)).toEqual([]);
    for (const bad of ['30, 30', '0', '367', '-3', '3.5', 'soon', '1,2,3,4,5,6,7'])
      expect(daysIn(bad, LIMITS), bad).toBeUndefined();
  });

  it('names a wrong limit, and checks no date when there is no expiry date', () => {
    const draft = {
      ...conditionsOf(content(), ['en-AU']),
      maxValidity: '121',
      minDays: 'ten',
      reminders: '0',
    };
    expect(conditionProblems(draft, true, LIMITS)).toEqual({
      'max-validity': 'max-validity',
      'min-days': 'min-days',
      reminders: 'reminders',
    });
    expect(conditionProblems(draft, false, LIMITS)).toEqual({});
    expect(
      conditionProblems({ ...draft, maxValidity: '1', minDays: '29', reminders: '' }, true, LIMITS),
    ).toEqual({ 'min-days': 'min-days-exceeds' });
  });

  it('gives a key the API takes, also for a title without Latin letters', () => {
    expect(newKey('Slaughter site (address)', [], 'requirement')).toBe('slaughter-site-address');
    expect(newKey('Slaughter site', ['slaughter-site'], 'requirement')).toBe('slaughter-site-2');
    expect(newKey('محل ذبح', ['requirement-1'], 'requirement')).toBe('requirement-2');
    expect(newKey('9'.repeat(200) + ' ' + 'a'.repeat(200), [], 'choice')).toMatch(
      /^[a-z][a-z0-9-]{1,31}$/,
    );
  });

  it('lists what every seller gives, from the rules of the type', () => {
    const type = { issuer: true, document: true, expiry: true, maxValidity: true };
    expect(fixedRows({ ...type, mode: 'THIRD_PARTY_DOCUMENT' })).toEqual([
      'issuer',
      'document',
      'number',
      'issue-date',
      'expiry',
    ]);
    expect(
      fixedRows({ ...type, mode: 'SELF_DECLARATION', document: false, maxValidity: false }),
    ).toEqual(['declaration', 'expiry']);
  });
});

describe('conditions in the change form', () => {
  it('opens clean, and marks only the changes that need a second admin', async () => {
    saved();
    edit();
    expect(screen.queryByRole('button', { name: 'Review changes' })).toBeNull();
    type(/Longest validity/, '24');
    type(/Fewest days left/, '60');
    const dialog = review();
    const lines = within(dialog).getAllByRole('listitem');
    expect(lines).toHaveLength(2);
    expect(within(lines[0]!).getByText('Needs a second admin')).toBeTruthy();
    expect(within(lines[1]!).queryByText('Needs a second admin')).toBeNull();
    expect(within(dialog).getByText(/1 change needs a second admin\. The whole save/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save the change' }));
    await waitFor(() => expect(assigned).toContain('done=revision-published'));
    expect(sent()).toMatchObject({ maxValidityMonths: 24, minDaysLeft: 60 });
  });

  it('says a stricter save is published at once', () => {
    edit();
    type(/Longest validity/, '6');
    expect(within(review()).getByText(/published at once/)).toBeTruthy();
  });

  it('says every change of a proposed type goes to another admin', () => {
    edit(detail({}, { status: 'proposed' }));
    type(/Longest validity/, '24');
    const dialog = review();
    expect(
      within(dialog).getByText(/This type has to be approved, with these changes/),
    ).toBeTruthy();
    expect(within(dialog).queryByText('Needs a second admin')).toBeNull();
  });

  it('warns at the top when an earlier change still waits', () => {
    edit(detail({}, { pendingRevision: proposal([]) }));
    expect(screen.getByText(/You can't save another change until it is answered/)).toBeTruthy();
    type(/Longest validity/, '6');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Review changes' }).disabled).toBe(
      true,
    );
    fireEvent.submit(document.querySelector('form')!);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('adds a requirement with its choices, and Enter in the dialog never sends the page', async () => {
    saved();
    edit();
    click('Add requirement');
    const dialog = screen.getByRole('dialog', { name: 'Add requirement' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(within(dialog).getByText('Enter a title.')).toBeTruthy();
    expect(within(dialog).getByText('Choose an answer type.')).toBeTruthy();
    const put = (label: RegExp | string, value: string) =>
      fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    put('Title', 'Stunning method');
    put('Answer type', 'choice');
    put('Choice 1', 'None');
    put('Choice 2', ' none ');
    const enter = () =>
      fireEvent.keyDown(within(dialog).getByLabelText('Choice 2'), { key: 'Enter' });
    expect(enter()).toBe(false);
    expect(within(dialog).getAllByText('Another choice has this label.')).toHaveLength(2);
    put('Choice 2', 'Reversible');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move choice 2 up' }));
    enter();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByText('3 of 12')).toBeTruthy();
    fireEvent.click(within(review()).getByRole('button', { name: 'Save the change' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(sent().requirements?.at(-1)).toEqual({
      key: 'stunning-method',
      kind: 'choice',
      required: true,
      locales: { 'en-AU': { title: 'Stunning method', help: null } },
      choices: [
        { key: 'reversible', labels: { 'en-AU': 'Reversible' } },
        { key: 'none', labels: { 'en-AU': 'None' } },
      ],
    });
  });

  it('keeps the key when a title changes, and asks before a requirement is removed', async () => {
    saved();
    edit();
    click('Edit Slaughter site');
    const dialog = screen.getByRole('dialog', { name: 'Edit requirement' });
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Site address' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    click(/Remove Contact at the issuer/);
    await agree();
    const confirm = review();
    const removed = within(confirm).getByText('Requirement: Contact at the issuer').closest('li')!;
    expect(within(removed).getByText('Needs a second admin')).toBeTruthy();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Save the change' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(sent().requirements).toEqual([text('site', 'Site address')]);
  });

  it('asks for the title in every language, and opens the one that is missing', () => {
    edit(
      detail({
        locales: {
          'en-AU': { name: 'Halal', customerDescription: 'x', claimTerms: ['halal'] },
          ar: { name: 'حلال', customerDescription: 'x', claimTerms: ['حلال'] },
        },
        requirements: [],
      }),
    );
    click('Add requirement');
    const dialog = screen.getByRole('dialog', { name: 'Add requirement' });
    expect(within(dialog).getByText('Still to write: Australian English, Arabic')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Site' } });
    fireEvent.change(within(dialog).getByLabelText('Answer type'), { target: { value: 'date' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(within(dialog).getByLabelText<HTMLSelectElement>('Language').value).toBe('ar');
    expect(within(dialog).getByText('Enter a title.')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'الموقع' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('refuses an empty review check and a wrong limit, each under its field', () => {
    edit();
    click('Add check');
    expect(document.activeElement).toBe(screen.getAllByLabelText('What to check')[1]);
    type(/Reminder days/, '30, 30');
    click('Review changes');
    const summary = screen.getByRole('alert', { name: 'Problems with the form' });
    expect(within(summary).getAllByRole('link')).toHaveLength(2);
    expect(within(summary).getByRole('link', { name: /^Check 2: / })).toBeTruthy();
    fireEvent.click(within(summary).getByRole('link', { name: /up to 6 different numbers/ }));
    expect(document.activeElement).toBe(screen.getByLabelText(/Reminder days/));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('clears the limits when certificates stop having an expiry date', async () => {
    saved();
    edit();
    fireEvent.click(screen.getByLabelText('Needs an expiry date'));
    expect(screen.queryByLabelText(/Longest validity/)).toBeNull();
    fireEvent.click(within(review()).getByRole('button', { name: 'Save the change' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(sent()).toMatchObject({
      requiresExpiry: false,
      maxValidityMonths: null,
      minDaysLeft: null,
      reminderDays: [],
    });
  });

  it('keeps the activities it cannot read, and does not let them be changed', async () => {
    saved();
    edit(detail(), null);
    expect(screen.getByText(/can't be read right now/)).toBeTruthy();
    type(/Longest validity/, '6');
    fireEvent.click(within(review()).getByRole('button', { name: 'Save the change' }));
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(sent().eligibleActivityIds).toEqual([BUTCHER]);
  });

  it('names the requirement and the check a refusal is about', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 422,
        code: 'type.revision-invalid',
        details: {
          issues: [
            {
              path: 'content',
              code: 'type.requirement-forbidden-word',
              requirement: 1,
              locale: 'en-AU',
            },
            { path: 'content', code: 'type.review-check-text-invalid', check: 0 },
          ],
        },
      },
    });
    const seen: Element[] = [];
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      seen.push(this);
    };
    edit();
    type(/Longest validity/, '6');
    const dialog = review();
    Object.defineProperty(dialog, 'scrollHeight', { value: 900 });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save the change' }));
    expect(
      await within(dialog).findByText(/^Contact at the issuer, Australian English: .*word/),
    ).toBeTruthy();
    expect(within(dialog).getByText(/^Check 1: The text is empty/)).toBeTruthy();
    // After the list of changes, beside Save, and brought into view: the list can be long.
    const box = within(dialog)
      .getByText(/The change wasn't saved/)
      .closest('[aria-live]')!;
    const last = within(dialog).getByText('Longest validity (months)');
    expect(last.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(dialog.scrollTop).toBe(900);
  });

  it('asks before Escape throws away what was written for a requirement', async () => {
    edit();
    click('Add requirement');
    const open = () => screen.queryByRole('dialog', { name: 'Add requirement' });
    const escape = () => fireEvent(open()!, new Event('cancel', { cancelable: true }));
    escape();
    expect(open()).toBeNull();
    click('Add requirement');
    fireEvent.change(within(open()!).getByLabelText('Title'), { target: { value: 'Site' } });
    escape();
    expect(open()).toBeTruthy();
    await agree('Discard');
    expect(open()).toBeNull();
    expect(screen.getByText('2 of 12')).toBeTruthy();
  });

  it('previews the draft as a seller reads it, without the review checks', () => {
    edit();
    type(/Guide for the seller/, 'Scan every page.');
    click('Preview as seller');
    const dialog = within(screen.getByRole('dialog', { name: 'Preview as seller' }));
    expect(dialog.getByText('Scan every page.')).toBeTruthy();
    expect(dialog.getByText('Slaughter site')).toBeTruthy();
    expect(dialog.getByText('Butcher')).toBeTruthy();
    expect(dialog.getByText('At least 30 days left when you apply')).toBeTruthy();
    expect(dialog.queryByText(/The logo matches/)).toBeNull();
    expect(dialog.getByText(/includes changes you haven't saved/)).toBeTruthy();
  });
});

describe('conditions of a new type', () => {
  const options: TypeNewOptions = {
    locales: ['en-AU'],
    verificationModes: ['THIRD_PARTY_DOCUMENT', 'SELF_DECLARATION'],
    defaultBases: ['SELLER_REQUIRED', 'NOT_APPLICABLE'],
    badgeArtworkKeys: ['text'],
    requirementKinds: ['confirmation', 'short-text'],
    limits: {
      ...LIMITS,
      codeMinLength: 2,
      codeMaxLength: 32,
      nameMaxLength: 80,
      descriptionMaxLength: 500,
      claimTermsPerLocale: 200,
      claimTermMaxLength: 100,
      reasonMaxLength: 500,
    },
  };
  it('sends the conditions with the type, after a last look that lists them', async () => {
    let refuse = false;
    call.mockImplementation(
      (_method, path) =>
        Promise.resolve(
          path.includes('impact-count')
            ? { ok: true, status: 200, body: { products: 0, offers: 0, total: 0, complete: true } }
            : refuse
              ? {
                  ok: false,
                  failure: {
                    status: 422,
                    code: 'type.revision-invalid',
                    details: {
                      issues: [
                        { path: 'content', code: 'type.review-check-text-invalid', check: 0 },
                      ],
                    },
                  },
                }
              : { ok: true, status: 201, body: { typeId: TYPE } },
        ) as never,
    );
    wrap(<TypeNewForm options={options} activities={activities} csrfToken="c" />);
    type('Code (required)', 'organic');
    fireEvent.click(screen.getByLabelText(/Certificate from an issuer/));
    type('Name (required)', 'Organic');
    type('Description for customers (required)', 'Reviewed by the platform.');
    type(/Claim terms/, 'organic');
    type(/Guide for the seller/, 'Send every page.');
    fireEvent.click(screen.getByLabelText('Needs an expiry date'));
    type(/Longest validity/, '12');
    click('Add check');
    type('What to check', 'The scope covers the product.');
    click('Review');
    const dialog = screen.getByRole('dialog', { name: /for approval/ });
    refuse = true;
    Object.defineProperty(dialog, 'scrollHeight', { value: 900 });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
    // A refusal shows after the last line of the dialog, and is brought into view.
    const why = await within(dialog).findByText(/^Check 1: The text is empty/);
    const last = within(dialog).getByText(
      /^Another admin has to approve it, unless your approval rules/,
    );
    expect(last.compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(dialog.scrollTop).toBe(900);
    refuse = false;
    expect(within(dialog).getByText('The scope covers the product.')).toBeTruthy();
    expect(within(dialog).getByText('All sellers')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(assigned).toContain('done=proposed'));
    expect(sent()).toMatchObject({
      requirements: [],
      eligibleActivityIds: [],
      maxValidityMonths: 12,
      minDaysLeft: null,
      reviewChecks: [{ key: 'check-1', text: 'The scope covers the product.' }],
      locales: { 'en-AU': { sellerGuide: 'Send every page.' } },
    });
  });
});

function proposal(diff: readonly DiffEntry[]): TypeProposal {
  return {
    id: 'prop-1',
    proposedAt: '2026-11-22T01:00:00.000Z',
    state: 'pending',
    version: 1,
    reason: null,
    diff,
    actions: {
      approve: { allowed: true },
      reject: { allowed: true },
      withdraw: { allowed: false },
    },
  };
}

describe('conditions on the page of a type', () => {
  it('shows every condition of the published revision', () => {
    wrap(
      <TypeDetailView
        type={detail({ eligibleActivityIds: [BUTCHER, RETIRED] })}
        name="Halal"
        canEdit={false}
        csrfToken="c"
        activities={activities}
      />,
    );
    expect(screen.getByText('Butcher, Market stall (inactive)')).toBeTruthy();
    for (const shown of [
      'Scan both sides.',
      'Slaughter site',
      'Contact at the issuer',
      '30, 7',
      'The logo matches the issuer.',
    ])
      expect(screen.getByText(shown), shown).toBeTruthy();
  });

  it.each([
    [{}, /^This is what a seller reads before applying\.$/],
    [{ pendingRevision: proposal([]) }, /The change that waits for a second admin isn't in it/],
    [{ status: 'proposed' as const }, /once this type is approved/],
    [{ status: 'inactive' as const }, /if this type is active again/],
  ])('says in the preview which version it shows', (over, note) => {
    wrap(<TypeDetailView type={detail({}, over)} name="Halal" canEdit={false} csrfToken="c" />);
    click('Preview as seller');
    const dialog = within(screen.getByRole('dialog', { name: 'Preview as seller' }));
    expect(dialog.getByText(note)).toBeTruthy();
    expect(dialog.queryByText(/haven't saved/)).toBeNull();
  });

  it('puts every line of a waiting change in words, with no key or id', () => {
    const line = (
      path: string,
      before: DiffEntry['before'],
      after: DiffEntry['after'],
    ): DiffEntry => ({ path, before, after, relaxes: false });
    wrap(
      <TypeDetailView
        type={detail(
          {},
          {
            pendingRevision: proposal([
              line('requirements.site.required', true, false),
              line('requirements.method', null, 'choice'),
              line('requirements.method.title.en-AU', null, 'Stunning method'),
              line('requirements.method.choices.none.en-AU', null, 'No stunning'),
              line('requirement-order', 'site, contact', 'contact, site'),
              line('eligibleActivities', 'listed', 'all'),
              line(`eligibleActivities.${BUTCHER}`, true, false),
              line('maxValidityMonths', '12', null),
              line('reviewChecks.logo', 'The logo matches the issuer.', null),
              line('guides.en-AU', 'Scan both sides.', 'Scan it.'),
            ]),
          },
        )}
        name="Halal"
        canEdit
        csrfToken="c"
        activities={activities}
      />,
    );
    const card = screen
      .getByRole('heading', { name: 'A change waiting for a second admin' })
      .closest('section')!;
    const words = card.textContent;
    for (const shown of [
      'Required or optional: Slaughter site',
      'Requirement: Stunning method',
      'Choice No stunning of Stunning method (Australian English)',
      'Contact at the issuer, Slaughter site',
      'All sellers',
      'Sellers with the activity Butcher',
      'No limit',
      'Extra review check',
      'Guide for the seller (Australian English)',
    ])
      expect(words).toContain(shown);
    expect(words).not.toMatch(/requirements\.|eligibleActivities|0190a000|reviewChecks/);
  });
});

describe('reading the business activities', () => {
  it('reads every page, retired ones too, and nothing without the permission', async () => {
    expect(await readActivities([], 'en-AU')).toBeNull();
    expect(get).not.toHaveBeenCalled();
    const item = (id: string, status: string, name: string) => ({
      id,
      code: id,
      status,
      names: { en: name },
    });
    get.mockResolvedValueOnce({
      kind: 'ok',
      body: { items: [item('b', 'active', 'Butcher')], nextAfterId: 'b' },
    } as never);
    get.mockResolvedValueOnce({
      kind: 'ok',
      body: { items: [item('a', 'inactive', 'Bakery')], nextAfterId: null },
    } as never);
    expect(await readActivities(['catalog.business-activity.read'], 'en-AU')).toEqual([
      { id: 'a', name: 'Bakery', active: false },
      { id: 'b', name: 'Butcher', active: true },
    ]);
    expect(get.mock.calls[1]?.[0]).toContain('afterId=b');
    get.mockResolvedValueOnce({ kind: 'unavailable' } as never);
    expect(await readActivities(['catalog.business-activity.read'], 'en-AU')).toBeNull();
  });
});
