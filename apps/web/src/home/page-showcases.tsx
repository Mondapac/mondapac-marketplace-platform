import type { ShowcaseView } from '../storefront/types.ts';
import { ShowcaseSection } from './showcase-section.tsx';

/**
 * The showcases of a page other than the home page, one after another. They are the same sections
 * the home page draws (own head, layout, colours); a page with none draws nothing.
 */
export function PageShowcases({ views }: { readonly views: readonly ShowcaseView[] }) {
  if (views.length === 0) return null;
  return (
    <div className="page-showcases">
      {views.map((view) => (
        <ShowcaseSection key={view.id} view={view} />
      ))}
    </div>
  );
}
