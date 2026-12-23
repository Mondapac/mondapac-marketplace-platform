import { describe, expect, it } from 'vitest';
import { readSliderFile, sliderFileName, sliderFileText } from './slider-file.ts';
import { DOCUMENT } from '../../../test/sliders-data.ts';

describe('a slider file', () => {
  it('carries the name and the document there and back', () => {
    const text = sliderFileText({ name: 'Home top', document: DOCUMENT });
    expect(readSliderFile(text)).toEqual({ name: 'Home top', document: DOCUMENT });
  });

  it('is refused when it is not a slider file of this version', () => {
    expect(readSliderFile('not json')).toBeNull();
    expect(readSliderFile('[]')).toBeNull();
    expect(readSliderFile(JSON.stringify({ format: 'other', version: 1 }))).toBeNull();
    const file = { format: 'mondapac-slider', name: 'A', document: { slides: [] } };
    expect(readSliderFile(JSON.stringify({ ...file, version: 2 }))).toBeNull();
    expect(readSliderFile(JSON.stringify({ ...file, version: 1, name: 3 }))).toBeNull();
    expect(readSliderFile(JSON.stringify({ ...file, version: 1, document: {} }))).toBeNull();
    expect(readSliderFile(JSON.stringify({ ...file, version: 1 }))).not.toBeNull();
  });

  it('is named with the letters and digits of the slider', () => {
    expect(sliderFileName('Eid 2027 / Home top!')).toBe('eid-2027-home-top.slider.json');
    expect(sliderFileName('اسلایدر عید')).toBe('اسلایدر-عید.slider.json');
    expect(sliderFileName('***')).toBe('slider.slider.json');
  });
});
