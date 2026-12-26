// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { activityName } from './activity-name.ts';
import { SetupLayout } from './setup-layout.tsx';
import { StoreForm } from './store-form.tsx';
import type { ActivityChoice, MyFile } from './types.ts';

const call = vi.mocked(callApi);
const NAME = 'Store name';
const SLUG = 'Your store address';
const TAKEN = "That address isn't available. Try another.";

const file: MyFile = {
  version: 4,
  status: 'details-incomplete',
  submission: null,
  latestWithdrawal: null,
  draftComplete: false,
  missing: ['storeName', 'slug', 'activity', 'address', 'timezone'],
  general: { storeName: null, businessName: 'Noor Pty Ltd', phone: '0400', contactEmail: null },
  address: null,
  registeredAddress: null,
  serviceArea: null,
  outsideServiceArea: null,
  timezone: null,
  slug: null,
  identifier: null,
  taxRegistration: null,
  registerResult: null,
  zoneOptions: [],
};
const complete: MyFile = {
  ...file,
  missing: ['address', 'timezone'],
  general: { ...file.general, storeName: 'Noor Grocers' },
  slug: 'noor-grocers',
};
const items: ActivityChoice[] = [
  { id: 'a1', code: 'butcher', names: { 'en-AU': 'Butcher', fa: 'قصاب' } },
  { id: 'a2', code: 'grocery', names: { 'en-AU': 'Grocery' } },
  { id: 'a3', code: 'bakery', names: { fa: 'نانوایی' } },
];

const form = (props: Partial<ComponentProps<typeof StoreForm>> = {}) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <StoreForm
      file={file}
      csrfToken="t"
      storefrontAddress={null}
      claimWords={['halal', 'vegan']}
      choices={{ items, defaultLocale: 'en-AU' }}
      initialActivities={{ main: 'a1', extras: [] }}
      {...props}
    />
  </NextIntlClientProvider>
);
const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) =>
  fireEvent.change(input(label), { target: { value } });
const saveButton = () => screen.getByRole('button', { name: /Save and continue|Saving/ });
const press = () => fireEvent.click(saveButton());
const sent = () => call.mock.calls.map(([method, path, body]) => [`${method} ${path}`, body]);
/** Every save raises the version by one, as the API does; the activities answer has no more. */
function apiSaves(from = file.version) {
  let version = from;
  call.mockImplementation((method) =>
    Promise.resolve(
      method === 'POST'
        ? { ok: true, status: 200, body: { code: 'slug.available' } as never }
        : { ok: true, status: 200, body: { version: (version += 1) } as never },
    ),
  );
}

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe('activityName', () => {
  it('uses the seller language, then the default, then any name, then the code', () => {
    expect(activityName(items[0]!, 'fa', 'en-AU')).toBe('قصاب');
    expect(activityName(items[1]!, 'fa', 'en-AU')).toBe('Grocery');
    const zh = { id: 'z', code: 'z', names: { 'en-AU': 'Butcher', 'zh-Hans': '肉店' } };
    expect(activityName(zh, 'zh-Hans-AU', 'en-AU')).toBe('肉店');
    expect(activityName(items[2]!, 'en-AU', 'en-AU')).toBe('نانوایی');
    expect(activityName({ id: 'x', code: 'code-only', names: {} }, 'en-AU', 'en-AU')).toBe(
      'code-only',
    );
  });
});

