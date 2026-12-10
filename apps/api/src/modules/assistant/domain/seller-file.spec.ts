import { inspectSellerFile, SELLER_FILE_MAX_BYTES } from './seller-file';

const png = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
};
const jpeg = (width: number, height: number): Uint8Array => {
  // SOI, APP0 (length 4), SOF0 (length 11, precision 8, height, width).
  const bytes = new Uint8Array(2 + 6 + 13);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xc0, 0x00, 0x0b, 8]);
  new DataView(bytes.buffer).setUint16(13, height);
  new DataView(bytes.buffer).setUint16(15, width);
  return bytes;
};
const webp = (kind: 'VP8X', width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(30);
  bytes.set(Buffer.from(`RIFF\0\0\0\0WEBP${kind}`, 'latin1'));
  const w = width - 1;
  const h = height - 1;
  bytes.set([w & 255, (w >> 8) & 255, (w >> 16) & 255], 24);
  bytes.set([h & 255, (h >> 8) & 255, (h >> 16) & 255], 27);
  return bytes;
};
const pdf = (body: string): Uint8Array => Buffer.from(`%PDF-1.4\n${body}\n%%EOF`, 'latin1');
const page = '1 0 obj << /Type /Page /Parent 2 0 R >> endobj\n';

describe('inspectSellerFile (seller assistant phase 4)', () => {
  it('finds the type from the bytes, never from a name', () => {
    expect(inspectSellerFile(png(800, 600))).toEqual({
      ok: true,
      value: { mediaType: 'image/png', pages: 1 },
    });
    expect(inspectSellerFile(jpeg(800, 600))).toEqual({
      ok: true,
      value: { mediaType: 'image/jpeg', pages: 1 },
    });
    expect(inspectSellerFile(webp('VP8X', 800, 600))).toEqual({
      ok: true,
      value: { mediaType: 'image/webp', pages: 1 },
    });
  });

  it.each([
    ['an empty file', new Uint8Array(0), 'file.unreadable'],
    ['a text file', Buffer.from('Barcode,Price\n1,2'), 'file.unsupported-type'],
    ['an SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'file.unsupported-type'],
    ['a GIF', Buffer.from('GIF89a......'), 'file.unsupported-type'],
    [
      'a zip (an XLSX goes the other route)',
      Buffer.from([0x50, 0x4b, 3, 4, 0, 0]),
      'file.unsupported-type',
    ],
    [
      'a PNG cut short',
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      'file.unreadable',
    ],
    ['a picture with no size', png(0, 10), 'file.unreadable'],
    ['a picture too wide', png(8_001, 100), 'file.image-too-large'],
    ['a picture too tall', jpeg(100, 9_000), 'file.image-too-large'],
  ])('refuses %s', (_name, bytes, code) => {
    expect(inspectSellerFile(bytes)).toEqual({ ok: false, error: code });
  });

  it('refuses a file over 5 MiB', () => {
    const big = new Uint8Array(SELLER_FILE_MAX_BYTES + 1);
    big.set(png(10, 10));
    expect(inspectSellerFile(big)).toEqual({ ok: false, error: 'file.too-large' });
  });

  it('counts the pages of a PDF and refuses more than 10 or none', () => {
    expect(inspectSellerFile(pdf(page.repeat(3)))).toEqual({
      ok: true,
      value: { mediaType: 'application/pdf', pages: 3 },
    });
    expect(inspectSellerFile(pdf('2 0 obj << /Type /Pages /Count 4 >> endobj'))).toEqual({
      ok: true,
      value: { mediaType: 'application/pdf', pages: 4 },
    });
    expect(inspectSellerFile(pdf(page.repeat(11)))).toEqual({
      ok: false,
      error: 'file.too-many-pages',
    });
    // A page tree that says 500 pages hides them in object streams: refused all the same.
    expect(inspectSellerFile(pdf('<< /Type /Pages /Count 500 >>'))).toEqual({
      ok: false,
      error: 'file.too-many-pages',
    });
    expect(inspectSellerFile(pdf('nothing here'))).toEqual({ ok: false, error: 'file.unreadable' });
  });

  it.each([
    ['a password', '/Encrypt 9 0 R', 'file.password-protected'],
    ['a script', '/S /JavaScript /JS (app.alert(1))', 'file.active-content'],
    ['a launch action', '/S /Launch /F (cmd.exe)', 'file.active-content'],
    ['an embedded file', '/Type /EmbeddedFile', 'file.active-content'],
  ])('refuses a PDF with %s', (_name, extra, code) => {
    expect(inspectSellerFile(pdf(`${page}${extra}`))).toEqual({ ok: false, error: code });
  });

  it.each([
    ['packed objects', '/Type /ObjStm /N 3'],
    ['a cross-reference stream', '/Type /XRef /W [1 2 1]'],
    ['an escaped name', '/S /J#61vaScript'],
  ])('refuses a PDF whose pages cannot be counted from the bytes: %s', (_name, extra) => {
    expect(inspectSellerFile(pdf(`${page}${extra}`))).toEqual({
      ok: false,
      error: 'file.unreadable',
    });
  });

  it('takes a PDF with a link or an open action, which an ordinary invoice has', () => {
    expect(
      inspectSellerFile(pdf(`${page}/OpenAction 5 0 R /S /URI /URI (https://example.com)`)),
    ).toEqual({
      ok: true,
      value: { mediaType: 'application/pdf', pages: 1 },
    });
  });
});
