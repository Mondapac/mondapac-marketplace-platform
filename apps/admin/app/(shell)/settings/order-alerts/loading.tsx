import { SettingsLoading } from '../../../../src/settings/settings-loading.tsx';

/** Shown while the page loads: its form skeleton, card by card. */
export default function Loading() {
  return (
    <SettingsLoading
      titleKey="order-alerts-settings.title"
      sections={[{ fields: 3 }, { fields: 6 }, { fields: 3 }]}
    />
  );
}
