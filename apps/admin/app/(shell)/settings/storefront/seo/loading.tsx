import { SettingsLoading } from '../../../../../src/settings/settings-loading.tsx';

/** Shown while the page loads: its form skeleton, card by card. */
export default function Loading() {
  return (
    <SettingsLoading
      titleKey="seo-settings.title"
      sections={[{ fields: 1 }, { fields: 5 }, { fields: 1 }]}
    />
  );
}
