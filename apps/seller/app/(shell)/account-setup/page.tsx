import { LoadError } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { PreparingPage } from '../../../src/server/preparing-page.tsx';
import { readPrepareSteps } from '../../../src/server/prepare-store.ts';
import { SellerShell } from '../../../src/server/seller-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { loadSetupPage } from '../../../src/server/setup-page.ts';
import { supportEmail } from '../../../src/server/support-email.ts';
import { SetupHub } from '../../../src/setup/setup-hub.tsx';
import { CERTIFICATE_VIEW_PERMISSION } from '../../../src/certificates/types.ts';

export async function generateMetadata() {
  const t = await getTranslations('sellers');
  return { title: `${t('account.title')} – ${t('page.title-suffix')}` };
}

export default async function AccountSetupPage() {
  const page = await loadSetupPage();
  const t = await getTranslations();
  if (page.kind === 'preparing') return <PreparingPage session={page.session} />;
  if (page.kind !== 'ok') {
    return <LoadError message={t('sellers.page.unavailable')} retryLabel={t('load.retry')} />;
  }
  // A rejected seller reads why. The API sends the reason to the Seller Owner only; when it cannot
  // be read the page stays as it is, for the mail holds the reason too.
  const status =
    page.session.sellerAccessState === 'rejected'
      ? await serverGet<{ readonly reason: string | null }>('identity/seller/status')
      : null;
  const [prepare, support] =
    page.file.status === 'awaiting-review'
      ? await Promise.all([readPrepareSteps(page.session), supportEmail()])
      : [[], ''];
  return (
    <SellerShell session={page.session} activeId="s_setup" title={t('sellers.account.title')}>
      <SetupHub
        file={page.file}
        csrfToken={page.session.csrfToken}
        identifierLabelKey={page.descriptors.identifier.labelKey}
        rejectionReason={status?.kind === 'ok' ? (status.body.reason ?? null) : null}
        prepare={prepare}
        supportEmail={support}
        certificates={page.session.permissionKeys.includes(CERTIFICATE_VIEW_PERMISSION)}
      />
    </SellerShell>
  );
}
