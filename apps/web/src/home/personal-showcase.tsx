import { Suspense } from 'react';
import { loadPersonalShowcase, personalPlaceExpected } from '../storefront/personal-showcase.ts';
import type { ShowcaseView } from '../storefront/types.ts';
import { ShowcaseSection } from './showcase-section.tsx';

async function Filled({ view }: { readonly view: ShowcaseView }) {
  const filled = await loadPersonalShowcase(view.id);
  return filled === null ? null : <ShowcaseSection view={filled} />;
}

/**
 * A personal showcase (for you, recently viewed): its cards are this buyer's, read on the server
 * while the page streams. A buyer who may get cards (Personalization accepted, no Global Privacy
 * Control, a session or behaviour cookie) sees its head with the place of one row kept while they
 * load, so the page does not jump; anyone else gets no place at all and no read.
 */
export async function PersonalShowcase({ view }: { readonly view: ShowcaseView }) {
  if (!(await personalPlaceExpected())) return null;
  return (
    <Suspense
      fallback={
        <div className="sc-wait" aria-busy="true">
          <ShowcaseSection view={view} />
        </div>
      }
    >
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
