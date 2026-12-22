import type { ShowcaseView } from '../storefront/types.ts';
import { ShowcaseSection } from './showcase-section.tsx';
import { ShowcaseTracker } from './showcase-tracker.tsx';

/**
 * The showcases of a page other than the home page, one after another. They are the same sections
 * the home page draws (own head, layout, colours); a page with none draws nothing.
 */
export function PageShowcases({ views }: { readonly views: readonly ShowcaseView[] }) {
  if (views.length === 0) return null;
  return (
    <div className="page-showcases">
      {views.map((view) => (
        <ShowcaseTracker key={view.id} showcaseId={view.id}>
          <ShowcaseSection view={view} />
        </ShowcaseTracker>
      ))}
    </div>
  );
}
