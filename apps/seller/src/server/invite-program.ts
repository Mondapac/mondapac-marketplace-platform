import 'server-only';
import type { InviteProgram } from '../referrals/invite-code-card.tsx';
import {
  OWN_REFERRAL_PATH,
  REFERRAL_PROGRAM_PATH,
  type OwnMembership,
} from '../referrals/types.ts';
import { serverGet } from './server-fetch.ts';

/** A slow read must not hold the setup page: after this long it opens without the field. */
const READ_TIMEOUT_MS = 1_500;

/**
 * Whether step 1 asks a new shop who told it about us, and the terms it already joined under. Null
 * hides the field: the Market's switch is off, the program takes no new shops, the member may not
 * name one, or this cannot be read now.
 */
export async function loadInviteProgram(): Promise<InviteProgram | null> {
  const [program, own] = await Promise.all([
    serverGet<{ shown?: unknown }>(REFERRAL_PROGRAM_PATH, { timeoutMs: READ_TIMEOUT_MS }),
    serverGet<{ referral: OwnMembership | null }>(OWN_REFERRAL_PATH, {
      timeoutMs: READ_TIMEOUT_MS,
    }),
  ]);
  if (program.kind !== 'ok' || program.body?.shown !== true || own.kind !== 'ok') return null;
  return { joined: own.body.referral?.terms ?? null };
}
