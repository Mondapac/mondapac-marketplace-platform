import 'server-only';
import { getTranslations } from 'next-intl/server';
import { PreparingAccount } from '../setup/preparing-account.tsx';
import { SellerShell } from './seller-shell.tsx';
import type { SellerSession } from './session.ts';
import { supportEmail } from './support-email.ts';

/** The panel with "We're getting your account ready", in place of a setup page that has no file yet. */
export async function PreparingPage({ session }: { readonly session: SellerSession }) {
  const [t, email] = await Promise.all([getTranslations(), supportEmail()]);
  return (
    <SellerShell session={session} activeId="s_setup" title={t('nav.setup')}>
      <PreparingAccount supportEmail={email} />
    </SellerShell>
  );
}
