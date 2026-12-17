import { takesMarketFromPath } from '../../../platform/http/market-from-path.decorator';
import { logoImagePath, logoObjectKey } from '../application/site-logo/site-logo';
import { PublicSiteLogoImageController } from './public-site-logo.controller';

describe('site logo picture route', () => {
  it('takes the Market from the path, because an image request cannot send a header', () => {
    expect(takesMarketFromPath(PublicSiteLogoImageController)).toBe(true);
  });

  it('names the Market and the picture in every path, with the format at the end', () => {
    const id = '01990000-0000-7000-8000-00000000a001';
    expect(logoImagePath('AU', id, 'h80', 'png')).toBe(`/storefront/site-logo-images/AU/${id}/h80`);
    expect(logoImagePath('NZ', id, 'm32', 'webp')).toBe(
      `/storefront/site-logo-images/NZ/${id}/m32.webp`,
    );
  });

  it('builds object keys the table CHECK accepts', () => {
    const raw = '01990000-0000-7000-8000-00000000a001';
    const id = raw as Parameters<typeof logoObjectKey>[0];
    expect(logoObjectKey(id, 'h40', 'png')).toBe(`site-logos/${raw}/h40`);
    expect(logoObjectKey(id, 'h40', 'avif')).toBe(`site-logos/${raw}/h40-avif`);
  });
});
