import { redirect } from 'next/navigation';

/** The old address of one attribute set (it was called a feature set). */
export default async function OldFeatureSetPage({
  params,
}: {
  readonly params: Promise<{ readonly code: string }>;
}) {
  const { code } = await params;
  let plain = code;
  try {
    plain = decodeURIComponent(code);
  } catch {
    // A broken escape is passed on as it is.
  }
  redirect(`/catalog/attribute-sets/${encodeURIComponent(plain)}`);
}
