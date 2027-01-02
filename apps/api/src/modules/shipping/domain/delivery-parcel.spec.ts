import {
  MAX_PARCEL_GRAMS,
  parcelOfGoods,
  parseDeliveryGoods,
  parseStoredParcel,
  sameParcel,
  type DeliveryGoods,
} from './delivery-parcel';

const DEFAULTS = { weightGrams: 5000, volumeLitres: 20, temperature: 'ambient' } as const;
const ORDER = { itemCount: 3, declaredValueMinor: 2000 };
const goods = (over: Partial<DeliveryGoods> = {}): DeliveryGoods => ({
  quantity: 1,
  weightGrams: 500,
  sizeMm: { length: 200, width: 100, height: 50 },
  temperature: 'ambient',
  dangerousGoods: 'none',
  ...over,
});

describe('parcelOfGoods', () => {
  it('adds up weight and volume, and keeps the heaviest single item', () => {
    expect(
      parcelOfGoods(
        [goods({ quantity: 3 }), goods({ weightGrams: 2500, quantity: 2 })],
        DEFAULTS,
        ORDER,
      ),
    ).toEqual({
      weightGrams: 6500,
      heaviestItemGrams: 2500,
      volumeLitres: 5,
      temperature: 'ambient',
      classes: [],
      ...ORDER,
    });
  });

  it('rounds a small volume up to one litre', () => {
    const small = goods({ sizeMm: { length: 10, width: 10, height: 10 } });
    expect(parcelOfGoods([small], DEFAULTS, ORDER).volumeLitres).toBe(1);
  });

  it.each([
    [[], 5000, 5000, 20],
    [[goods({ weightGrams: null, sizeMm: null })], 5000, 5000, 20],
    // An unknown line never makes the parcel lighter than the usual one, nor hides a heavy one.
    [[goods(), goods({ weightGrams: null })], 5000, 5000, 2],
    [[goods({ weightGrams: 9000 }), goods({ weightGrams: null })], 9000, 9000, 2],
  ])('takes what is not stated from the defaults (%#)', (lines, weight, heaviest, litres) => {
    expect(parcelOfGoods(lines, DEFAULTS, ORDER)).toMatchObject({
      weightGrams: weight,
      heaviestItemGrams: heaviest,
      volumeLitres: litres,
    });
  });

  it('carries the basket at the coldest temperature any of it needs', () => {
    const at = (...all: DeliveryGoods['temperature'][]) =>
      parcelOfGoods(
        all.map((temperature) => goods({ temperature })),
        DEFAULTS,
        ORDER,
      ).temperature;
    expect(at('ambient', 'chilled')).toBe('chilled');
    expect(at('frozen', 'chilled', null)).toBe('frozen');
    expect(at(null)).toBe('ambient');
    const chilledMarket = { ...DEFAULTS, temperature: 'chilled' as const };
    expect(parcelOfGoods([goods({ temperature: null })], chilledMarket, ORDER).temperature).toBe(
      'chilled',
    );
  });

  it('names each dangerous class once, with the class the fleets refuse', () => {
    expect(
      parcelOfGoods(
        [goods({ dangerousGoods: 'flammable' }), goods({ dangerousGoods: 'aerosol' }), goods()],
        DEFAULTS,
        ORDER,
      ).classes,
    ).toEqual(['aerosol', 'flammable', 'hazardous-materials']);
  });

  it('caps a parcel that no fleet carries', () => {
    const heavy = goods({ weightGrams: 900_000, quantity: 10_000 });
    expect(parcelOfGoods([heavy], DEFAULTS, ORDER).weightGrams).toBe(MAX_PARCEL_GRAMS);
  });
});

describe('parseDeliveryGoods', () => {
  it('takes well formed goods and refuses anything else', () => {
    expect(parseDeliveryGoods([goods()])).toEqual([goods()]);
    for (const bad of [
      null,
      [],
      [null],
      [{ ...goods(), quantity: 0 }],
      [{ ...goods(), weightGrams: 0 }],
      [{ ...goods(), weightGrams: 1.5 }],
      [{ ...goods(), temperature: 'hot' }],
      [{ ...goods(), dangerousGoods: 'radioactive' }],
      [{ ...goods(), sizeMm: { length: 1, width: 1 } }],
    ]) {
      expect(parseDeliveryGoods(bad)).toBeNull();
    }
  });
});

describe('a stored parcel', () => {
  const parcel = parcelOfGoods([goods({ dangerousGoods: 'aerosol' })], DEFAULTS, ORDER);

  it('reads back the same, and nothing that is not a parcel', () => {
    const back = parseStoredParcel(JSON.parse(JSON.stringify(parcel)));
    expect(back).toEqual(parcel);
    expect(sameParcel(back, parcel)).toBe(true);
    expect(sameParcel(null, parcel)).toBe(false);
    for (const other of [
      { temperature: 'frozen' as const },
      { itemCount: 4 },
      { declaredValueMinor: 1 },
    ]) {
      expect(sameParcel({ ...parcel, ...other }, parcel)).toBe(false);
    }
    for (const bad of [null, {}, { ...parcel, weightGrams: '5' }, { ...parcel, classes: [1] }]) {
      expect(parseStoredParcel(bad)).toBeNull();
    }
  });
});
