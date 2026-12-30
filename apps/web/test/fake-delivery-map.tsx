import type { MapboxMapProps } from '../src/delivery/mapbox-map.tsx';

// Stands in for the Mapbox component where a test is about the modal around it (jsdom has no WebGL).
// A click asks for a point: 10 px are one step of 0.01 degrees from the map's point.

export const MAP = { token: 'pk.test', style: 'mapbox://styles/mapbox/streets-v12' };

export function MapboxMap({ point, outside, accuracy, pin = 'move', onMove }: MapboxMapProps) {
  return (
    <div
      data-testid="map"
      data-pin={pin}
      data-outside={outside}
      data-accuracy={accuracy}
      onClick={(event) => {
        if (pin === 'move' || pin === 'set')
          onMove({
            lat: point.lat + event.clientY / 1000,
            lng: point.lng + event.clientX / 1000,
          });
      }}
    />
  );
}