describe('Your store: one button', () => {
  it('saves the name, the address and the activities, each over the version before it', async () => {
    apiSaves();
    render(form({ initialActivities: { main: 'a1', extras: ['a1', 'a2'] } }));
    type(NAME, 'Noor Grocers');
    press();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup/address'));
    expect(sent()).toEqual([
      [
        'PUT sellers/my-file/general',
        { ...file.general, storeName: 'Noor Grocers', expectedVersion: 4 },
      ],
      ['PUT sellers/my-file/slug', { slug: 'noor-grocers', expectedVersion: 5 }],
      [
        'PUT sellers/my-file/activities',
        // The main activity is never also an extra.
        { mainActivityId: 'a1', extraActivityIds: ['a2'], expectedVersion: 6 },
      ],
    ]);
  });

  it('sends nothing for an unchanged step and goes on', async () => {
    render(form({ file: complete }));
    press();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup/address'));
    expect(call).not.toHaveBeenCalled();
  });

  it('shows every problem at once, keeps what was typed and does not send a saved part again', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { version: 5 } });
    call.mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'slug.taken' } });
    render(form({ initialActivities: { main: null, extras: [] } }));
    type(NAME, 'Noor Grocers');
    press();
    expect(await screen.findByText(TAKEN)).toBeTruthy();
    expect(screen.getByText('Choose what you mainly sell.')).toBeTruthy();
    expect(input(NAME).value).toBe('Noor Grocers');
    // The focus moves in an effect after the render that shows the message.
    await waitFor(() => expect(document.activeElement).toBe(input(SLUG)));
    expect(router.push).not.toHaveBeenCalled();

    call.mockClear();
    call.mockResolvedValue({ ok: true, status: 200, body: { version: 6 } });
    type(SLUG, 'noor-brisbane');
    press();
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(sent()).toEqual([
      ['PUT sellers/my-file/slug', { slug: 'noor-brisbane', expectedVersion: 5 }],
    ]);
  });

  it('drops a problem once its input changes, leaves the others, and keeps the focus where it is', async () => {
    apiSaves();
    const problems = () => document.querySelectorAll('[aria-invalid="true"]');
    render(form({ claimWords: ['halal'], initialActivities: { main: null, extras: [] } }));
    press();
    await waitFor(() => expect(problems()).toHaveLength(3));
    // The page moves the focus first; only then does the seller go elsewhere.
    await waitFor(() => expect(document.activeElement).toBe(input(NAME)));
    input(SLUG).focus();
    type(SLUG, 'noor');
    expect(problems()).toHaveLength(2);
    expect(input(SLUG).getAttribute('aria-invalid')).not.toBe('true');
    expect(document.activeElement).toBe(input(SLUG));
    // The hint on the name shows as soon as the empty-field problem is gone.
    type(NAME, 'Noor Halal');
    expect(problems()).toHaveLength(1);
    expect(screen.getByText(/A store name with “halal” in it/i)).toBeTruthy();
    expect(screen.getByText('Choose what you mainly sell.')).toBeTruthy();
    // The next save says what is still wrong.
    type(NAME, '');
    press();
    await waitFor(() => expect(problems()).toHaveLength(2));
  });

  it('gives the focus to the message of a stopped save, not to an empty field beside it', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 409, code: 'conflict.stale' } });
    render(form({ initialActivities: { main: null, extras: [] } }));
    type(NAME, 'Noor Grocers');
    press();
    const message = await screen.findByText(/changed somewhere else/);
    await waitFor(() => expect(document.activeElement?.contains(message)).toBe(true));
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0);
  });

  describe('when the answer to a save is lost', () => {
    const lost = (status: number) =>
      ({ ok: false, failure: { status, code: 'access.unavailable' } }) as const;
    const fileNow = (more: Partial<MyFile>) =>
      ({ ok: true, status: 200, body: { ...file, ...more } }) as never;
    const loseFirst = async (status = 0) => {
      call.mockResolvedValueOnce(lost(status));
      render(form());
      type(NAME, 'Noor Grocers');
      press();
      await screen.findByText(/Something went wrong|couldn.t|Try again/i);
      call.mockClear();
    };

    // 503 is what the panel's own relay says when the API's answer does not come.
    it.each([0, 500, 503, 504])(
      'takes the version of its own save and goes on (%i)',
      async (status) => {
        await loseFirst(status);
        apiSaves(5);
        call.mockResolvedValueOnce(
          fileNow({ version: 5, general: { ...file.general, storeName: 'Noor Grocers' } }),
        );
        press();
        await waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup/address'));
        expect(call.mock.calls[0]!.slice(0, 2)).toEqual(['GET', 'sellers/my-file']);
        expect(sent()[1]).toEqual([
          'PUT sellers/my-file/general',
          { ...file.general, storeName: 'Noor Grocers', expectedVersion: 5 },
        ]);
      },
    );

    it.each([
      ['another change was made', { version: 5 }],
      ['nothing was saved', { version: 4 }],
    ])('keeps the version of the page when %s', async (_why, more) => {
      await loseFirst();
      apiSaves(4);
      call.mockResolvedValueOnce(fileNow(more));
      press();
      await waitFor(() => expect(sent().length).toBeGreaterThan(1));
      expect(sent()[1]![1]).toMatchObject({ expectedVersion: 4 });
    });

    it('asks again at the next press when the save arrives after it asked', async () => {
      await loseFirst();
      call.mockResolvedValueOnce(fileNow({ version: 4 }));
      call.mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'conflict.stale' } });
      press();
      await screen.findByText(/changed somewhere else/);
      call.mockClear();
      apiSaves(5);
      call.mockResolvedValueOnce(
        fileNow({ version: 5, general: { ...file.general, storeName: 'Noor Grocers' } }),
      );
      press();
      await waitFor(() => expect(router.push).toHaveBeenCalled());
      expect(call.mock.calls[0]!.slice(0, 2)).toEqual(['GET', 'sellers/my-file']);
      expect(sent()[1]![1]).toMatchObject({ expectedVersion: 5 });
    });

    it('sends the old name again when it is typed back after a save that arrived', async () => {
      call.mockResolvedValueOnce(lost(503));
      render(form({ file: complete }));
      const before = input(NAME).value;
      type(NAME, 'Another Name');
      press();
      await screen.findByText(/Something went wrong|couldn.t|Try again/i);
      call.mockClear();
      type(NAME, before);
      const version = complete.version + 1;
      apiSaves(version);
      call.mockResolvedValueOnce(
        fileNow({
          ...complete,
          version,
          general: { ...complete.general, storeName: 'Another Name' },
        }),
      );
      press();
      await waitFor(() => expect(router.push).toHaveBeenCalled());
      expect(sent()[1]).toEqual([
        'PUT sellers/my-file/general',
        { ...complete.general, storeName: before, expectedVersion: version },
      ]);
    });

    it.each([
      ['its first choice', { ...complete, missing: ['activity'] as MyFile['missing'] }, 5],
      // A later choice never raises the version: the new one is somebody else's change.
      ['a later choice', complete, 4],
    ])('knows %s of activities by the version', async (_what, before, expected) => {
      const now = complete.version + 1;
      call.mockResolvedValueOnce(lost(503));
      render(
        form({
          file: before,
          initialActivities: { main: before === complete ? 'a2' : 'a1', extras: [] },
        }),
      );
      if (before === complete) {
        vi.stubGlobal('matchMedia', () => ({
          matches: false,
          addEventListener() {},
          removeEventListener() {},
        }));
        fireEvent.click(screen.getByRole('combobox', { name: /What do you mainly sell/ }));
        fireEvent.click(await screen.findByRole('option', { name: 'Butcher' }));
      }
      press();
      await screen.findByText(/Something went wrong|couldn.t|Try again/i);
      call.mockClear();
      apiSaves(now);
      call.mockResolvedValueOnce(fileNow({ ...complete, version: now }));
      press();
      await waitFor(() => expect(sent().length).toBeGreaterThan(1));
      expect(sent()[1]![1]).toMatchObject({
        expectedVersion: complete.version + (expected - 4),
      });
    });
  });

  it('works again for whoever stays on the page when the session has ended', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { assign });
    call.mockResolvedValueOnce({ ok: false, failure: { status: 401, code: 'session.required' } });
    render(form());
    type(NAME, 'Noor Grocers');
    press();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
    await waitFor(() => expect(saveButton().textContent).toBe('Save and continue'));
    apiSaves(4);
    press();
    await waitFor(() => expect(sent().length).toBeGreaterThan(1));
    vi.unstubAllGlobals();
  });

  it('asks before a link leaves typed values behind, and not once they are saved', async () => {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false;
    };
    const back = () => screen.getByRole('link', { name: 'Back' });
    render(form({ file: complete }));
    fireEvent.click(back());
    expect(screen.queryByText('Leave without saving?')).toBeNull();
    type(NAME, 'Another Name');
    fireEvent.click(back());
    expect(await screen.findByText('Leave without saving?')).toBeTruthy();
    expect(screen.getByText(/unsaved change.*Your store/)).toBeTruthy();
  });

  it.each([/Your business/, 'All steps', 'Back to your seller account'])(
    'asks before %s of the page leaves typed values behind',
    async (name) => {
      HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
        this.open = true;
      };
      render(
        <NextIntlClientProvider locale="en-AU" messages={messages}>
          <SetupLayout steps={{ file: complete, current: 'store' }}>{form()}</SetupLayout>
        </NextIntlClientProvider>,
      );
      type(NAME, 'Another Name');
      fireEvent.click(screen.getByRole('link', { name }));
      expect(await screen.findByText('Leave without saving?')).toBeTruthy();
    },
  );

  it('stops at a file that changed elsewhere, says so and keeps what was typed', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 409, code: 'conflict.stale' } });
    render(form());
    type(NAME, 'Noor Grocers');
    press();
    expect(await screen.findByText(/changed somewhere else/)).toBeTruthy();
    expect(call).toHaveBeenCalledTimes(1);
    expect(input(NAME).value).toBe('Noor Grocers');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('says it in words when a detail of the other step is refused', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'businessName', code: 'blocked-term' }] },
      },
    } as never);
    render(form({ initialActivities: { main: null, extras: [] } }));
    type(NAME, 'Noor Grocers');
    press();
    expect(await screen.findByText(/A detail from another step/)).toBeTruthy();
  });
});

