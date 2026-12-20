import { getTranslations } from 'next-intl/server';
import { AreaEditorPage } from '../../../../../src/service-area-names/area-editor-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('serviceAreas.editor.title-create') };
}

/** Add area (ADR-0060 phase 3): a new service area, both switches off. */
export default function NewServiceAreaPage() {
  return <AreaEditorPage code={null} />;
}
