import { SettingsLoading } from '../../../../src/settings/settings-loading.tsx';

export default function Loading() {
  return <SettingsLoading titleKey="photo-cutout.page.title" sections={[{ fields: 2 }]} />;
}
