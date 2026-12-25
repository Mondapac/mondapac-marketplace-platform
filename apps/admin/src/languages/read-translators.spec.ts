import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readTranslatorPeople } from './read-translators.ts';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../server/server-fetch.ts', () => ({ serverGet: mocks.get }));

const t = Object.assign((key: string) => key, { has: () => true });
const account = (accountId: string, displayName: string | null, status = 'active') => ({
  type: 'account',
  accountId,
  email: `${accountId}@example.test`,
  displayName,
  status,
  role: { roleId: 'r', kind: 'custom', seedCode: null, name: 'Translator' },
});

describe('readTranslatorPeople', () => {
  beforeEach(() => mocks.get.mockReset());

  it('reads every page, names people by display name or email, and leaves invitations out', async () => {
    mocks.get
      .mockResolvedValueOnce({
        kind: 'ok',
        body: { items: [account('a', 'Ada'), { type: 'invitation' }], next: 'a' },
      })
      .mockResolvedValueOnce({
        kind: 'ok',
        body: { items: [account('b', ' ', 'disabled')], next: null },
      });
    expect(await readTranslatorPeople(t)).toEqual([
      {
        accountId: 'a',
        name: 'Ada',
        email: 'a@example.test',
        role: 'Translator',
        active: true,
      },
      {
        accountId: 'b',
        name: 'b@example.test',
        email: 'b@example.test',
        role: 'Translator',
        active: false,
      },
    ]);
    expect(mocks.get.mock.calls.map(([path]) => String(path))).toEqual([
      'identity/admin/team?limit=100',
      'identity/admin/team?limit=100&after=a',
    ]);
  });

  it('answers nobody rather than a part when a page fails', async () => {
    mocks.get
      .mockResolvedValueOnce({ kind: 'ok', body: { items: [account('a', 'Ada')], next: 'a' } })
      .mockResolvedValueOnce({ kind: 'unavailable' });
    expect(await readTranslatorPeople(t)).toBeNull();
  });
});
