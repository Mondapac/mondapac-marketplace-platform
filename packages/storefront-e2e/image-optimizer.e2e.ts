import { expect, test } from '@playwright/test';

// Product image studio, phase 0: in the built site the framework's image optimizer is closed.
// The unit test calls the proxy directly; this one asks the real production server, so a change
// of matcher, config or Next.js version that opens /_next/image again fails here.

const paths = [
  '/_next/image?url=%2Ffavicon.ico&w=64&q=75',
  '/_next/Image?url=%2Ffavicon.ico&w=64&q=75',
  '/_next//image?url=%2Ffavicon.ico&w=64&q=75',
  '/_next/image/?url=%2Ffavicon.ico&w=64&q=75',
  '/%5Fnext/image?url=%2Ffavicon.ico&w=64&q=75',
];

for (const path of paths) {
  test(`the image optimizer answers 404 for ${path}`, async ({ request }) => {
    const response = await request.get(path);
    expect(response.status()).toBe(404);
    expect(response.headers()['content-type'] ?? '').not.toMatch(/^image\//u);
  });
}
