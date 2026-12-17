import { SEO_INDEXING_ALERT_KEY } from '../../src/modules/identity/application/use-cases/seo-indexing-alert-recipients.use-case';
import { STOREFRONT_SEO_MANAGE } from '../../src/modules/storefront/contracts/permissions';

// identity does not import storefront, so the key whose holders get the SEO indexing mail (SEO
// settings phase 3) is written in identity. It must stay the protected key storefront declares
// for the indexing switch: a renamed key there would otherwise leave the mail with no recipients.
describe('the SEO indexing mail key (SEO settings phase 3)', () => {
  it('is storefront’s protected SEO manage permission, a platform (admin) key', () => {
    expect(SEO_INDEXING_ALERT_KEY).toBe(STOREFRONT_SEO_MANAGE.key);
    expect(STOREFRONT_SEO_MANAGE.scope).toBe('platform');
    expect(STOREFRONT_SEO_MANAGE.protected).toBe(true);
  });
});
