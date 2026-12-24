'use client';

import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { API_BRAND_LANGUAGES, type BrandLanguage } from './types.ts';

/**
 * The Market's languages for brand texts: read on the server with the page, and asked for again
 * with `retry` when that failed (null) or when one was turned off meanwhile; it answers them. `eager` asks once by itself.
 */
export function useBrandLanguages(initial: readonly BrandLanguage[] | null, eager = false) {
  const [languages, setLanguages] = useState(initial);
  const [loading, setLoading] = useState(false);
  const retry = useCallback(async () => {
    setLoading(true);
    const answer = await callApi<{ readonly languages: readonly BrandLanguage[] }>(
      'GET',
      API_BRAND_LANGUAGES,
    );
    setLoading(false);
    if (answer.ok) {
      setLanguages(answer.body.languages);
      return answer.body.languages;
    }
    if (answer.failure.status === 401) window.location.assign('/session-ended');
    return null;
  }, []);
  const wanted = eager && initial === null;
  useEffect(() => {
    if (wanted) void retry();
  }, [wanted, retry]);
  return { languages, loading, retry };
}