describe('Your store: claim words', () => {
  it('warns while the name is typed and leaves the word out of the suggested address', async () => {
    apiSaves();
    render(form());
    type(NAME, 'Noor Hal');
    expect(screen.queryByText(/needs our approval/)).toBeNull();
    type(NAME, 'Noor Halal Butcher');
    expect(screen.getByText(/A store name with “halal” in it/)).toBeTruthy();
    expect(input(SLUG).value).toBe('noor-butcher');
    // A warning only: the review decides.
    press();
    await waitFor(() => expect(router.push).toHaveBeenCalled());
  });

  it('finds a long word inside another, and none of its own without the Market list', () => {
    const view = render(form());
    type(NAME, 'HalalMart');
    expect(screen.getByText(/A store name with “halal” in it/)).toBeTruthy();
    view.unmount();
    render(form({ claimWords: [] }));
    type(NAME, 'Halal Mart');
    expect(screen.queryByText(/needs our approval/)).toBeNull();
    expect(input(SLUG).value).toBe('halal-mart');
  });

  it('says why an address with a claim word is refused, without asking the server', async () => {
    render(form());
    type(SLUG, 'noor-halal');
    expect(screen.getByText(/can't have “halal” in it/)).toBeTruthy();
    fireEvent.blur(input(SLUG));
    await act(() => Promise.resolve());
    expect(call).not.toHaveBeenCalled();
  });
});

describe('Your store: the address', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it('follows the name until the seller writes one, and checks it after typing stops', async () => {
    apiSaves();
    render(form({ storefrontAddress: 'shop.example/store/' }));
    expect(screen.getByText('shop.example/store/')).toBeTruthy();
    type(NAME, 'Noor Bites!');
    expect(input(SLUG).value).toBe('noor-bites');
    type(SLUG, 'noor-bites-brisbane');
    type(NAME, 'Noor Food');
    expect(input(SLUG).value).toBe('noor-bites-brisbane');
    expect(call).not.toHaveBeenCalled();
    await wait(700);
    expect(sent()).toEqual([['POST sellers/my-file/slug-check', { slug: 'noor-bites-brisbane' }]]);
    expect(await screen.findByText(/Available now/)).toBeTruthy();
  });

  it('checks the suggested address when the name is left', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { code: 'slug.taken' } });
    render(form());
    type(NAME, 'Noor Bites');
    fireEvent.blur(input(NAME));
    expect(await screen.findByText(TAKEN)).toBeTruthy();
  });

  it('never checks an address with a bad format, and says what a good one is', async () => {
    render(form());
    type(SLUG, 'ab');
    await wait(700);
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByText(/Use 3 to 50 lowercase letters/)).toBeTruthy();
  });

  // A status that appeared when the field lost the focus pushed the button away between the press
  // and the release of a real mouse click, so the first click was lost.
  it('keeps the place of the status line while there is none', () => {
    render(form());
    const ids = input(SLUG).getAttribute('aria-describedby')?.split(' ') ?? [];
    const line = ids.map((id) => document.getElementById(id)).find((el) => el?.textContent === '');
    expect(line?.firstElementChild?.className).toContain('min-h-');
  });

  it('starts no check on the way to the save, and checks when leaving for anything else', () => {
    apiSaves();
    render(form({ file: complete }));
    type(SLUG, 'my-shop');
    fireEvent.blur(input(SLUG), { relatedTarget: saveButton() });
    expect(call).not.toHaveBeenCalled();
    fireEvent.blur(input(SLUG));
    expect(call.mock.calls[0]?.slice(0, 2)).toEqual(['POST', 'sellers/my-file/slug-check']);
  });

  it('does not show the answer of a check that began before the save', async () => {
    let answer: (value: Awaited<ReturnType<typeof callApi>>) => void = () => undefined;
    call.mockImplementation((method) =>
      method === 'POST'
        ? new Promise((resolve) => (answer = resolve as typeof answer))
        : Promise.resolve({ ok: false, failure: { status: 503, code: 'sellers.unavailable' } }),
    );
    render(form({ file: complete }));
    type(SLUG, 'my-shop');
    fireEvent.blur(input(SLUG));
    expect(screen.getByText('Checking…')).toBeTruthy();
    press();
    expect(await screen.findByText(/couldn't save this right now/)).toBeTruthy();
    await act(async () => {
      answer({ ok: false, failure: { status: 429, code: 'request.throttled' } });
      await Promise.resolve();
    });
    expect(screen.queryByText('Too many checks. Wait a moment.')).toBeNull();
  });

  it('says so when the check is throttled', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 429, code: 'request.throttled' } });
    render(form());
    type(SLUG, 'my-shop');
    await wait(700);
    expect(await screen.findByText('Too many checks. Wait a moment.')).toBeTruthy();
  });
});

