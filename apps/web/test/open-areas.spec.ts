import { describe, expect, it } from 'vitest';
import { openAreaNames } from '../src/delivery/open-areas.ts';

const area = (code: string, names: Record<string, string>) => ({
  code,
  names,
  boundary: {
    type: 'MultiPolygon',
    coordinates: [
      [
        [
          [152, -28],
          [153, -28],
          [153, -27],
          [152, -28],
        ],
      ],
    ],
  },
});
const body = (...areas: unknown[]) => ({ areas, attribution: 'Test' });

describe('names of the open delivery areas', () => {
  it("joins every open area, in the reader's language", () => {
    const north = area('north', { en: 'North', fa: 'شمال' });
    const coast = area('coast', { en: 'Coast' });
    expect(openAreaNames(body(north), 'en')).toBe('North');
    expect(openAreaNames(body(north, coast), 'en')).toBe('North and Coast');
    expect(openAreaNames(body(north), 'fa')).toBe('شمال');
  });

  it('names nothing when there is no open area or no readable answer', () => {
    for (const answer of [undefined, null, {}, body(), { areas: 'x' }]) {
      expect(openAreaNames(answer, 'en')).toBeNull();
    }
  });
});
