import { beforeEach, describe, expect, it, vi } from 'vitest';

const { serverGet } = vi.hoisted(() => ({ serverGet: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('./server-fetch.ts', () => ({ serverGet }));

import { OWN_REFERRAL_PATH, REFERRAL_PROGRAM_PATH } from '../referrals/types.ts';
import { loadInviteProgram } from './invite-program.ts';

const ok = (body: unknown) => ({ kind: 'ok', body });
const read = (program: unknown, own: unknown) => {
  serverGet.mockImplementation((path: string) =>
    Promise.resolve({ [REFERRAL_PROGRAM_PATH]: program, [OWN_REFERRAL_PATH]: own }[path]),
  );
  return loadInviteProgram();
};
const terms = { version: 2 };

beforeEach(() => vi.clearAllMocks());

describe('the invite code card of step 1', () => {
  it('is shown while the program is open, with the terms the shop joined under', async () => {
    expect(await read(ok({ shown: true }), ok({ referral: null }))).toEqual({ joined: null });
    expect(await read(ok({ shown: true }), ok({ referral: { terms } }))).toEqual({ joined: terms });
  });

  it.each([
    ['closed or off', ok({ shown: false }), ok({ referral: null })],
    ['not allowed, or an older API', { kind: 'forbidden' }, ok({ referral: null })],
    ['not readable', ok({ shown: true }), { kind: 'unavailable' }],
  ])('is hidden when it is %s', async (_case, program, own) => {
    expect(await read(program, own)).toBeNull();
  });
});
