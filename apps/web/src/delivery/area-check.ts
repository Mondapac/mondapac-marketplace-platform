'use client';

import { useEffect, useState } from 'react';
import { deliveryAreaFor, deliveryAreasFor } from '../checkout/actions.ts';
import type { AreaCheckSource, DeliveryAreaAnswer, ServiceArea } from '../storefront/types.ts';

// Whether the Market delivers to a postcode, and the region (state) the postcode is in, for the
// checkout's address form and the account's address book. With the API on both come from the
// platform (`GET shipping/delivery-area`); an answer that did not come is `failed`, never "no".

/** Whether a postcode is in the sample service area (the API answers once API_BASE_URL is set). */
export function inServiceArea(area: ServiceArea, postcode: string): boolean {
  return (
    /^\d+$/.test(postcode) &&
    area.postcodes.some(
      (r) => postcode.length === r.from.length && postcode >= r.from && postcode <= r.to,
    )
  );
}

/** Where a postcode stands: `checking` while the API has not answered. */
export type AreaState = 'in' | 'out' | 'checking' | 'failed';

export interface AreaCheck {
  readonly state: AreaState;
  /** The region code of the postcode ("QLD"); null when nobody could say. */
  readonly region: string | null;
}

/** Shortest postcode worth asking about (an AU postcode has four digits). */
export const AREA_CHECK_MIN = 4;

const FAILED: AreaCheck = { state: 'failed', region: null };

function sampleCheck(area: ServiceArea, postcode: string): AreaCheck {
  return { state: inServiceArea(area, postcode) ? 'in' : 'out', region: area.regionCode };
}

function checkOf(answer: DeliveryAreaAnswer | undefined): AreaCheck {
  return answer?.kind === 'in' || answer?.kind === 'out'
    ? { state: answer.kind, region: answer.region }
    : FAILED;
}

/** One answer for a complete postcode, for a form sent before {@link useAreaCheck} answered. */
export async function askArea(source: AreaCheckSource, postcode: string): Promise<AreaCheck> {
  if (source.areaCheck === 'sample') return sampleCheck(source.serviceArea, postcode);
  try {
    return checkOf(await deliveryAreaFor(postcode));
  } catch {
    return FAILED;
  }
}

/**
 * The delivery area answer for a postcode as it is typed: the sample list in the browser, or the
 * API's answer (one read per postcode, the last one wins).
 */
export function useAreaCheck(source: AreaCheckSource, postcode: string): AreaCheck {
  const { areaCheck, serviceArea } = source;
  const api = areaCheck === 'api';
  const value = postcode.trim();
  const [answer, setAnswer] = useState<{ readonly postcode: string; readonly check: AreaCheck }>();
  useEffect(() => {
    if (!api || value.length < AREA_CHECK_MIN) return;
    let current = true;
    void askArea({ areaCheck, serviceArea }, value).then((check) => {
      if (current) setAnswer({ postcode: value, check });
    });
    return () => {
      current = false;
    };
  }, [api, areaCheck, serviceArea, value]);
  if (!api) return sampleCheck(serviceArea, value);
  if (value.length < AREA_CHECK_MIN) return { state: 'out', region: null };
  return answer?.postcode === value ? answer.check : { state: 'checking', region: null };
}

/** The answers for the postcodes of an address book, asked together; `checking` until then. */
export function useAreaStates(
  source: AreaCheckSource,
  postcodes: readonly string[],
): (postcode: string) => AreaState {
  const { areaCheck, serviceArea } = source;
  const asked = [...new Set(postcodes)].sort().join('\n');
  const [answers, setAnswers] = useState<Readonly<Record<string, AreaState>>>({});
  useEffect(() => {
    if (areaCheck === 'sample' || asked === '') return;
    let current = true;
    const list = asked.split('\n');
    void deliveryAreasFor(list)
      .catch(() => [])
      .then((read) => {
        if (!current) return;
        setAnswers(Object.fromEntries(list.map((p, i) => [p, checkOf(read[i]).state])));
      });
    return () => {
      current = false;
    };
  }, [areaCheck, asked]);
  return (postcode) =>
    areaCheck === 'sample'
      ? sampleCheck(serviceArea, postcode).state
      : (answers[postcode] ?? 'checking');
}
