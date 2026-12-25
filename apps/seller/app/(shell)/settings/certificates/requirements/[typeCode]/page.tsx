import { getLocale, getTranslations } from 'next-intl/server';
import { CertificateRequirements } from '../../../../../../src/certificates/certificate-requirements.tsx';
import { openByType } from '../../../../../../src/certificates/status.ts';
import {
  CERTIFICATE_MANAGE_PERMISSION,
  CERTIFICATES_PATH,
  typeName,
} from '../../../../../../src/certificates/types.ts';
import { CertificatePageFailure } from '../../../../../../src/server/certificate-page-failure.tsx';
import {
  loadCertificatesListPage,
  readCertificateActivities,
} from '../../../../../../src/server/certificates-page.ts';
import { SettingsShell } from '../../../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('certification.seller.title') };
}

/**
 * What one certificate type asks for, before the start (certificate structure design, sample 6).
 * A code that is not an open type of the Market shows "gone" with the way back to the list.
 */
export default async function CertificateRequirementsPage({
  params,
}: {
  readonly params: Promise<{ readonly typeCode: string }>;
}) {
  const { typeCode } = await params;
  const t = await getTranslations();
  const locale = await getLocale();
  const page = await loadCertificatesListPage();
  if (page.kind !== 'ok') return <CertificatePageFailure page={page} />;
  const { session } = page;
  const type = page.options.types.find((item) => item.code === typeCode);
  if (type === undefined) return <CertificatePageFailure page={{ kind: 'not-found', session }} />;
  const activities = await readCertificateActivities(session, { types: [type] }, locale);
  return (
    <SettingsShell
      session={session}
      linkId="certificates"
      title={t('certification.form.page-title', {
        type: typeName(type.names, type.code, locale),
      })}
      crumbs={[{ label: t('certification.seller.title'), href: CERTIFICATES_PATH }]}
      backLink={{ href: CERTIFICATES_PATH, label: t('certification.form.back') }}
    >
      <CertificateRequirements
        type={type}
        existing={openByType(page.list.certificates).get(type.code) ?? null}
        activities={activities}
        canManage={session.permissionKeys.includes(CERTIFICATE_MANAGE_PERMISSION)}
        csrfToken={session.csrfToken}
      />
    </SettingsShell>
  );
}
