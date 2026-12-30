// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Ui from '@mondapac/ui';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('@mondapac/ui', async (original) => ({
  ...(await original<typeof Ui>()),
  downloadReport: vi.fn(),
  flashToast: vi.fn(),
  saveFile: vi.fn(),
}));

import { downloadReport, flashToast, ReportDownloadError, saveFile } from '@mondapac/ui';
import { callApi } from '../../api/client.ts';
import type { TranslationLanguage } from '../types.ts';
import { DownloadFileDialog } from './download-file-dialog.tsx';
import type { UploadReport } from './file-model.ts';
import { UploadTranslatorFile } from './upload-file.tsx';

const call = vi.mocked(callApi);
const download = vi.mocked(downloadReport);

const FA: TranslationLanguage = {
  code: 'fa',
  englishName: 'Persian',
  nativeName: 'فارسی',
  direction: 'rtl',
  state: 'published',
  percent: 87,
  humanReview: 12,
};
const PARTS = {
  maxRows: 5000,
  parts: [
    { kind: 'site', area: 'cart', texts: 40 },
    { kind: 'site', area: 'checkout', texts: 5002 },
    { kind: 'email', area: 'orders', texts: 7 },
  ],
};
const report = (over: Partial<UploadReport> = {}): UploadReport => ({
  language: 'fa',
  dryRun: true,
  asDraft: false,
  aiDrafts: false,
  withoutVersions: false,
  rowsRead: 5,
  reviewed: 2,
  needsApproval: 1,
  drafts: 0,
  unchanged: 1,
  replaced: 0,
  confirmed: 0,
  newClaims: 0,
  kept: 0,
  doubtful: 0,
  needHumanReview: 0,
  empty: 1,
  refused: 0,
  refusedRows: [],
  ...over,
});
const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, body } as never);
const fail = (status: number, code: string, details?: object) =>
  Promise.resolve({
    ok: false,
    failure: { status, code, ...(details === undefined ? {} : { details }) },
  } as never);