describe('Your store: what it sells', () => {
  it('asks for the main activity on its field, and stays', async () => {
    render(form({ file: complete, initialActivities: { main: null, extras: [] } }));
    press();
    expect(await screen.findByText('Choose what you mainly sell.')).toBeTruthy();
    const main = screen.getByRole('combobox', { name: /What do you mainly sell/ });
    await waitFor(() => expect(document.activeElement).toBe(main));
    expect(call).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('tells a no longer available choice on the main field and keeps the page', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'mainActivityId', code: 'not-active' }] },
      },
    } as never);
    render(form({ file: { ...complete, missing: ['activity'] } }));
    press();
    expect(
      await screen.findByText('This choice is no longer available. Choose another.'),
    ).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('says so when the Market has no activity yet, and lets the seller go on', async () => {
    render(
      form({
        file: complete,
        choices: { items: [], defaultLocale: 'en-AU' },
        initialActivities: { main: null, extras: [] },
      }),
    );
    expect(screen.getByText(/you need one to send your application/)).toBeTruthy();
    press();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/account-setup/address'));
    expect(call).not.toHaveBeenCalled();
  });

  it('shows an empty state, not a failed search, when the only activity is the main one (BUG-037)', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    render(
      form({
        choices: { items: [items[1]!], defaultLocale: 'en-AU' },
        initialActivities: { main: 'a2', extras: [] },
      }),
    );
    fireEvent.click(screen.getByRole('combobox', { name: /Anything else/ }));
    expect(screen.getByText('No other activities to choose from.')).toBeTruthy();
    expect(screen.queryByText('No activity matches that search.')).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe('Your store: how customers see it', () => {
  it('shows the name and the address while they are typed', () => {
    render(form({ storefrontAddress: 'shop.example/store/' }));
    const preview = within(
      screen.getByRole('heading', { name: 'How customers see it' }).closest('section')!,
    );
    expect(preview.getByText('Your store name')).toBeTruthy();
    expect(preview.getByText('shop.example/store/…')).toBeTruthy();
    type(NAME, 'Noor Grocers');
    expect(preview.getByText('Noor Grocers')).toBeTruthy();
    expect(preview.getByText('shop.example/store/noor-grocers')).toBeTruthy();
  });
});
