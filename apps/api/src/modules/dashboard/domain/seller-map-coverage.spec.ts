import { bandOf, nearestTo } from './seller-map-coverage';
import type { MapPoint } from './seller-map-geography';

const PARIS: MapPoint = [2.3522, 48.8566];
const LONDON: MapPoint = [-0.1276, 51.5072];
const NEW_YORK: MapPoint = [-74.006, 40.7128];
const KM = { unit: 'km', near: 5, far: 10 } as const;

describe('how far a postcode is from the nearest seller', () => {
  it('measures over the ground, in the unit of the Market', () => {
    expect(nearestTo([LONDON], 'km')(PARIS)).toBeCloseTo(343.6, 0);
    expect(nearestTo([LONDON], 'mi')(PARIS)).toBeCloseTo(213.5, 0);
    expect(nearestTo([PARIS], 'km')(NEW_YORK)).toBeCloseTo(5837, -1);
  });

  it('takes the nearest, 0 for its own point, and across the date line', () => {
    expect(nearestTo([NEW_YORK, LONDON], 'km')(PARIS)).toBe(nearestTo([LONDON], 'km')(PARIS));
    expect(nearestTo([PARIS, LONDON], 'km')(PARIS)).toBe(0);
    expect(nearestTo([[179.9, 0]], 'km')([-179.9, 0])).toBeCloseTo(22.2, 1);
  });

  it('knows no distance without a seller', () => {
    expect(nearestTo([], 'km')(PARIS)).toBeNull();
  });

  it('bands the distance as it is shown, with each limit in the nearer band', () => {
    expect([0, 5, 5.1, 10, 10.1, null].map((distance) => bandOf(distance, KM))).toEqual([
      'near',
      'near',
      'between',
      'between',
      'far',
      'far',
    ]);
  });
});
