import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./server-fetch.ts', () => ({ serverGet: vi.fn() }));
vi.mock('./config.ts', () => ({ panelConfig: () => ({ storefrontOrigin: null }) }));

import { serverGet } from './server-fetch.ts';
import { loadSubmitDocuments } from './submit-documents.ts';

const get = vi.mocked(serverGet);
const current = (versionNo: number) => ({
  sellerTerms: { versionNo, publishedAt: '2026-10-01T00:00:00Z' },
  licenceStatement: { versionNo: 1, text: 'Licences.' },
  detailsStatement: { versionNo: 1, text: 'True.' },
});
const page = (versionNo: number) => ({
  kind: 'page',
  page: {
    versionNo,
    slots: [
      {
        key: 'body',
        modules: [
          {
            module: 'text-block',
            config: { blocks: [{ type: 'heading', level: 2, text: `v${String(versionNo)}` }] },
          },
        ],
      },
    ],
  },
});
/** The versions each read sees: the API's current one, then the page's. */
const answer = (...reads: readonly (readonly [number, number])[]) => {
  const seen = { documents: 0, page: 0 };
  get.mockImplementation((path) => {
    const own = path === 'sellers/my-file/documents';
    const read = reads[own ? seen.documents++ : seen.page++]!;
    return Promise.resolve({ kind: 'ok', body: own ? current(read[0]) : page(read[1]) } as never);
  });
};

beforeEach(() => {
  get.mockReset();
});

describe('what the seller agrees to', () => {
  it('joins the versions to the source text, read without a session or a language', async () => {
    answer([2, 2]);
    expect((await loadSubmitDocuments())?.sellerTerms).toEqual({
      versionNo: 2,
      publishedAt: '2026-10-01T00:00:00Z',
      blocks: [{ type: 'heading', level: 2, text: 'v2' }],
    });
    expect(get).toHaveBeenCalledWith('storefront/pages/seller-terms', { anonymous: true });
  });

  it('reads once more when a publish fell between the two reads, and never shows another version', async () => {
    answer([2, 3], [3, 3]);
    expect((await loadSubmitDocuments())?.sellerTerms.versionNo).toBe(3);
    answer([2, 3], [2, 3]);
    expect(await loadSubmitDocuments()).toBeNull();
  });

  it('answers null when either read fails', async () => {
    get.mockResolvedValue({ kind: 'unavailable' });
    expect(await loadSubmitDocuments()).toBeNull();
  });
});