const show = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('the download of the translator file', () => {
  const onClose = vi.fn();
  const open = async () => {
    call.mockImplementation(() => ok(PARTS));
    show(<DownloadFileDialog language={FA} onClose={onClose} />);
    await screen.findByLabelText('Where');
  };
  const press = () => fireEvent.click(screen.getByRole('button', { name: 'Download' }));

  it('asks for one area and closes when the file is there', async () => {
    await open();
    // Only the places that hold texts are offered.
    expect(within(screen.getByLabelText('Where')).queryByText('Pages')).toBeNull();
    fireEvent.change(screen.getByLabelText('Area'), { target: { value: 'cart' } });
    expect(screen.queryByLabelText('File')).toBeNull();
    press();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(download.mock.calls[0]?.[0]).toMatchObject({
      path: 'languages/admin/translations/export',
      query: 'language=fa&kind=site&area=cart&part=1',
      format: 'xlsx',
    });
    expect(flashToast).toHaveBeenCalledWith('success', 'File downloaded');
  });

  it('makes a file of only the texts that need human review', async () => {
    await open();
    fireEvent.change(screen.getByLabelText('Area'), { target: { value: 'checkout' } });
    expect(screen.getByLabelText('File')).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'Only texts that need human review' }));
    // The language has 12 of them: one file.
    expect(screen.queryByLabelText('File')).toBeNull();
    press();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(download.mock.calls[0]?.[0]).toMatchObject({
      query: 'language=fa&kind=site&area=checkout&part=1&humanReview=true',
    });
  });

  it('offers a large part as several files and moves on to the next one', async () => {
    await open();
    const file = screen.getByLabelText<HTMLSelectElement>('File');
    expect(within(file).getAllByRole('option')).toHaveLength(2);
    press();
    await waitFor(() => expect(file.value).toBe('2'));
    expect(screen.getByText('File 1 is downloaded. File 2 is next.')).toBeTruthy();
    expect(flashToast).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    press();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(download.mock.calls.map(([input]) => input.query)).toEqual([
      'language=fa&kind=site&part=1',
      'language=fa&kind=site&part=2',
    ]);
    // Another place starts at its first area and first file.
    fireEvent.change(screen.getByLabelText('Where'), { target: { value: 'email' } });
    expect(screen.queryByLabelText('File')).toBeNull();
  });

  it('keeps the dialog open with a reason when the file cannot be made', async () => {
    await open();
    download.mockRejectedValue(new ReportDownloadError('unavailable'));
    press();
    expect((await screen.findByRole('alert')).textContent).toContain('could not be made');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('offers another try when the texts could not be counted', async () => {
    call.mockImplementationOnce(() => fail(502, 'unknown')).mockImplementation(() => ok(PARTS));
    show(<DownloadFileDialog language={FA} onClose={onClose} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Where')).toBeTruthy();
  });
});

describe('the upload of the translator file', () => {
  const choose = (size?: number) => {
    const file = new File(['xlsx'], 'fa.xlsx');
    if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [file] },
    });
  };
  const open = () => show(<UploadTranslatorFile language={FA} csrfToken="tok" />);
  const sent = () => call.mock.calls.map(([, , body]) => body as Record<string, unknown>);

  it('checks first, saves the same file only after the confirmation, then says what was saved', async () => {
    call.mockImplementation((_method, _path, body) =>
      ok(report({ dryRun: (body as { dryRun: boolean }).dryRun, replaced: 1 })),
    );
    open();
    choose();
    const save = await screen.findByRole('button', { name: 'Save 3 texts…' });
    expect(sent()).toEqual([
      { language: 'fa', data: btoa('xlsx'), asDraft: false, aiDrafts: false, dryRun: true },
    ]);
    expect(screen.getByText(/1 text takes the place of a translation/)).toBeTruthy();
    fireEvent.click(save);
    expect(sent()).toHaveLength(1);
    const dialog = screen.getByRole('dialog');
    // The language is published, so the person is told that buyers see it at once.
    expect(dialog.textContent).toContain('The finished texts are live within seconds');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect((await screen.findAllByText('3 texts saved')).length).toBeGreaterThan(0);
    expect(sent()[1]).toEqual({
      language: 'fa',
      data: btoa('xlsx'),
      asDraft: false,
      aiDrafts: false,
      dryRun: false,
    });
    expect(screen.getByRole('link', { name: 'Open Translations' }).getAttribute('href')).toBe(
      '/content/translations?language=fa',
    );
  });

  it('checks again when the texts are to be drafts', async () => {
    call.mockImplementation((_method, _path, body) => {
      const { asDraft } = body as { asDraft: boolean };
      return ok(report(asDraft ? { asDraft, reviewed: 0, needsApproval: 0, drafts: 3 } : {}));
    });
    open();
    choose();
    fireEvent.click(await screen.findByRole('radio', { name: /^Drafts/ }));
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toMatchObject({ asDraft: true, dryRun: true });
    await waitFor(() => expect(screen.queryByText('Need second approval')).toBeNull());
  });

  it('sends a file of AI drafts as one, and says that a person has to approve them', async () => {
    call.mockImplementation((_method, _path, body) =>
      ok(
        report({
          dryRun: (body as { dryRun: boolean }).dryRun,
          aiDrafts: true,
          asDraft: true,
          reviewed: 0,
          needsApproval: 0,
          drafts: 3,
          doubtful: 2,
          kept: 1,
          refused: 1,
          needHumanReview: 2,
          refusedRows: [{ rowNumber: 4, key: 'legal.terms', code: 'marks-invalid' }],
        }),
      ),
    );
    open();
    fireEvent.click(screen.getByRole('radio', { name: /^AI drafts/ }));
    choose();
    fireEvent.click(await screen.findByRole('button', { name: 'Save 3 texts…' }));
    // There is no way to save them as finished.
    expect(screen.queryByRole('radio')).toBeNull();
    const doubts = screen.getByText('With a doubt').parentElement;
    expect(doubts?.textContent).toContain('2');
    expect(doubts?.textContent).toContain('Translations shows each reason');
    expect(screen.getByText(/1 draft is left out/)).toBeTruthy();
    expect(screen.getByText(/The Check, Model, Run or Needs human review cell/)).toBeTruthy();
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('until a person approves it');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toMatchObject({ aiDrafts: true, dryRun: false });
    expect(
      (await screen.findAllByText(/1 row was refused.*wait in Needs approval/)).length,
    ).toBeGreaterThan(0);
  });

  it('checks a file of AI drafts as one when it was sent as a translator’s work', async () => {
    call.mockImplementation((_method, _path, body) => {
      const { aiDrafts, dryRun } = body as { aiDrafts: boolean; dryRun: boolean };
      return aiDrafts
        ? ok(report({ dryRun, aiDrafts, asDraft: true, reviewed: 0, needsApproval: 0, drafts: 3 }))
        : fail(400, 'translations.columns-invalid', { columns: ['Persian'] });
    });
    open();
    choose();
    const save = await screen.findByRole('button', { name: 'Save 3 texts…' });
    expect(sent().map((body) => [body['aiDrafts'], body['dryRun']])).toEqual([
      [false, true],
      [true, true],
    ]);
    // On the page, and in the words a screen reader hears.
    expect(screen.getAllByText(/so it was checked as AI drafts/)).toHaveLength(2);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(save);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
    await screen.findAllByText('3 texts saved');
    expect(sent()[2]).toMatchObject({ aiDrafts: true, dryRun: false });
    // The next file starts from the person's own choice again.
    choose();
    await waitFor(() => expect(sent()).toHaveLength(5));
    expect(sent()[3]).toMatchObject({ aiDrafts: false, dryRun: true });
  });

  it('names the missing column when the file is neither of the two', async () => {
    call.mockImplementation((_method, _path, body) =>
      fail(400, 'translations.columns-invalid', {
        columns: (body as { aiDrafts: boolean }).aiDrafts
          ? ['Check', 'Details', 'Model', 'Run', 'AI draft: Persian']
          : ['Persian'],
      }),
    );
    open();
    choose();
    expect((await screen.findByRole('alert')).textContent).toContain('twice: Persian.');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /^A translator/ }).checked).toBe(
      true,
    );
  });

  it('never takes a file sent as AI drafts for a person’s work, but names the other choice', async () => {
    call.mockImplementation(() =>
      fail(400, 'translations.columns-invalid', {
        columns: ['Check', 'Details', 'Model', 'Run', 'AI draft: Persian'],
      }),
    );
    open();
    fireEvent.click(screen.getByRole('radio', { name: /^AI drafts/ }));
    choose();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'choose “A translator’s work”',
    );
    expect(sent()).toHaveLength(1);
  });

  it('lists the refused rows with the reason in words, still saves the rest, and gives the list as a file', async () => {
    call.mockImplementation(() =>
      ok(
        report({
          refused: 3,
          refusedRows: [
            { rowNumber: 2, key: 'cart.title', code: 'english-changed' },
            {
              rowNumber: 3,
              key: 'cart.total',
              code: 'rejected',
              problems: [{ code: 'icu.placeholder-missing', detail: 'amount' }],
            },
            { rowNumber: 9, key: '', code: 'incomplete-row' },
          ],
        }),
      ),
    );
    open();
    choose();
    const refused = await screen.findByRole('list', { name: 'Refused rows' });
    expect(refused.textContent).toContain('The English changed after the file was made');
    expect(refused.textContent).toContain('Missing placeholder “amount”.');
    expect(refused.textContent).toContain('No key');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save 3 texts…' }).disabled).toBe(
      false,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Download refused rows' }));
    expect(vi.mocked(saveFile).mock.calls[0]?.[1]).toBe('translations-fa-refused-rows.csv');
  });

  it('names a translation that changed after the file was made, and warns when the file cannot tell', async () => {
    const texts = 'cannot tell which translations changed after it was made';
    call.mockImplementation(() =>
      ok(
        report({
          replaced: 1,
          refused: 1,
          refusedRows: [{ rowNumber: 4, key: 'cart.title', code: 'conflict' }],
        }),
      ),
    );
    open();
    choose();
    const refused = await screen.findByRole('list', { name: 'Refused rows' });
    expect(refused.textContent).toContain(
      'translation or its status changed after the file was made',
    );
    expect(screen.queryByText(new RegExp(texts))).toBeNull();
    cleanup();

    call.mockImplementation(() => ok(report({ withoutVersions: true, replaced: 1 })));
    open();
    choose();
    expect(await screen.findByText(new RegExp(texts))).toBeTruthy();
    cleanup();

    // Nothing that is saved is touched, so there is nothing to warn about.
    call.mockImplementation(() => ok(report({ withoutVersions: true })));
    open();
    choose();
    await screen.findByRole('button', { name: 'Save 3 texts…' });
    expect(screen.queryByText(new RegExp(texts))).toBeNull();
  });

  it('says it in the dialog when drafts of the file go live, and never calls a part a full success', async () => {
    call.mockImplementation((_method, _path, body) =>
      ok(
        report({
          dryRun: (body as { dryRun: boolean }).dryRun,
          confirmed: 1,
          newClaims: 2,
          refused: 350,
        }),
      ),
    );
    open();
    choose();
    fireEvent.click(await screen.findByRole('button', { name: 'Save 3 texts…' }));
    expect(screen.getByText(/2 panel texts have a claim word/)).toBeTruthy();
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('1 text is the same as the saved draft');
    // The list is capped, so neither the count nor the button promises all of them.
    expect(screen.getByText(/The first 0 of 350 refused rows/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(
      (await screen.findAllByText('350 rows were refused and not saved.')).length,
    ).toBeGreaterThan(0);
  });

  it('cannot save a file that changes nothing', async () => {
    call.mockImplementation(() => ok(report({ reviewed: 0, needsApproval: 0 })));
    open();
    choose();
    expect((await screen.findAllByText('This file has nothing to save')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();
  });

  it('refuses a file above the limit without sending it', async () => {
    open();
    choose(10 * 1024 * 1024 + 1);
    expect((await screen.findByRole('alert')).textContent).toContain('at most 10 MB');
    expect(call).not.toHaveBeenCalled();
  });

  it('says some texts may be saved when the save stops, and checks the file again', async () => {
    call
      .mockImplementationOnce(() => ok(report()))
      .mockImplementationOnce(() => fail(502, 'unknown'))
      .mockImplementation(() => ok(report({ reviewed: 1 })));
    open();
    choose();
    fireEvent.click(await screen.findByRole('button', { name: 'Save 3 texts…' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toContain('may be saved already');
    fireEvent.click(screen.getByRole('button', { name: 'Check the file again' }));
    expect(await screen.findByRole('button', { name: 'Save 2 texts…' })).toBeTruthy();
    expect(sent().map((body) => body['dryRun'])).toEqual([true, false, true]);
  });

  it('says it is the file of another language', async () => {
    call.mockImplementation(() => fail(400, 'file.sheet-not-found'));
    open();
    choose();
    expect((await screen.findByRole('alert')).textContent).toContain('no Persian sheet');
  });
});
