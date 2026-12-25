'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useStore } from '../../shell/store-context.tsx';
import type { ApiResult } from '../customer-api.ts';

/**
 * Whether an answer says that the session ended while the page was open. The store then forgets its
 * buyer, so the page asks for the log-in: trying again would fail again. An answer that comes after
 * the page has gone signs nobody out, because somebody may have logged in since.
 */
export function useSignedOut(): (result: ApiResult<unknown>) => boolean {
  const { setCustomer } = useStore();
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);
  return useCallback(
    (result) => {
      if (result.kind !== 'signed-out') return false;
      if (isOpen.current) setCustomer(null);
      return true;
    },
    [setCustomer],
  );
}
