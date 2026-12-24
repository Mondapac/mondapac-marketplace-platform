import sharp from 'sharp';
import type { SlideImageForm } from '../application/ports/slide-image-processor';
import { SharpSlideImageProcessor } from './sharp-slide-image-processor';

// The shapes of the slide image library, on real pictures.

const picture = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#c84' } })
    .png()
    .toBuffer();

describe('SharpSlideImageProcessor', () => {
  const processor = new SharpSlideImageProcessor();
  const sizes = async (form: SlideImageForm, width: number, height: number) => {
    const made = await processor.process(form, await picture(width, height));
    if (!made.ok) return made.error.code;
    return made.value
      .filter(({ format }) => format === 'jpeg')
      .map((r) => `${r.size} ${r.width}x${r.height}`);
  };

  it('keeps a popup picture whole, in its own shape, and never enlarges it', async () => {
    expect(await sizes('popup', 1600, 1200)).toEqual(['popup 1200x900', 'popup-small 600x450']);
    expect(await sizes('popup', 1000, 1000)).toEqual(['popup 1000x1000', 'popup-small 600x600']);
    expect(await sizes('popup', 799, 700)).toBe('file.too-small');
  });

  it('makes the tall pictures of a phone picture from 640 x 800', async () => {
    expect(await sizes('phone', 640, 800)).toEqual(['mobile 640x800', 'mobile-small 400x500']);
    expect(await sizes('phone', 639, 800)).toBe('file.too-small');
  });

  it('cuts the wide pictures out of any picture', async () => {
    expect(await sizes('cover', 800, 600)).toEqual(['desktop 800x300', 'desktop-small 800x300']);
  });
});
