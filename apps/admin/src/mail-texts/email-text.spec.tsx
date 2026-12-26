// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/settings/emails/ordering.shipped',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { toast } from '@mondapac/ui';
import { callApi } from '../api/client.ts';
import { GuardedCallContext, STEP_UP_CANCELLED } from '../step-up/step-up.tsx';
import { TRANSLATION_EDIT_PERMISSION } from '../translations/types.ts';
import { EmailTextPage } from './email-text-page.tsx';
import {
  defaultText,
  differences,
  frameDocument,
  isSameText,
  paragraphsOf,
  publishBlock,
  slotLine,
  slotFaults,
  startingText,
  type EmailDraft,
  type EmailPart,
  type EmailPreview,
  type EmailText,
} from './text-types.ts';
import {
  EMAIL_TEXTS_EDIT,
  EMAIL_TEXTS_PUBLISH,
  EMAIL_TEXTS_VIEW,
  emailOfTextHref,
  emailTextHref,
  isMailId,
} from './types.ts';

const call = vi.mocked(callApi);
const PATH = 'notifications/admin/mail-texts/ordering.shipped';
const ALL = [EMAIL_TEXTS_VIEW, EMAIL_TEXTS_EDIT, EMAIL_TEXTS_PUBLISH];

const part = (
  id: string,
  type: string,
  name: string,
  over: Partial<EmailPart> = {},
): EmailPart => ({
  id,
  type,
  name,
  text: `Default ${id}`,
  lock: null,
  slotsAllowed: [],
  slotsRequired: [],
  value: null,
  gap: null,
  isRemovable: false,
  takesParagraphAfter: false,
  ...over,
});
const PARTS = [
  part('subject', 'subject', 'Subject', {
    text: 'Order {orderNumber} left',
    slotsAllowed: ['orderNumber', 'storeName'],
    slotsRequired: ['orderNumber'],
  }),
  part('heading', 'heading', 'Heading', { takesParagraphAfter: true }),
  part('opening', 'paragraph', 'Opening text', { isRemovable: true, takesParagraphAfter: true }),
  part('next', 'paragraph', 'Next step'),
  part('promise', 'paragraph', 'Promise', { lock: 'condition', gap: 'space' }),
  part('carrier', 'fact', 'Carrier', { lock: 'data', value: 'carrierName' }),
];
const EMAIL: EmailText = {
  mail: 'ordering.shipped',
  state: null,
  name: 'Order shipped',
  recipient: 'customer',
  topic: 'order',
  sentWhen: 'when a parcel leaves',
  editability: 'editable',
  version: 2,
  isEditingOn: true,
  revision: 0,
  translationLanguages: 0,
  parts: PARTS,
  samples: { orderNumber: 'MP-1', storeName: 'Sample store' },
  limits: { subject: 100, part: 600 },
  published: null,
  attention: null,
  draft: null,
  lastChanged: null,
};
const draftOf = (heading: string, over: Partial<EmailDraft> = {}): EmailDraft => {
  const text = defaultText(PARTS);
  return {
    version: 3,
    text: { ...text, texts: { ...text.texts, heading } },
    isBaseChanged: false,
    problems: [],
    warnings: [],
    publishSubject: `subject of ${heading}`,
    ...over,
  };
};
const PREVIEW: EmailPreview = {
  from: 'written',
  languages: ['en-AU'],
  language: 'en-AU',
  senderName: 'Sample shop',
  subject: 'Order MP-1 left',
  previewLine: 'The first line',
  text: 'Plain words',
  html: '<html><head></head><body>Rich words</body></html>',
  problems: [],
  warnings: [],
};

const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const refused = (status: number, code: string, details?: { readonly retryAt?: string }) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
type Answer = ReturnType<typeof ok> | ReturnType<typeof refused>;

let preview: () => Answer;
let stored: EmailText | null;
let change: () => Answer;
let history: (path: string) => Answer;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  preview = () => ok(PREVIEW);
  stored = EMAIL;
  change = () => ok({ version: 3 });
  history = () => ok({ items: [], next: null });
  call.mockReset();
  call.mockImplementation((method: string, path: string) =>
    Promise.resolve(
      path.endsWith('/preview')
        ? preview()
        : path.includes('/history')
          ? history(path)
          : method === 'GET'
            ? stored === null
              ? refused(0, 'network')
              : ok(stored)
            : change(),
    ),
  );
  // A page wide enough for the preview beside the fields.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const mount = (
  email: EmailText = EMAIL,
  keys: readonly string[] = [EMAIL_TEXTS_VIEW, EMAIL_TEXTS_EDIT],
) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <EmailTextPage
        initial={email}
        permissionKeys={keys}
        csrfToken="tok"
        address="admin@example.com"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const sent = (method: string, end: string) =>
  call.mock.calls.filter(([m, path]) => m === method && path.endsWith(end));

