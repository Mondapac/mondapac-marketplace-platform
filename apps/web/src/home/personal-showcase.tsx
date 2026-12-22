import { Suspense } from 'react';
import { loadPersonalShowcase } from '../storefront/personal-showcase.ts';
import type { ShowcaseView } from '../storefront/types.ts';
import { ShowcaseSection } from './showcase-section.tsx';

async function Filled({ view }: { readonly view: ShowcaseView }) {
  const filled = await loadPersonalShowcase(view.id);
  return filled === null ? null : <ShowcaseSection view={filled} />;
}

/**
 * A personal showcase (for you, recently viewed): its cards are this buyer's, read on the server
 * while the page streams. Nothing holds its place, and nothing is drawn when the buyer has not
 * agreed to Personalization or has not viewed enough yet.
 */
export function PersonalShowcase({ view }: { readonly view: ShowcaseView }) {
  return (
    <Suspense fallback={null}>
      <Filled view={view} />
    </Suspense>
  );
}

/** The section of a showcase: a personal place is filled for the buyer, any other drawn as is. */
export function AnyShowcase({ view }: { readonly view: ShowcaseView }) {
  return view.personal === true && view.items.length === 0 ? (
    <PersonalShowcase view={view} />
  ) : (
    <ShowcaseSection view={view} />
  );
}
