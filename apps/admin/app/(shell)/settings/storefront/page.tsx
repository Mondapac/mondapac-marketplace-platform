import { redirect } from 'next/navigation';

/** Settings › Storefront opens on its first tab. */
export default function StorefrontSettingsPage() {
  redirect('/settings/storefront/appearance');
}
