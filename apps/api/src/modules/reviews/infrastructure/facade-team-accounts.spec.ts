import { err, ok, type CallContext } from '@mondapac/shared-kernel';
import type { CustomersReadFacade } from '../../customers';
import { FacadeTeamAccounts } from './facade-team-accounts';

const isTeam = (isOwnGroupMember: () => Promise<unknown>) =>
  new FacadeTeamAccounts({ isOwnGroupMember } as unknown as CustomersReadFacade).isTeam(
    {} as CallContext,
    'group',
  );

describe('the team accounts of the reviews', () => {
  it('are members added by hand; a group with conditions would let any buyer in', async () => {
    expect(await isTeam(() => Promise.resolve(ok({ member: true, kind: 'manual' })))).toBe(true);
    expect(await isTeam(() => Promise.resolve(ok({ member: false, kind: 'manual' })))).toBe(false);
    expect(await isTeam(() => Promise.resolve(ok({ member: true, kind: 'rule' })))).toBe(false);
  });

  it('are nobody when the answer fails', async () => {
    const refused = () => Promise.resolve(err({ code: 'customers.group-not-found' }));
    expect(await isTeam(refused)).toBe(false);
    expect(await isTeam(() => Promise.reject(new Error('down')))).toBe(false);
  });
});
