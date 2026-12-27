// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '../feedback/toast-store.ts';
import { Toaster } from '../feedback/toaster.tsx';
import { FileDownloadButton, type FileDownloadLabels } from './file-download-button.tsx';

const labels: FileDownloadLabels = {
  button: 'Get file',
  title: 'Get file',
  body: 'Body',
  legend: 'Format',
  csv: 'CSV',
  csvHelp: 'Plain',
  xlsx: 'XLSX',
  xlsxHelp: 'Excel',
  confirm: 'Download',
  cancel: 'Cancel',
  pending: 'Preparing',
  done: 'Done',
  denied: 'No access',
  failed: 'Failed',
};
const saved = vi.fn();
const fetched = vi.fn<typeof fetch>();

beforeEach(() => {
  saved.mockReset();
  fetched.mockReset();
  vi.stubGlobal('fetch', fetched);
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(
    this: HTMLAnchorElement,
  ) {
    saved(this.download);
  });
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  toast.dismiss();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const file = (type: string, name?: string, status = 200) =>
  new Response('a,b', {
    status,
    headers: {
      'content-type': type,
      ...(name === undefined ? {} : { 'content-disposition': `attachment; filename="${name}"` }),
    },
  });

async function ask() {
  render(
    <>
      <FileDownloadButton path="a/b/statement" name="statement-1" labels={labels} />
      <Toaster labels={{ region: 'Notifications', close: 'Close' }} />
    </>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Get file' }));
  const dialog = await screen.findByRole('dialog', { name: 'Get file' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Download' }));
}

describe('FileDownloadButton', () => {
  it('gets the file in the chosen format and keeps the name the server gave', async () => {
    fetched.mockResolvedValue(file('text/csv; charset=utf-8', 'payout-1.csv'));
    await ask();
    await waitFor(() => expect(saved).toHaveBeenCalledWith('payout-1.csv'));
    expect(fetched.mock.calls[0]?.[0]).toBe('/api/a/b/statement?format=csv');
    expect(await screen.findByText('Done')).toBeTruthy();
  });

  it('uses its own name when the answer gives none', async () => {
    fetched.mockResolvedValue(file('text/csv'));
    await ask();
    await waitFor(() => expect(saved).toHaveBeenCalledWith('statement-1.csv'));
  });

  it.each([
    ['No access', () => file('application/json', undefined, 403)],
    ['Failed', () => file('application/json', undefined, 503)],
    // A page of a proxy in place of the file.
    ['Failed', () => file('text/html')],
  ])('says "%s" and saves nothing', async (text, answer) => {
    fetched.mockResolvedValue(answer());
    await ask();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(saved).not.toHaveBeenCalled();
  });
});
