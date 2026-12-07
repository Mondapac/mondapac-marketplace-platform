// @vitest-environment node
import { NextIntlClientProvider } from 'next-intl';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import messages from '../messages/en.json';
import { ShareMenu } from '../src/seller/share-menu.tsx';

// The menu is drawn in a portal on <body>; on the server there is no document, so the first render must leave it out.
describe('share menu on the server', () => {
  it('renders the Share button without touching document', () => {
    expect(typeof document).toBe('undefined');
    const html = renderToString(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <ShareMenu name="Kedron" path="/s/kedron" />
      </NextIntlClientProvider>,
    );
    expect(html).toContain('shop-share-btn');
    expect(html).not.toContain('shop-share-menu');
  });
});
