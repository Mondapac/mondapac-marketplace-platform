import { err, ok, Temporal } from '@mondapac/shared-kernel';
import { anonymousActor } from '@mondapac/shared-kernel/contexts';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { StorefrontDependencies } from '../src/modules/storefront/application/storefront-dependencies';
import { LiveShowcasesToCheck } from '../src/modules/storefront/application/use-cases/live-showcases-to-check.use-case';
import { RecordShowcaseHealth } from '../src/modules/storefront/application/use-cases/record-showcase-health.use-case';
import { RedeemStorefrontPagePreview } from '../src/modules/storefront/application/use-cases/redeem-page-preview.use-case';
import { ViewHandPickedProductsSystem } from '../src/modules/storefront/application/use-cases/view-hand-picked-products-system.use-case';
import { ViewHandPickedProducts } from '../src/modules/storefront/application/use-cases/view-hand-picked-products.use-case';
import { ViewLegalPageVersion } from '../src/modules/storefront/application/use-cases/view-legal-page-version.use-case';
import { ViewLivePopup } from '../src/modules/storefront/application/use-cases/view-live-popup.use-case';
import { ViewLiveShowcasesSystem } from '../src/modules/storefront/application/use-cases/view-live-showcases-system.use-case';
import { ViewLiveShowcases } from '../src/modules/storefront/application/use-cases/view-live-showcases.use-case';
import { ViewLiveSlides } from '../src/modules/storefront/application/use-cases/view-live-slides.use-case';
import { ViewServedPlacements } from '../src/modules/storefront/application/use-cases/view-served-placements.use-case';
import { LEGAL_PAGE_VERSIONS, type LegalPageVersionHistory } from '../src/modules/legal';
import { STOREFRONT_FACADE } from '../src/modules/storefront/contracts/storefront.facade';
import { createTestApp } from './support/test-app';

// The storefront facade is built by a factory whose use cases Nest injects by position. PR 2283
// left two extra parameters in it, so every later entry held the use case two places on: the
// showcase health job asked for a page preview, page previews asked for a popup, and the slides
// and popups had none. This checks every facade entry holds the use case of its name.

const EXPECTED = {
  servedPlacements: ViewServedPlacements,
  liveShowcases: ViewLiveShowcases,
  liveShowcasesSystem: ViewLiveShowcasesSystem,
  handPickedProducts: ViewHandPickedProducts,
  handPickedProductsSystem: ViewHandPickedProductsSystem,
  liveShowcasesToCheck: LiveShowcasesToCheck,
  recordShowcaseHealth: RecordShowcaseHealth,
  redeemPagePreview: RedeemStorefrontPagePreview,
  liveSlides: ViewLiveSlides,
  livePopup: ViewLivePopup,
};

describe('storefront facade wiring', () => {
  let app: NestExpressApplication | undefined;
  afterEach(async () => {
    await app?.close();
  });

  it('gives each facade entry the use case its name says', async () => {
    ({ app } = await createTestApp());
    const facade = app.get<{ useCases: Record<string, object | undefined> }>(STOREFRONT_FACADE);
    const held = Object.entries(facade.useCases).map(([name, useCase]) => [
      name,
      useCase?.constructor.name,
    ]);
    expect(Object.fromEntries(held)).toEqual(
      Object.fromEntries(Object.entries(EXPECTED).map(([name, type]) => [name, type.name])),
    );
  });

  // Legal cannot import storefront: without this registration nobody could accept the Seller terms.
  it("puts storefront's legal pages in legal's registry", async () => {
    ({ app } = await createTestApp());
    const { deps } = app.get<{ deps: StorefrontDependencies }>(ViewLegalPageVersion);
    const read = jest.spyOn(deps.unitOfWork, 'run').mockResolvedValue(ok(null));
    const pages = app.get<LegalPageVersionHistory>(LEGAL_PAGE_VERSIONS);
    const market = testMarketContext('AU', 'default');
    const visitor = testCallContext(market, anonymousActor(market));
    expect(await pages.publishedVersion(visitor, 'seller-terms')).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
    // The jobs that ask sellers to accept a new version run as the system.
    const system = testCallContext(market, 'system');
    expect(await pages.publishedVersion(system, 'seller-terms')).toBeNull();
    const at = Temporal.Instant.from('2027-01-10T09:00:00Z');
    expect(await pages.versionReadAt(system, 'terms', at)).toBeNull();
    expect(read).toHaveBeenCalledTimes(3);
    // A refusal is an error for legal, never "no terms are published".
    read.mockResolvedValue(err({ code: 'database.down' }));
    await expect(pages.publishedVersion(system, 'seller-terms')).rejects.toThrow('database.down');
  });
});
