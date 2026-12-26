// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../../messages/en.json';
import { SellerTermsWarning } from './seller-terms-warning.tsx';
import type { Placement } from './page-types.ts';
import { page } from './test-data.ts';

afterEach(cleanup);

const placed = (module: string, config: object = {}, enabled = true): Placement => ({
  id: `${module}-${JSON.stringify(config)}`,
  module,
  enabled,
  config: config as Placement['config'],
});
function mount(key: string, body: readonly Placement[]) {
  const base = page();
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SellerTermsWarning
        page={{ ...base, systemKey: key, draft: { ...base.draft, placements: { body } } }}
        moduleName={(name) => name}
      />
    </NextIntlClientProvider>,
  );
}
const TITLE = "Sellers can't send an application with these terms";

describe('the warning of the Seller terms page', () => {
  it('names a picture and every part the seller panel cannot draw', () => {
    mount('seller-terms', [
      placed('text-block'),
      placed('image-text', { image: { ref: 'x' } }),
      placed('banner'),
    ]);
    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'image-text',
      'banner',
    ]);
  });

  it('is silent for text and questions, a hidden part, and any other page', () => {
    mount('seller-terms', [
      placed('text-block'),
      placed('image-text'),
      placed('faq'),
      placed('banner', {}, false),
    ]);
    mount('terms', [placed('banner')]);
    expect(screen.queryByText(TITLE)).toBeNull();
  });
});
