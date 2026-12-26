import 'server-only';
import { PreparingAccount } from '../setup/preparing-account.tsx';
import type { SellerSession } from './session.ts';
import { SetupFrame } from './setup-frame.tsx';
import { supportEmail } from './support-email.ts';

/** The setup page with "We're getting your account ready", in place of one that has no file yet. */
export async function PreparingPage({ session }: { readonly session: SellerSession }) {
  const email = await supportEmail();
  return (
    <SetupFrame session={session} back={false}>
      <PreparingAccount supportEmail={email} />
    </SetupFrame>
  );
}
