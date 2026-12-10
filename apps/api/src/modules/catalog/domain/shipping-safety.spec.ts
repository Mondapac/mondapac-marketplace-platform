import { DANGEROUS_GOODS_CLASSES, STORAGE_TEMPERATURES } from '@mondapac/shared-kernel';
import {
  DANGEROUS_GOODS_NAMES,
  STORAGE_TEMPERATURE_NAMES,
  dangerousGoodsOfCell,
  storageTemperatureOfCell,
} from './shipping-safety';

describe('shipping and safety cells (core group phase 1)', () => {
  it('names every code of the kernel lists', () => {
    expect(Object.keys(STORAGE_TEMPERATURE_NAMES)).toEqual([...STORAGE_TEMPERATURES]);
    expect(Object.keys(DANGEROUS_GOODS_NAMES)).toEqual([...DANGEROUS_GOODS_CLASSES]);
  });

  it.each([
    ['ambient', 'ambient'],
    ['Chilled', 'chilled'],
    ['  FROZEN ', 'frozen'],
  ])('reads the temperature %p as %s', (cell, code) => {
    expect(storageTemperatureOfCell(cell)).toBe(code);
  });

  it.each(['hot', 'pantry', 'room temperature', ''])('names no temperature in %p', (cell) => {
    expect(storageTemperatureOfCell(cell)).toBeNull();
  });

  it.each([
    ['none', 'none'],
    ['Lithium batteries', 'lithium-batteries'],
    ['lithium_batteries', 'lithium-batteries'],
    ['AEROSOL', 'aerosol'],
    ['Other', 'other'],
  ])('reads the class %p as %s', (cell, code) => {
    expect(dangerousGoodsOfCell(cell)).toBe(code);
  });

  it.each(['alcohol', 'batteries', ''])('names no class in %p', (cell) => {
    expect(dangerousGoodsOfCell(cell)).toBeNull();
  });
});
