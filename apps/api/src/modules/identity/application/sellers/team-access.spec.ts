import type { Id } from '@mondapac/shared-kernel';
import type { Role } from '../../domain/role';
import type { RoleSeed, SeededRole } from '../ports/role-seed';
import { pendingTeamAccess } from './team-access';

const KEY = 'inventory.stock.view';
const role = (seedCode: string, seedVersion: number, additions: Role['additions'] = []) =>
  ({ state: { id: seedCode as Id<'Role'>, seedCode, seedVersion }, additions }) as unknown as Role;
const seeded = (seedCode: string, over: Partial<SeededRole> = {}): SeededRole => ({
  scope: 'seller',
  kind: 'default',
  seedCode,
  seedVersion: 2,
  nameKey: 'x',
  permissionKeys: [],
  ...over,
});
const pending = (roles: readonly Role[], build: readonly SeededRole[]) =>
  pendingTeamAccess(roles, 0, { get: () => ({}) as never }, {
    roles: () => build,
  } satisfies RoleSeed)?.revision ?? null;

describe('pendingTeamAccess', () => {
  const manager = role('manager', 2, [{ key: KEY, revision: 1 }]);

  it('offers a revision once every default seller role is seeded as the build has it', () => {
    const build = [
      seeded('manager'),
      seeded('packer'),
      // Of no interest to a store: another scope, and the system role, which has no additions.
      seeded('admin', { scope: 'platform' }),
      seeded('owner', { kind: 'system' }),
    ];
    expect(pending([manager, role('packer', 2)], build)).toBe(1);
  });

  it.each([
    ['is missing', []],
    ['is stored at an older version', [role('packer', 1)]],
    ['is stored at a newer version, by a newer build', [role('packer', 3)]],
  ])('offers nothing while a role %s', (_state, others) => {
    expect(pending([manager, ...others], [seeded('manager'), seeded('packer')])).toBeNull();
  });
});
