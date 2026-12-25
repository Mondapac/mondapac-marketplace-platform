import { LEGAL_PAGES, legalPagePrefix } from '../../src/modules/languages/domain/publish-gate';
import { pageTextPrefix } from '../../src/modules/storefront/domain/page-texts';
import { INFO_TEMPLATE_KEY, SYSTEM_PAGES } from '../../src/modules/storefront/domain/templates';

// A language's publish gate (languages) asks for the English of each legal page under
// `legal.<page>.`; those keys are written when storefront publishes an information page. A gate page
// with no such page could never be satisfied, and no language could be published.
describe('the legal pages of the language publish gate', () => {
  it.each(LEGAL_PAGES)(
    '%s is a legal information page that writes the keys the gate reads',
    (key) => {
      const page = SYSTEM_PAGES.get(key);
      expect(page).toMatchObject({
        templateKey: INFO_TEMPLATE_KEY,
        editLevel: 'full',
        legal: true,
      });
      expect(pageTextPrefix(page!.key, page!.legal)).toBe(legalPagePrefix(key));
    },
  );
});
