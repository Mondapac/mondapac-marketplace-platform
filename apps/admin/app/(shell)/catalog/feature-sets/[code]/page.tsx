import { redirect } from 'next/navigation';

/** The old address of one attribute set (it was called a feature set). */
export default async function OldFeatureSetPage({
  params,
}: {
  readonly params: Promise<{ readonly code: string }>;
}) {
  const { code } = await params;
  redirect(`/catalog/attribute-sets/${encodeURIComponent(decodeURIComponent(code))}`);
}
