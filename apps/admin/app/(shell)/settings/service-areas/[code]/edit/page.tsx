import { getTranslations } from 'next-intl/server';
import { AreaEditorPage } from '../../../../../../src/service-area-names/area-editor-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('serviceAreas.title') };
}

/** Edit area (ADR-0060 phase 3): name, region and postcodes of one service area. */
export default async function EditServiceAreaPage({
  params,
}: {
  readonly params: Promise<{ readonly code: string }>;
}) {
  const { code } = await params;
  return <AreaEditorPage code={code} />;
}