describe('the rules of the form', () => {
  it('fits a stored text to the parts of today', () => {
    const text = startingText({
      ...EMAIL,
      draft: draftOf('Mine', {
        text: {
          texts: { heading: 'Mine', gone: 'x', promise: 'changed' },
          removed: ['opening', 'next', 'gone'],
          added: [],
        },
      }),
    });
    expect(text).toEqual({
      texts: { subject: 'Order {orderNumber} left', heading: 'Mine', next: 'Default next' },
      removed: ['opening'],
      added: [],
    });
  });

  it('sees no change in spaces and line breaks', () => {
    const text = defaultText(PARTS);
    const spaced = { ...text, texts: { ...text.texts, heading: ' Default\n heading ' } };
    expect(isSameText(text, spaced)).toBe(true);
  });

  it('names what differs, a moved paragraph too', () => {
    const one = { ...defaultText(PARTS), added: [{ id: 'added-1', after: 'heading', text: 'A' }] };
    const two = {
      ...one,
      texts: { ...one.texts, next: 'New' },
      added: [{ id: 'added-1', after: 'opening', text: 'A' }],
    };
    expect(differences(PARTS, one, two)).toEqual([
      { id: 'next', name: 'Next step', first: 'Default next', second: 'New', places: null },
      { id: 'added-1', name: null, first: 'A', second: 'A', places: ['heading', 'opening'] },
    ]);
  });

  it('knows the details of a part and the parts of a paragraph', () => {
    expect(slotFaults(PARTS[0]!, 'For {customer} and {customer}')).toEqual({
      missing: ['orderNumber'],
      unknown: ['customer'],
    });
    expect(paragraphsOf(PARTS).map((group) => group.length)).toEqual([1, 1, 1, 2, 1]);
  });

  it('gives an email the address of its page', () => {
    expect(emailTextHref({ mail: 'a.b', state: null })).toBe('/settings/emails/a.b');
    expect(emailTextHref({ mail: 'a.b', state: 'late' })).toBe('/settings/emails/a.b?state=late');
    expect(emailOfTextHref(undefined)).toBe('/settings/emails');
    expect(emailOfTextHref('../x')).toBe('/settings/emails');
    // The page takes the names its server relays, and no others.
    expect(['a.b', 'identity.mail.sign-in'].map(isMailId)).toEqual([true, true]);
    for (const none of ['ab', '1a.b', '-a.b', '..', 'a..b', 'A.b', `a.${'b'.repeat(99)}`]) {
      expect(isMailId(none)).toBe(false);
    }
  });
});

