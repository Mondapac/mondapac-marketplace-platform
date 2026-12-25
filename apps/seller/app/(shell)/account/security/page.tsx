import { LoadError, PageHeader } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { TwoStepPanel } from '../../../../src/security/two-step-panel.tsx';
import { SellerShell } from '../../../../src/server/seller-shell.tsx';
import { requireSession } from '../../../../src/server/session.ts';
import { SETUP_ROOT } from '../../../../src/setup/steps.ts';

export async function generateMetadata() {
  const t = await getTranslations('security');
  return { title: t('page-title') };
}

export default async function SecurityPage() {
  const t = await getTranslations();
  const gate = await requireSession();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('security.error.unavailable')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  // Open while the seller waits too (ADR-0071 decision 2); a rejected seller finishes its file first.
  if (session.sellerAccessState === 'rejected') redirect(SETUP_ROOT);
  return (
    <SellerShell session={session} activeId="account" title={t('security.title')}>
      <PageHeader title={t('security.title')} className="mb-6" />
      <TwoStepPanel
        active={session.secondFactorActive}
        csrfToken={session.csrfToken}
        beforeApproval={session.sellerAccessState === 'pending'}
      />
    </SellerShell>
  );
}
