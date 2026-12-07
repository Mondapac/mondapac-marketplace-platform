import { SettingsLoading } from '../../../../src/settings/settings-loading.tsx';

/** Shown while the page loads: the plans table and the open overrides, card by card. */
export default function Loading() {
  return (
    <SettingsLoading
      titleKey="memberships.title"
      sections={[
        { fields: 3, description: true },
        { fields: 2, description: true },
      ]}
    />
  );
}
