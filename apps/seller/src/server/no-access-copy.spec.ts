import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json' with { type: 'json' };

const read = (path: string) =>
  readFileSync(new URL(`../../app/(shell)/${path}`, import.meta.url), 'utf8');

describe('no-access copy of the seller pages', () => {
  const pages: ReadonlyArray<readonly [string, string, string]> = [
    ['earnings', 'earnings/page.tsx', 'earnings'],
    ['orders', 'orders/page.tsx', 'orders'],
    ['orders', 'orders/[sellerOrderId]/page.tsx', 'orders'],
    ['orders', 'orders/[sellerOrderId]/packing-slip/page.tsx', 'orders'],
    ['orders', 'orders/packing-slips/page.tsx', 'orders'],
    ['customers', 'customers/page.tsx', 'customers'],
    ['customers', 'customers/[code]/page.tsx', 'customers'],
  ];

  it.each(pages)('%s names its own permission (%s)', (area, file) => {
    const source = read(file);
    expect(source).toContain(`${area}.no-access.body`);
    expect(source).not.toContain('catalog.no-access');
    const block = (messages as unknown as Record<string, { 'no-access'?: { body: string } }>)[
      area
    ]?.['no-access'];
    expect(block?.body).toContain(`view ${area}`);
    expect(block?.body).not.toMatch(/products|offers/i);
  });
});
