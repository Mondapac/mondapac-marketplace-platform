import { getTranslations } from 'next-intl/server';
import { ExclusivePerks } from '../../../../src/customers/exclusive-perks.tsx';
import {
  OWN_PROMOTION_MANAGE_PERMISSION,
  perkAccessOf,
  PERKS_VIEW_PERMISSIONS,
} from '../../../../src/customers/perk-access.ts';
import { customersSettingsPage } from '../../../../src/server/customers-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('customers.perks.title') };
}

export default function ExclusivePerksPage() {
  return customersSettingsPage({
    linkId: 'exclusive-perks',
    titleKey: 'customers.perks.title',
    noAccessKey: 'customers.perks.no-access',
    viewKeys: PERKS_VIEW_PERMISSIONS,
    render: (session) => (
      <ExclusivePerks
        canManage={session.permissionKeys.includes(OWN_PROMOTION_MANAGE_PERMISSION)}
        csrfToken={session.csrfToken}
        timeZone={session.timezone}
        {...perkAccessOf(session.permissionKeys)}
      />
    ),
  });
}