describe('the editor of one email', () => {
  it('saves the whole text as a draft at the version it read', async () => {
    mount();
    type('Heading', ' On its\n way ');
    change = () => ok(draftOf('On its way'));
    stored = { ...EMAIL, version: 3, draft: draftOf('On its way') };
    fireEvent.click(button('Save draft'));
    await screen.findByText('Draft');
    expect(sent('PUT', '/draft')[0]!.slice(1, 4)).toEqual([
      `${PATH}/draft`,
      { state: null, expectedVersion: 2, text: draftOf('On its way').text },
      'tok',
    ]);
    expect(field('Heading').value).toBe('On its way');
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
  });

  it('shows locked parts as words with the reason, and offers no field for them', () => {
    mount();
    expect(screen.queryByRole('textbox', { name: 'Promise' })).toBeNull();
    expect(screen.getAllByText('Locked')).toHaveLength(2);
    // Beside the open words of the same paragraph.
    const group = screen.getByRole('group', {
      name: 'These parts are one paragraph in the email',
    });
    expect(within(group).getByRole('textbox', { name: 'Next step' })).toBeTruthy();
    expect(within(group).getByText('Default promise')).toBeTruthy();
    expect(screen.getByText('[carrier name]')).toBeTruthy();
  });

  it('puts a detail into the words', async () => {
    mount();
    fireEvent.click(button('Insert a detail into Subject'));
    fireEvent.click(screen.getByRole('menuitem', { name: /store name/ }));
    await waitFor(() => expect(document.activeElement).toBe(field('Subject')));
    expect(field('Subject').value).toBe('Order {orderNumber} left {storeName}');
  });

  it('takes a paragraph out only after a question, and puts it back with its words', async () => {
    mount();
    type('Opening text', 'My opening');
    fireEvent.click(button('Remove Opening text'));
    expect(field('Opening text')).toBeTruthy();
    fireEvent.click(button('Remove'));
    const putBack = await screen.findByRole('button', { name: 'Put back Opening text' });
    await waitFor(() => expect(document.activeElement).toBe(putBack));
    fireEvent.click(putBack);
    await waitFor(() => expect(document.activeElement).toBe(field('Opening text')));
    expect(field('Opening text').value).toBe('My opening');
  });

  it('adds up to three paragraphs, only where one may stand', async () => {
    mount();
    for (let at = 1; at <= 3; at += 1) {
      fireEvent.click(button('Add paragraph'));
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'After Heading',
        'After Opening text',
      ]);
      fireEvent.click(screen.getByRole('menuitem', { name: 'After Heading' }));
      await waitFor(() => expect(document.activeElement).toBe(field(`Added paragraph ${at}`)));
    }
    expect(screen.queryByRole('button', { name: 'Add paragraph' })).toBeNull();
  });

  it('says beside the field what the checks found, and above it what has no field', async () => {
    preview = () =>
      ok({
        ...PREVIEW,
        problems: [
          { code: 'part.slots', part: 'subject' },
          { code: 'content.new-rule', part: 'heading' },
          { code: 'part.unknown', part: 'gone' },
        ],
        warnings: [{ code: 'content.emoji', part: 'opening' }],
      });
    mount({ ...EMAIL, draft: null });
    type('Subject', 'No number');
    expect(await screen.findByText('Put the detail {orderNumber} back.')).toBeTruthy();
    expect(field('Subject').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('These words cannot be used here. Change them.')).toBeTruthy();
    expect(screen.getByText('Warning: Some mail apps do not show emoji well.')).toBeTruthy();
    expect(screen.getByText(/has a part that this email does not have any more/)).toBeTruthy();
  });

  it('has words for every code of the checks', () => {
    // The codes of apps/api/src/platform/mail/texts/edited-text.ts and content-rules.ts.
    const codes = [
      ...['unknown', 'view-only'].map((code) => ['mail', code]),
      ['text', 'unreadable'],
      ...['unknown', 'locked', 'missing', 'not-removable', 'blank', 'too-long'].map((code) => [
        'part',
        code,
      ]),
      ...['hidden-characters', 'slots'].map((code) => ['part', code]),
      ...['not-allowed', 'misplaced'].map((code) => ['paragraph', code]),
      ...'letters address markup secret reply warning-undone brand claim advertising fixed-offer payment decision reason badge exclamation emoji promotional'
        .split(' ')
        .map((code) => ['content', code]),
      ['subject', 'long'],
    ];
    const known = messages.emails.editor.problem as unknown as Record<
      string,
      Record<string, string>
    >;
    expect(codes.filter(([group, code]) => known[group!]?.[code!] === undefined)).toEqual([]);
  });

  it('keeps the words when somebody else saved first, and saves over them on request', async () => {
    mount();
    type('Heading', 'Mine');
    change = () => refused(409, 'notifications.conflict');
    stored = {
      ...EMAIL,
      version: 5,
      draft: draftOf('Theirs', { version: 5 }),
      lastChanged: {
        at: '2026-12-26T00:00:00.000Z',
        byDisplayName: 'Another Admin',
        byKind: 'member',
      },
    };
    fireEvent.click(button('Save draft'));
    await screen.findByText('Another Admin saved this email first');
    expect(field('Heading').value).toBe('Mine');
    fireEvent.click(button('Compare'));
    expect(screen.getByText('Theirs')).toBeTruthy();
    change = () => ok(draftOf('Mine'));
    fireEvent.click(button('Save draft'));
    await waitFor(() => expect(sent('PUT', '/draft')).toHaveLength(2));
    expect(sent('PUT', '/draft')[1]![2]).toMatchObject({ expectedVersion: 5 });
  });

  it('takes the other text only after a question', async () => {
    mount();
    type('Heading', 'Mine');
    change = () => refused(409, 'notifications.conflict');
    stored = { ...EMAIL, version: 5, draft: draftOf('Theirs', { version: 5 }) };
    fireEvent.click(button('Save draft'));
    fireEvent.click(await screen.findByRole('button', { name: 'Use their text' }));
    expect(field('Heading').value).toBe('Mine');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Use their text' }),
    );
    await waitFor(() => expect(field('Heading').value).toBe('Theirs'));
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
  });

  it('keeps the words when saving fails', async () => {
    mount();
    type('Heading', 'Mine');
    change = () => refused(0, 'network');
    fireEvent.click(button('Save draft'));
    await screen.findByText(/That did not work. Your words are still here/);
    expect(field('Heading').value).toBe('Mine');
  });

  it('saves the same words again when only the default changed', async () => {
    mount({ ...EMAIL, version: 3, draft: draftOf('Mine', { isBaseChanged: true }) });
    change = () => ok(draftOf('Mine', { version: 4 }));
    stored = { ...EMAIL, version: 4, draft: draftOf('Mine', { version: 4 }) };
    fireEvent.click(button('Keep my text'));
    await waitFor(() => expect(screen.queryByText('The default text changed')).toBeNull());
    expect(sent('PUT', '/draft')[0]![2]).toMatchObject({
      expectedVersion: 3,
      text: draftOf('Mine').text,
    });
  });

  it('says when a saved draft has mistakes', async () => {
    mount();
    type('Heading', 'www.example.com');
    const draft = draftOf('www.example.com', {
      problems: [{ code: 'content.address', part: 'heading' }],
    });
    change = () => ok(draft);
    stored = { ...EMAIL, version: 3, draft };
    const said = vi.spyOn(toast, 'info').mockImplementation(() => '');
    fireEvent.click(button('Save draft'));
    await waitFor(() => expect(said).toHaveBeenCalledWith(expect.stringContaining('mistakes')));
  });

  it('does not call an edited text sent that is not used', async () => {
    mount({
      ...EMAIL,
      published: draftOf('Old').text,
      attention: { reason: 'misfit', problems: [] },
    });
    expect(await screen.findByText(/^The edited text, which is not sent now/)).toBeTruthy();
  });

  it('puts a wrong place on the choice of the place', async () => {
    preview = () =>
      ok({ ...PREVIEW, problems: [{ code: 'paragraph.misplaced', part: 'added-1' }] });
    const draft = draftOf('Mine');
    const added = [{ id: 'added-1', after: 'gone', text: 'More words' }];
    mount({ ...EMAIL, draft: { ...draft, text: { ...draft.text, added } } });
    await screen.findByText(/Choose another place/);
    expect(field('Added paragraph 1').getAttribute('aria-invalid')).toBeNull();
    expect(screen.getByLabelText('Where it stands').getAttribute('aria-invalid')).toBe('true');
  });

  it('discards the draft after a question', async () => {
    mount({ ...EMAIL, version: 3, draft: draftOf('Mine') });
    fireEvent.click(button('More actions'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Discard draft…' }));
    expect(sent('POST', '/draft/discard')).toEqual([]);
    fireEvent.click(button('Discard draft'));
    await waitFor(() => expect(field('Heading').value).toBe('Default heading'));
    expect(sent('POST', '/draft/discard')[0]![2]).toEqual({ state: null, expectedVersion: 3 });
  });

  it('says that a test has the saved words', () => {
    mount();
    type('Heading', 'Mine');
    fireEvent.click(button('Send me a test'));
    expect(screen.getByText(/You have changes that are not saved/)).toBeTruthy();
  });

  it('offers no publish while editing is off, and says so', () => {
    mount({ ...EMAIL, isEditingOn: false, draft: draftOf('Mine') }, ALL);
    expect(screen.getByText(/Edited texts cannot be published yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(button('History')).toBeTruthy();
  });
});

describe('publishing', () => {
  const READY: EmailText = { ...EMAIL, version: 3, draft: draftOf('Mine') };
  const PUBLISHED: EmailText = {
    ...EMAIL,
    version: 4,
    revision: 1,
    published: draftOf('Mine').text,
  };
  const dialog = () => within(screen.getByRole('dialog'));
  const publish = () => fireEvent.click(dialog().getByRole('button', { name: 'Publish' }));
  const open = (email: EmailText = READY, keys = ALL) => {
    mount(email, keys);
    fireEvent.click(button('Publish'));
  };
  const DONE = { version: 4, revision: 1, requestNumber: null };

  it('says what stands against it, in the order it has to be dealt with', () => {
    const problems = [{ code: 'part.blank', part: 'heading' }];
    const same = draftOf('Default heading');
    const old = draftOf('Old').text;
    const kept = { ...EMAIL, published: draftOf('Mine').text, draft: draftOf('Mine') };
    const changed = { reason: 'default-changed', problems: [] } as const;
    const cases: [EmailText, boolean, ReturnType<typeof publishBlock>][] = [
      [EMAIL, false, 'none'],
      [EMAIL, true, 'unsaved'],
      [READY, true, 'unsaved'],
      [{ ...EMAIL, draft: draftOf('x', { problems, isBaseChanged: true }) }, false, 'mistakes'],
      [{ ...EMAIL, draft: draftOf('x', { isBaseChanged: true }) }, false, 'default-changed'],
      [{ ...EMAIL, draft: same }, false, 'same'],
      [{ ...EMAIL, draft: same, published: old }, false, null],
      [kept, false, 'same'],
      // "Keep my text": the same words on the new default.
      [{ ...kept, attention: changed }, false, null],
      [READY, false, null],
    ];
    expect(cases.map(([email, dirty]) => publishBlock(email, dirty))).toEqual(
      cases.map(([, , block]) => block),
    );
  });

  it('waits for the draft to be saved, and says why', () => {
    mount(EMAIL, ALL);
    expect(screen.getByText('There is no draft to publish.')).toBeTruthy();
    type('Heading', 'Mine');
    const waiting = button('Publish');
    expect(waiting.getAttribute('aria-disabled')).toBe('true');
    const why = document.getElementById(waiting.getAttribute('aria-describedby') ?? '');
    expect(why?.textContent).toBe('Save the draft before you publish.');
    fireEvent.click(waiting);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows what changes and asks the code for exactly these words', async () => {
    const guarded = vi.fn(() => Promise.resolve(ok(DONE)));
    render(
      <GuardedCallContext.Provider value={guarded as never}>
        <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
          <EmailTextPage
            initial={READY}
            permissionKeys={ALL}
            csrfToken="tok"
            address="admin@example.com"
            zone="Australia/Brisbane"
          />
        </NextIntlClientProvider>
      </GuardedCallContext.Provider>,
    );
    fireEvent.click(button('Publish'));
    expect(dialog().getByText('Default heading')).toBeTruthy();
    expect(dialog().getByText('Mine')).toBeTruthy();
    expect(dialog().queryByRole('radio')).toBeNull();
    fireEvent.change(dialog().getByRole('textbox'), { target: { value: ' Shorter ' } });
    stored = PUBLISHED;
    publish();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(guarded).toHaveBeenCalledExactlyOnceWith(
      'POST',
      `${PATH}/publish`,
      { state: null, expectedVersion: 3, changeKind: 'meaning-changed', note: 'Shorter' },
      'tok',
      { actionKey: 'notifications.mail-text.publish', subject: 'subject of Mine' },
    );
    expect(screen.getByText('Edited')).toBeTruthy();
    expect(screen.queryByText('Draft')).toBeNull();
    expect(button('Publish').getAttribute('aria-disabled')).toBe('true');
  });

  it('asks what becomes of the translations only where there are some', async () => {
    open({ ...READY, translationLanguages: 2 });
    expect(dialog().getByRole('group', { name: /Translations \(2 languages\)/ })).toBeTruthy();
    const [meaning, small] = dialog().getAllByRole<HTMLInputElement>('radio');
    expect(meaning!.checked).toBe(true);
    fireEvent.click(small!);
    change = () => refused(409, 'notifications.mail-text-not-a-small-fix');
    publish();
    await screen.findByText(/This is more than a small fix/);
    expect(sent('POST', '/publish')[0]![2]).toMatchObject({ changeKind: 'small-fix', note: null });
    expect(meaning!.checked).toBe(true);
  });

  it('names the System request a second admin looks at it in', async () => {
    const said = vi.spyOn(toast, 'success').mockImplementation(() => '');
    open();
    stored = PUBLISHED;
    change = () => ok({ ...DONE, requestNumber: 1204 });
    publish();
    await waitFor(() => expect(said).toHaveBeenCalledWith(expect.stringContaining('SR-1204')));
  });

  it.each([
    [
      refused(429, 'notifications.mail-text-limit', { retryAt: '2026-12-26T02:30:00.000Z' }),
      /You can publish again on 26 Dec 2026 at 12:30/,
    ],
    [refused(429, 'notifications.mail-text-limit'), /Try again later/],
    [refused(403, 'access.denied'), /Your role does not include this/],
    [refused(0, 'network'), /We could not tell whether it was published/],
    [refused(400, 'validation.failed'), /It was not published. The draft stays/],
  ])('keeps the question open when it is refused: %j', async (answer, words) => {
    open();
    change = () => answer;
    publish();
    expect(await dialog().findByText(words)).toBeTruthy();
    expect(field('Heading').value).toBe('Mine');
  });

  it('stays as it was when the code is not given', async () => {
    open();
    change = () => refused(0, STEP_UP_CANCELLED);
    publish();
    await waitFor(() =>
      expect(dialog().getByRole('button', { name: 'Publish' }).getAttribute('aria-disabled')).toBe(
        null,
      ),
    );
    expect(dialog().queryByRole('alert')).toBeNull();
  });

  it('shows the text of the admin who was first beside these words', async () => {
    open();
    change = () => refused(409, 'notifications.conflict');
    stored = { ...EMAIL, version: 5, draft: draftOf('Theirs', { version: 5 }) };
    publish();
    const told = await screen.findByText('Somebody else saved this email first');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement?.contains(told)).toBe(true));
    expect(screen.getByText(/It was not published, because this email changed/)).toBeTruthy();
    expect(field('Heading').value).toBe('Mine');
  });

  it('says that the text is in force when only the first answer was lost', async () => {
    const said = vi.spyOn(toast, 'success').mockImplementation(() => '');
    open();
    change = () => refused(502, 'upstream');
    publish();
    await dialog().findByText(/We could not tell/);
    change = () => refused(409, 'notifications.conflict');
    stored = PUBLISHED;
    publish();
    await waitFor(() => expect(said).toHaveBeenCalledWith(expect.stringContaining('already')));
    expect(screen.queryByText(/It was not published/)).toBeNull();
  });

  it('says so too when somebody saved a new draft after it', async () => {
    const said = vi.spyOn(toast, 'success').mockImplementation(() => '');
    open();
    change = () => refused(409, 'notifications.conflict');
    stored = { ...PUBLISHED, version: 6, draft: draftOf('Theirs', { version: 6 }) };
    publish();
    await waitFor(() => expect(said).toHaveBeenCalledWith(expect.stringContaining('newer draft')));
    expect(field('Heading').value).toBe('Theirs');
    expect(screen.queryByText(/It was not published/)).toBeNull();
  });

  it('shows the words that somebody else published first', async () => {
    open();
    change = () => refused(409, 'notifications.conflict');
    stored = { ...PUBLISHED, version: 6, published: draftOf('Theirs').text };
    publish();
    await screen.findByText(/It was not published, because this email changed/);
    expect(field('Heading').value).toBe('Mine');
  });

  it('does not say that it was not published when it is, and publishing is off now', async () => {
    const said = vi.spyOn(toast, 'success').mockImplementation(() => '');
    open();
    change = () => refused(409, 'notifications.mail-text-editing-off');
    stored = { ...PUBLISHED, isEditingOn: false };
    publish();
    await waitFor(() => expect(said).toHaveBeenCalledWith(expect.stringContaining('already')));
    expect(screen.queryByText(/It was not published/)).toBeNull();
  });

  it.each([
    ['their text is kept', 'default-changed', 'Mine'],
    ['the default replaces a text that does not fit', 'misfit', 'Default heading'],
  ] as const)('never calls a refused publish done where %s', async (_, reason, heading) => {
    const said = vi.spyOn(toast, 'success').mockImplementation(() => '');
    const waiting: EmailText = {
      ...READY,
      revision: 1,
      published: draftOf('Mine').text,
      draft: draftOf(heading),
      attention: { reason, problems: [] },
    };
    open(waiting);
    change = () => refused(409, 'notifications.mail-text-editing-off');
    stored = { ...waiting, isEditingOn: false };
    publish();
    await screen.findByText(/because publishing was switched off/);
    cleanup();

    open(waiting);
    change = () => refused(409, 'notifications.conflict');
    stored = { ...waiting, version: 9, draft: draftOf('Theirs', { version: 9 }) };
    publish();
    await screen.findByText(/It was not published, because this email changed/);
    expect(said).not.toHaveBeenCalled();
  });

  it('says that it cannot tell when the email cannot be read after a conflict', async () => {
    open();
    change = () => {
      stored = null;
      return refused(409, 'notifications.conflict');
    };
    publish();
    await screen.findByText(/We could not tell whether it was published/);
  });

  it('says so when publishing was switched off meanwhile', async () => {
    open();
    change = () => refused(409, 'notifications.mail-text-editing-off');
    stored = { ...READY, isEditingOn: false };
    publish();
    await screen.findByText(/because publishing was switched off/);
  });

  it('shows how the email stands when it is not like the page any more', async () => {
    open();
    change = () => refused(409, 'notifications.mail-text-default-changed');
    stored = { ...READY, draft: draftOf('Mine', { isBaseChanged: true }) };
    publish();
    await screen.findByText(/It was not published, because this email changed/);
    expect(screen.getByText('The default text changed')).toBeTruthy();
    expect(button('Publish').getAttribute('aria-disabled')).toBe('true');
  });

  it('says what becomes of the translations where there is nothing to choose', () => {
    const attention = { reason: 'default-changed', problems: [] } as const;
    const kept = { ...READY, published: draftOf('Old').text, attention };
    open({ ...kept, translationLanguages: 2 });
    expect(dialog().getByText('Translations (2 languages)')).toBeTruthy();
    expect(dialog().getByText(/get the English text until/)).toBeTruthy();
    expect(dialog().queryByRole('radio')).toBeNull();
    cleanup();
    open({ ...READY, translationLanguages: null });
    expect(dialog().getByText(/The translations could not be checked/)).toBeTruthy();
  });

  it('shows where a paragraph went that only moved', () => {
    const added = (after: string) => [{ id: 'added-1', after, text: 'More' }];
    const text = defaultText(PARTS);
    open({
      ...READY,
      published: { ...text, added: added('heading') },
      draft: draftOf('x', { text: { ...text, added: added('opening') } }),
    });
    expect(dialog().getByText('After Heading')).toBeTruthy();
    expect(dialog().getByText('After Opening text')).toBeTruthy();
  });

  it('calls the default by its name', () => {
    open({ ...PUBLISHED, draft: draftOf('Default heading', { version: 4 }) });
    expect(
      screen.getByRole('dialog', { name: 'Put "Order shipped" back on its default text?' }),
    ).toBeTruthy();
  });

  it('is for the admins with the permission, also without the one to edit', () => {
    mount(READY, [EMAIL_TEXTS_VIEW, EMAIL_TEXTS_EDIT]);
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(screen.getByText(/Your role can write drafts but not publish them/)).toBeTruthy();
    cleanup();
    mount(READY, [EMAIL_TEXTS_VIEW, EMAIL_TEXTS_PUBLISH]);
    expect(button('Publish').getAttribute('aria-disabled')).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
  });

  it('makes the default the draft after a question', async () => {
    mount(PUBLISHED, ALL);
    fireEvent.click(button('More actions'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reset to default…' }));
    expect(sent('POST', '/draft/reset')).toEqual([]);
    stored = { ...PUBLISHED, version: 5, draft: draftOf('Default heading', { version: 5 }) };
    fireEvent.click(button('Reset to default'));
    await waitFor(() => expect(field('Heading').value).toBe('Default heading'));
    expect(sent('POST', '/draft/reset')[0]![2]).toEqual({ state: null, expectedVersion: 4 });
    // The draft is the default already.
    fireEvent.click(button('More actions'));
    expect(screen.queryByRole('menuitem', { name: 'Reset to default…' })).toBeNull();
  });
});

describe('the history', () => {
  const version = (revision: number, over: object = {}) => ({
    revision,
    action: 'published',
    changeKind: 'meaning-changed',
    note: null,
    at: '2026-12-20T02:00:00.000Z',
    byDisplayName: 'Sample Admin',
    changes: [
      { part: 'subject', name: 'Subject', before: null, after: `Words ${revision} {orderNumber}` },
    ],
    ...over,
  });
  const EDITED: EmailText = { ...EMAIL, version: 9, revision: 22, published: draftOf('Now').text };

  it('shows who, when, what and the note, and reads older ones on request', async () => {
    history = (path) =>
      path.includes('before=')
        ? ok({ items: [version(1, { action: 'all-reset', byDisplayName: null })], next: null })
        : ok({
            items: [version(22, { note: 'Shorter' }), version(21, { changeKind: 'small-fix' })],
            next: 21,
          });
    mount({ ...EDITED, state: 'late' }, ALL);
    fireEvent.click(button('History'));
    await screen.findByText('Published. Note: Shorter');
    expect(screen.getAllByText('Sent now')).toHaveLength(1);
    expect(screen.getByText('Words 22 [order number]')).toBeTruthy();
    expect(screen.getByText('Published as a small fix')).toBeTruthy();
    fireEvent.click(button('Show older'));
    const older = await screen.findByRole('button', { name: /together with all emails/ });
    await waitFor(() => expect(document.activeElement).toBe(older));
    expect(sent('GET', '/history?state=late&before=21')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
    expect(slotLine('{storeName} x')).toBe('[store name] x');
  });

  it('makes an old text the draft after a question', async () => {
    history = () => ok({ items: [version(22), version(21)], next: null });
    mount({ ...EDITED, draft: draftOf('Mine') }, ALL);
    fireEvent.click(button('History'));
    // The one that is sent now has nothing to restore.
    fireEvent.click(await screen.findByRole('button', { name: /Version 21/ }));
    fireEvent.click(button('Restore version 21…'));
    expect(screen.queryByRole('button', { name: 'Restore version 22…' })).toBeNull();
    const question = within(screen.getByRole('dialog', { name: 'Restore version 21?' }));
    expect(question.getByText(/The draft you have now is replaced/)).toBeTruthy();
    expect(sent('POST', '/draft/restore')).toEqual([]);
    stored = { ...EDITED, version: 10, draft: draftOf('Old') };
    fireEvent.click(question.getByRole('button', { name: 'Restore as draft' }));
    await waitFor(() => expect(field('Heading').value).toBe('Old'));
    expect(sent('POST', '/draft/restore')[0]![2]).toEqual({
      state: null,
      expectedVersion: 9,
      revision: 21,
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is there to read without the permission to edit, and says when it is empty or fails', async () => {
    mount(EMAIL, [EMAIL_TEXTS_VIEW]);
    fireEvent.click(button('History'));
    await screen.findByText(/Nothing was published yet/);
    cleanup();
    history = () => refused(500, 'internal');
    mount(EDITED, [EMAIL_TEXTS_VIEW]);
    fireEvent.click(button('History'));
    await screen.findByText(/The history could not be loaded/);
    history = () => ok({ items: [version(22), version(21)], next: null });
    fireEvent.click(button('Try again'));
    fireEvent.click(await screen.findByRole('button', { name: /Version 21/ }));
    expect(screen.queryByRole('button', { name: /^Restore/ })).toBeNull();
  });
});

describe('an email nobody changes here', () => {
  it.each([
    [{ recipient: 'admin', topic: 'security' }, /security email to admins/],
    [{ recipient: 'seller', topic: 'certificates' }, /what a certificate counts for/],
    [{ topic: 'security' }, /Every part of this email is fixed: it holds warnings/],
  ] as const)('says why it is view only', async (over, reason) => {
    mount({ ...EMAIL, ...over, editability: 'view-only' });
    expect(screen.getByText(reason)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    await screen.findByText('Order MP-1 left');
    expect(sent('POST', '/preview')[0]![2]).toMatchObject({ source: 'in-force', text: null });
  });

  it('shows an admin without the permission the saved words', async () => {
    mount({ ...EMAIL, draft: draftOf('Mine') }, [EMAIL_TEXTS_VIEW]);
    expect(screen.getByText(/Your role can see the texts/)).toBeTruthy();
    expect(screen.getByText('Mine')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /test|remove|add/i })).toBeNull();
    await waitFor(() =>
      expect(sent('POST', '/preview')[0]![2]).toMatchObject({ source: 'saved', text: null }),
    );
  });

  it('has neither text nor preview while the email has no parts', () => {
    mount({ ...EMAIL, editability: 'not-yet', parts: [] });
    expect(screen.getByText('Editing opens soon')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });
});

describe('the preview', () => {
  it('shows the email in a frame that may do nothing', async () => {
    mount();
    const frame = await screen.findByTitle('The email with made-up details');
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('srcdoc')).toContain('Rich words');
    expect(frame.getAttribute('srcdoc')).toContain('<base target="_blank">');
    expect(frameDocument('<HEAD>')).toContain('<base');
    fireEvent.click(screen.getByRole('radio', { name: 'Plain text' }));
    expect(screen.getByText('Plain words')).toBeTruthy();
  });

  it('asks again with the words on the screen once they rest', async () => {
    mount();
    await screen.findByText('Order MP-1 left');
    type('Heading', 'One');
    type('Heading', 'Two');
    await waitFor(() => expect(sent('POST', '/preview')).toHaveLength(2), { timeout: 2000 });
    expect(sent('POST', '/preview')[1]![2]).toMatchObject({
      source: 'written',
      text: { texts: { heading: 'Two' } },
    });
  });

  it('keeps the form working when it cannot be loaded', async () => {
    preview = () => refused(500, 'internal');
    mount();
    await screen.findByText(/The preview could not be loaded/);
    preview = () => ok(PREVIEW);
    type('Heading', 'Mine');
    fireEvent.click(button('Try again'));
    await screen.findByText('Order MP-1 left');
    expect(field('Heading').value).toBe('Mine');
  });

  it('says when the words are not translated', async () => {
    preview = () => ok({ ...PREVIEW, languages: ['en-AU', 'fa'] });
    mount(EMAIL, [EMAIL_TEXTS_VIEW, EMAIL_TEXTS_EDIT, TRANSLATION_EDIT_PERMISSION]);
    fireEvent.change(await screen.findByLabelText('Language of the email'), {
      target: { value: 'fa' },
    });
    await screen.findByText(/not fully translated into Persian/);
    expect(sent('POST', '/preview').at(-1)![2]).toMatchObject({ language: 'fa' });
    expect(screen.getByRole('link', { name: 'Open Translations' }).getAttribute('href')).toBe(
      '/content/translations?language=fa',
    );
  });

  it('says beside the fields that the checks failed where the preview is closed', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(375);
    preview = () => refused(500, 'internal');
    mount();
    await screen.findByText(/so the checks may be out of date/);
    expect(button('Try again')).toBeTruthy();
  });

  it('opens in a window where there is no room beside the fields', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(375);
    mount();
    expect(screen.queryByRole('heading', { name: 'Preview' })).toBeNull();
    fireEvent.click(button('Preview'));
    expect(await screen.findByTitle('The email with made-up details')).toBeTruthy();
  });
});
