import { SettingsLoading } from '../../../../../src/settings/settings-loading.tsx';

/** Shown while the page loads: its form skeleton, card by card. */
export default function Loading() {
  return <SettingsLoading titleKey="tax-answers.title" sections={[{ fields: 4 }]} />;
}
