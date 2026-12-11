// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { CheckPhotoPanel } from './check-photo-panel.tsx';
import { base64Of, photoMarkCheckOf } from './check-photo.ts';

// Check a photo on Settings › Photo studio (photo studio 3g).

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    {node}
  </NextIntlClientProvider>
);
const mount = () => render(wrap(<CheckPhotoPanel csrfToken="csrf" zone="Australia/Brisbane" />));
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const fail = (status: number, code: string) => ({ ok: false, failure: { status, code } }) as never;
const OWNER = {
  imageId: '01990000-0000-7000-8000-00000000a001',
  productId: '01990000-0000-7000-8000-00000000a002',
  productCode: 'P-0042',
  productScope: 'SELLER',
  sellerId: '01990000-0000-7000-8000-00000000a003',
  photoState: 'deleted',
  markedAt: '2026-12-11T03:00:00Z',
};
const pick = (file: File) =>
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
const jpeg = (name = 'found.jpg', bytes = [0xff, 0xd8, 0xff, 0xe0]) =>
  new File([new Uint8Array(bytes)], name, { type: 'image/jpeg' });

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('Check a photo answers', () => {
  it('reads the three answers and refuses anything else', () => {
    expect(photoMarkCheckOf({ result: 'none', clarity: 0 })).toEqual({ result: 'none' });
    expect(photoMarkCheckOf({ result: 'unknown', mark: 5 })).toEqual({
      result: 'unknown',
      mark: 5,
    });
    expect(photoMarkCheckOf({ result: 'found', mark: 5, owner: OWNER })).toEqual({
      result: 'found',
      mark: 5,
      owner: OWNER,
    });
    expect(photoMarkCheckOf({ result: 'found', mark: 5 })).toBeNull();
    expect(
      photoMarkCheckOf({ result: 'found', mark: 5, owner: { ...OWNER, photoState: 'x' } }),
    ).toBeNull();
    expect(photoMarkCheckOf(null)).toBeNull();
  });

  it('encodes the file as standard base64, unchanged', async () => {
    expect(await base64Of(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x10])]))).toBe(
      '/9j/ABA=',
    );
  });
});

describe('CheckPhotoPanel', () => {
  it('sends the picture as it is and shows its product, seller and photo with links', async () => {
    call.mockResolvedValueOnce(ok({ result: 'found', mark: 3735928559, owner: OWNER }));
    mount();
    pick(jpeg());
    await waitFor(() => expect(screen.getByText('This is a Mondapac photo')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'catalog/admin/photo-studio/check-photo',
      { data: '/9j/4A==' },
      'csrf',
    );
    expect(screen.getByRole('link', { name: 'P-0042' }).getAttribute('href')).toBe(
      `/catalog/products/${OWNER.productId}`,
    );
    expect(screen.getByRole('link', { name: 'Open the seller' }).getAttribute('href')).toBe(
      `/sellers/${OWNER.sellerId}`,
    );
    expect(screen.getByText('Deleted by the seller or an admin')).toBeTruthy();
    expect(screen.getByText('3735928559')).toBeTruthy();
  });

  it('says a platform product has no seller and a gone product is gone', async () => {
    call.mockResolvedValueOnce(
      ok({
        result: 'found',
        mark: 1,
        owner: {
          ...OWNER,
          productCode: null,
          productScope: 'PLATFORM',
          sellerId: null,
          photoState: 'clean',
        },
      }),
    );
    mount();
    pick(jpeg());
    await waitFor(() => expect(screen.getByText('The product no longer exists')).toBeTruthy());
    expect(screen.getByText('Platform product (no seller)')).toBeTruthy();
    expect(screen.getByText('Still on the product')).toBeTruthy();
  });

  it('explains no mark and an unknown mark without saying the photo is not ours', async () => {
    call.mockResolvedValueOnce(ok({ result: 'none', clarity: 0.02 }));
    mount();
    pick(jpeg('copy.jpg'));
    await waitFor(() => expect(screen.getByText('No mark found')).toBeTruthy());
    expect(screen.getByText(/copy\.jpg has no readable Mondapac mark/)).toBeTruthy();
    call.mockResolvedValueOnce(ok({ result: 'unknown', mark: 77 }));
    pick(jpeg('other.jpg'));
    await waitFor(() =>
      expect(screen.getByText('Mark found, but no photo here has it')).toBeTruthy(),
    );
    expect(screen.queryByText('No mark found')).toBeNull();
  });

  it('refuses a file over 4 MB before sending, and says what the API refused', async () => {
    mount();
    pick(new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'big.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByText('The file is larger than 4 MB.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    call.mockResolvedValueOnce(fail(415, 'file.unsupported-type'));
    pick(jpeg('a.gif'));
    expect(await screen.findByText(/This file type can't be checked/)).toBeTruthy();
    call.mockResolvedValueOnce(fail(503, 'access.unavailable'));
    pick(jpeg());
    expect(await screen.findByText(/Another photo is being checked/)).toBeTruthy();
  });
});
