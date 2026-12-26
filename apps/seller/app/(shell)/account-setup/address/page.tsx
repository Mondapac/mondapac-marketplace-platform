import { getTranslations } from 'next-intl/server';
import { addressSearchOn } from '../../../../src/server/address-search.ts';
import { SetupStepPage } from '../../../../src/server/setup-step-page.tsx';
import { fixOf } from '../../../../src/setup/asked-changes.ts';
import { AddressForm } from '../../../../src/setup/address-form.tsx';

export async function generateMetadata() {
  const t = await getTranslations('sellers');
  return { title: `${t('steps.address')} – ${t('page.title-suffix')}` };
}

export default async function AddressPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly fix?: string | string[] }>;
}) {
  const [searchOn, { fix }] = await Promise.all([addressSearchOn(), searchParams]);
  return (
    <SetupStepPage step="address">
      {({ file, descriptors, session }) => (
        <AddressForm
          file={file}
          descriptors={descriptors}
          csrfToken={session.csrfToken}
          searchOn={searchOn}
          fix={fixOf(fix)}
        />
      )}
    </SetupStepPage>
  );
}
