import { beforeEach, describe, expect, it, vi } from 'vitest';
import { typeEditorCount } from './type-editors.ts';

const mocks = vi.hoisted(() => ({ get: vi.fn(), counts: vi.fn() }));
vi.mock('../../server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../roles/member-counts.ts', () => ({ memberCounts: mocks.counts }));

const KEYS = ['identity.platform-role.view', 'identity.admin-account.view'];
const role = (roleId: string, kind: string, permissionKeys: readonly string[] = []) => ({
  roleId,
  kind,
  permissionKeys,
});

describe('typeEditorCount', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.get.mockResolvedValue({
      kind: 'ok',
      body: {
        items: [
          role('root', 'system'),
          role('certs', 'custom', ['certification.type.edit']),
          role('viewer', 'default', ['certification.type.view']),
        ],
      },
    });
    mocks.counts.mockResolvedValue(
      new Map([
        ['root', 1],
        ['certs', 2],
        ['viewer', 5],
      ]),
    );
  });

  it('counts the Platform Administrators and the holders of the edit key, nobody else', async () => {
    expect(await typeEditorCount(KEYS)).toBe(3);
  });

  it('says nothing when the admin may not read the team or the roles, and reads nothing', async () => {
    expect(await typeEditorCount([KEYS[0]!])).toBeNull();
    expect(await typeEditorCount([KEYS[1]!])).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.counts).not.toHaveBeenCalled();
  });

  it('says nothing when a read fails', async () => {
    mocks.counts.mockResolvedValueOnce(null);
    expect(await typeEditorCount(KEYS)).toBeNull();
    mocks.get.mockResolvedValueOnce({ kind: 'unavailable' });
    expect(await typeEditorCount(KEYS)).toBeNull();
  });
});
