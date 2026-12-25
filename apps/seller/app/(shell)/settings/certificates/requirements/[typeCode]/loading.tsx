import { SettingsLoading } from '../../../../../../src/settings/settings-loading.tsx';

/** Shown while the requirements load: the skeleton of "What you need". */
export default function Loading() {
  return <SettingsLoading titleKey="certification.seller.title" sections={[{ fields: 5 }]} />;
}
