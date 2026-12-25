'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { CheckResultCode, ReviewCheck } from './types.ts';

interface Progress {
  /** The result that counts now: the one saved on this page, else the one it was opened with. */
  readonly resultOf: (check: ReviewCheck) => CheckResultCode | null;
  readonly saveResult: (code: string, result: CheckResultCode) => void;
  readonly scopeSaved: boolean;
  readonly saveScope: () => void;
}

const ProgressContext = createContext<Progress | null>(null);

/**
 * What the reviewer has saved since the page was opened. The checks, the scope and the decision
 * are separate forms; Approve has to know what the other two saved without reading the page
 * again, because each read of it decrypts the submission and is audited.
 */
export function ReviewProgress({ children }: { readonly children: ReactNode }) {
  const [results, setResults] = useState<ReadonlyMap<string, CheckResultCode>>(new Map());
  const [scopeSaved, setScopeSaved] = useState(false);
  const saveResult = useCallback((code: string, result: CheckResultCode) => {
    setResults((prev) => new Map(prev).set(code, result));
  }, []);
  const saveScope = useCallback(() => setScopeSaved(true), []);
  const value = useMemo<Progress>(
    () => ({
      resultOf: (check) => results.get(check.code) ?? check.result,
      saveResult,
      scopeSaved,
      saveScope,
    }),
    [results, saveResult, scopeSaved, saveScope],
  );
  return <ProgressContext value={value}>{children}</ProgressContext>;
}

export function useReviewProgress(): Progress {
  const value = useContext(ProgressContext);
  if (value === null) throw new Error('useReviewProgress needs ReviewProgress above it');
  return value;
}

/** A required check lets an approval through with one of these, as the API decides it. */
export const isSettled = (result: CheckResultCode | null): boolean =>
  result === 'done' || result === 'not-applicable';
