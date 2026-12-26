import { LEGAL_PAGES } from '../../src/modules/languages/domain/publish-gate';
import { INFO_TEMPLATE_KEY, SYSTEM_PAGES } from '../../src/modules/storefront/domain/templates';

// A language's publish gate (languages) asks for one lawyer sign-off of the legal pages storefront
// serves. A gate page with no such page could never be signed, and no language could be published; a
// legal page missing from the gate would change without a new sign-off.
describe('the legal pages of the language publish gate', () => {
  it('are every legal page of the site: the one sign-off of the lawyer covers them all', () => {
    const legal = [...SYSTEM_PAGES.values()].filter((page) => page.legal).map((page) => page.key);
    expect([...LEGAL_PAGES].sort()).toEqual(legal.sort());
  });

  it.each(LEGAL_PAGES)('%s is an information page an admin can edit and publish', (key) => {
    expect(SYSTEM_PAGES.get(key)).toMatchObject({
      templateKey: INFO_TEMPLATE_KEY,
      editLevel: 'full',
      legal: true,
    });
  });
});
