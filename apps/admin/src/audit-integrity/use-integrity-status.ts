'use client';

import { useCallback, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useNow, usePoll } from '../security-centre/parts.tsx';
import { INTEGRITY_ENDPOINT, isRunning, type IntegrityStatus } from './types.ts';

const POLL_MS = 30_000;
/** While somebody waits for a check. */
const WAITING_MS = 5_000;
/** An answer older than this says nothing about now, also when a poll neither came back nor failed. */
const STALE_MS = 5 * 60_000;

/** What changes when a check ends: then the list below has news. A check that only began is none. */
const ended = ({ last }: IntegrityStatus) =>
  last === null || last.state === 'running' ? null : last.id;

/**
 * The state of the audit log, read again every 30 s while the tab is visible and every 5 s while a
 * check is awaited. `known` is false when it is not of now: then nothing may be shown as well.
 */
export function useIntegrityStatus(initial: IntegrityStatus, onCheckEnded: () => void) {
  const now = useNow();
  const [status, setStatus] = useState(initial);
  const [readAt, setReadAt] = useState(() => Date.now());
  const [failed, setFailed] = useState(false);
  const listed = useRef(ended(initial));
  const refresh = useCallback(async () => {
    const answer = await callApi<IntegrityStatus>('GET', INTEGRITY_ENDPOINT);
    setFailed(!answer.ok);
    if (!answer.ok) {
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      return;
    }
    setStatus(answer.body);
    setReadAt(Date.now());
    const newest = ended(answer.body);
    if (newest !== null && newest !== listed.current) {
      listed.current = newest;
      onCheckEnded();
    }
  }, [onCheckEnded]);
  const awaited = status.openRequest !== null || isRunning(status.last, now);
  usePoll(() => void refresh(), awaited ? WAITING_MS : POLL_MS);
  return {
    status,
    readAt,
    // The clock of the page ticks once a minute; an answer may be newer than its last tick.
    now: Math.max(now, readAt),
    known: !failed && now - readAt < STALE_MS,
    refresh,
  };
}
