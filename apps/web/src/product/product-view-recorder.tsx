'use client';

import { useEffect, useRef } from 'react';
import { currentCsrfToken } from '../account/customer-api.ts';
import type { Consent } from '../consent/consent.ts';
import { ENGAGEMENT_EVENTS_PATH, productViewRequest } from '../storefront/engagement.ts';
import { privacyControlOn } from '../storefront/showcase-stats.ts';

/**
 * Reports that the buyer viewed this product (personal showcases: recently viewed, for you), once
 * per product shown. Rendered only after the buyer accepted Personalization; draws nothing. A
 * failure is ignored: the page never waits for it.
 */
export function ProductViewRecorder({
  productId,
  consent,
}: {
  readonly productId: string;
  readonly consent: Consent;
}) {
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (sent.current === productId) return;
    sent.current = productId;
    const privacyControl = privacyControlOn(window.navigator as { globalPrivacyControl?: unknown });
    if (productViewRequest(productId, consent, { csrfToken: null, privacyControl }) === null)
      return;
    void (async () => {
      try {
        const csrfToken = await currentCsrfToken();
        const init = productViewRequest(productId, consent, { csrfToken, privacyControl });
        if (init !== null) await fetch(ENGAGEMENT_EVENTS_PATH, init);
      } catch {
        // Recording a view is never worth an error on the page.
      }
    })();
  }, [productId, consent]);
  return null;
}
