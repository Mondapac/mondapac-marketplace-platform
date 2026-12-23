import { SettingsLoading } from '../../../../src/settings/settings-loading.tsx';

/** Shown while the page loads: its form skeleton, card by card. */
export default function Loading() {
  return (
    <SettingsLoading
      titleKey="admin-alerts-settings.title"
      sections={[{ fields: 6 }, { fields: 3 }]}
    />
  );
}
