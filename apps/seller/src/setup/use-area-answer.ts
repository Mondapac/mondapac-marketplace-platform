'use client';

import { useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';

/** `open`: the Market takes new stores at the postcode; null: not known (yet). */
export type AreaAnswer = 'open' | 'not-yet' | null;

/**
 * Whether we take new stores at a postcode, asked before the save as soon as it is whole. It is
 * only news for the seller: a failed question says nothing, and the save decides.
 */
export function useAreaAnswer(postcode: string | null): AreaAnswer {
  const [known, setKnown] = useState<{ postcode: string; answer: AreaAnswer } | null>(null);
  const answered = known?.postcode ?? null;
  useEffect(() => {
    if (postcode === null || postcode === answered) return;
    let stale = false;
    void callApi<{ readonly answer: string }>(
      'GET',
      `sellers/onboarding-area?postcode=${encodeURIComponent(postcode)}`,
    ).then((result) => {
      if (stale || !result.ok) return;
      const { answer } = result.body;
      setKnown({ postcode, answer: answer === 'open' || answer === 'not-yet' ? answer : null });
    });
    return () => {
      stale = true;
    };
  }, [postcode, answered]);
  return known !== null && known.postcode === postcode ? known.answer : null;
}
