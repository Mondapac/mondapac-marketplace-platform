import type { AreaShape, GeoPoint, Place } from '../storefront/types.ts';

/** "Kedron QLD 4031": the suburb line of a place; "Kedron 4031" when its region is not known. */
export function locality(place: Place): string {
  return [place.suburb, place.region, place.postcode].filter(Boolean).join(' ');
}

/** The whole address on one line: "12 Example Street, Kedron QLD 4031". */
export function addressLine(place: Place): string {
  return place.street ? `${place.street}, ${locality(place)}` : locality(place);
}

/**
 * Whether a point lies inside an area's outline (ray casting over every ring, so a hole counts as
 * outside). A preview for the modal only: the order still checks the address's postcode against
 * the service area on the server.
 */
export function insideArea(point: GeoPoint, shape: AreaShape): boolean {
  let inside = false;
  for (const polygon of shape) {
    for (const ring of polygon) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i]!;
        const b = ring[j]!;
        if (
          a.lat > point.lat !== b.lat > point.lat &&
          point.lng < ((b.lng - a.lng) * (point.lat - a.lat)) / (b.lat - a.lat) + a.lng
        )
          inside = !inside;
      }
    }
  }
  return inside;
}
