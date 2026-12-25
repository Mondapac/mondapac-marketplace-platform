'use client';

import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { slugFormatOk } from './slug.ts';
import type { SlugCheck } from './types.ts';

const IDLE_MS = 600;

export type SlugCheckState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'done'; readonly slug: string; readonly code: string }
  | { readonly kind: 'failed'; readonly throttled: boolean };

/**
 * Whether a store address is free, asked after typing stops or when the field is left: at most one
 * request at a time, never for an address with a bad format, nor for the saved one or one that
 * `skip` already explains.
 */
export function useSlugCheck({
  value,
  savedSlug,
  skip,
  csrfToken,
}: {
  readonly value: string;
  readonly savedSlug: string | null;
  readonly skip: (slug: string) => boolean;
  readonly csrfToken: string;
}) {
  const [check, setCheck] = useState<SlugCheckState>({ kind: 'idle' });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(false);
  /** Rises with every save: the answer of a check that began before it is not shown any more. */
  const saves = useRef(0);
  const latest = useRef(value);
  latest.current = value;

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);

  async function now(slug: string) {
    clear();
    if (!slugFormatOk(slug) || slug === savedSlug || skip(slug)) {
      setCheck({ kind: 'idle' });
      return;
    }
    if (inFlight.current) return;
    inFlight.current = true;
    const round = saves.current;
    setCheck({ kind: 'checking' });
    const result = await callApi<SlugCheck>(
      'POST',
      'sellers/my-file/slug-check',
      { slug },
      csrfToken,
    );
    inFlight.current = false;
    if (saves.current !== round && latest.current === slug) return;
    if (latest.current !== slug) {
      // The seller kept typing while the request ran: check the newer value.
      void now(latest.current);
      return;
    }
    setCheck(
      result.ok
        ? { kind: 'done', slug, code: result.body.code }
        : { kind: 'failed', throttled: result.failure.code === 'request.throttled' },
    );
  }

  /** The value changed: ask once typing stops. */
  function soon(slug: string) {
    clear();
    setCheck({ kind: 'idle' });
    timer.current = setTimeout(() => void now(slug), IDLE_MS);
  }

  /** A save is on its way, which checks the address itself. */
  function stop() {
    clear();
    saves.current += 1;
    setCheck({ kind: 'idle' });
  }

  return { check, now: (slug: string) => void now(slug), soon, stop };
}
