import { SettingsLoading } from '../../../../../src/settings/settings-loading.tsx';

/** Shown while the page loads: its form skeleton. */
export default function Loading() {
  return (
    <SettingsLoading titleKey="storefront-listing-settings.title" sections={[{ fields: 4 }]} />
  );
}
