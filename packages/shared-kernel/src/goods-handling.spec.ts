import {
  DANGEROUS_GOODS_CLASSES,
  STORAGE_TEMPERATURES,
  isDangerousGoodsClass,
  isStorageTemperature,
} from './goods-handling';

describe('goods handling vocabulary', () => {
  it('lists the three storage temperatures, ambient first', () => {
    expect(STORAGE_TEMPERATURES).toEqual(['ambient', 'chilled', 'frozen']);
  });

  it('lists the dangerous-goods classes with none first and other last', () => {
    expect(DANGEROUS_GOODS_CLASSES[0]).toBe('none');
    expect(DANGEROUS_GOODS_CLASSES.at(-1)).toBe('other');
  });

  it.each(['ambient', 'chilled', 'frozen'])('accepts the temperature %s', (value) => {
    expect(isStorageTemperature(value)).toBe(true);
  });

  it.each(['hot', 'Ambient', '', null, 1, undefined])('refuses %p as a temperature', (value) => {
    expect(isStorageTemperature(value)).toBe(false);
  });

  it.each(['none', 'lithium-batteries', 'aerosol', 'flammable', 'corrosive', 'other'])(
    'accepts the class %s',
    (value) => {
      expect(isDangerousGoodsClass(value)).toBe(true);
    },
  );

  it.each(['alcohol', 'None', '', null, {}, undefined])('refuses %p as a class', (value) => {
    expect(isDangerousGoodsClass(value)).toBe(false);
  });
});
