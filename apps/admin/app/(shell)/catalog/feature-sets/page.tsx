import { redirect } from 'next/navigation';

/** The old address of the Attribute sets page (it was called Feature sets): `?id=` is kept. */
export default async function OldFeatureSetsPage({
  searchParams,
}: {
  readonly searchParams?: Promise<{ readonly id?: string | readonly string[] }>;
}) {
  const id = ((await searchParams) ?? {}).id;
  redirect(
    typeof id === 'string'
      ? `/catalog/attribute-sets?id=${encodeURIComponent(id)}`
      : '/catalog/attribute-sets',
  );
}
