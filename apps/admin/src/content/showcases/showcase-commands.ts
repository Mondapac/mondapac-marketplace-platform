'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../../api/client.ts';
import { commandPath, type ShowcaseCommand, type ShowcaseDetail } from './showcase-types.ts';

// How the panel reads a refused showcase command (publish, pause, resume, archive, duplicate): one
// message id per answer of the API (apps/api storefront `http-answers.ts`). The panel never
// guesses from the text of an error; it reads the code.

export type CommandMessage =
  | 'network'
  | 'denied'
  | 'not-found'
  | 'archived'
  | 'version-limit'
  | 'no-draft'
  | 'draft-changed'
  | 'checks-failed'
  | 'ended'
  | 'not-live'
  | 'not-paused'
  | 'in-use'
  | 'invalid'
  | 'generic';

const BY_CODE: Readonly<Record<string, CommandMessage>> = {
  'storefront.showcase-not-found': 'not-found',
  'storefront.showcase-archived': 'archived',
  'storefront.showcase-version-limit': 'version-limit',
  'storefront.showcase-no-draft': 'no-draft',
  'storefront.showcase-draft-changed': 'draft-changed',
  'storefront.showcase-checks-failed': 'checks-failed',
  'storefront.showcase-ended': 'ended',
  'storefront.showcase-not-live': 'not-live',
  'storefront.showcase-not-paused': 'not-paused',
  'storefront.showcase-in-use': 'in-use',
  'validation.failed': 'invalid',
};

export function messageOf(failure: ApiFailure): CommandMessage {
  if (failure.code === 'network') return 'network';
  const known = BY_CODE[failure.code];
  if (known !== undefined) return known;
  if (failure.status === 403) return 'denied';
  return 'generic';
}

/**
 * The showcase changed while the admin looked at it (someone else published, paused or archived
 * it): the dialog says so and the list is read again.
 */
const STALE: ReadonlySet<CommandMessage> = new Set([
  'not-found',
  'archived',
  'no-draft',
  'draft-changed',
  'ended',
  'not-live',
  'not-paused',
]);
export const isStale = (message: CommandMessage): boolean => STALE.has(message);

export interface CommandProblem {
  readonly message: CommandMessage;
  /** The showcase changed meanwhile: the dialog says so and the list is read again on close. */
  readonly stale: boolean;
}

/** Runs one command of a showcase (a POST) at a time, even when a button is pressed twice. */
export function useShowcaseCommand(csrfToken: string) {
  const router = useRouter();
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<CommandProblem | null>(null);

  const run = useCallback(
    async (
      showcaseId: string,
      command: ShowcaseCommand,
      body: Record<string, unknown> = {},
    ): Promise<ShowcaseDetail | null> => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setPending(true);
      setProblem(null);
      try {
        const result = await callApi<ShowcaseDetail>(
          'POST',
          commandPath(showcaseId, command),
          body,
          csrfToken,
        );
        if (result.ok) return result.body;
        if (result.failure.status === 401) {
          router.replace('/session-ended');
          return null;
        }
        const message = messageOf(result.failure);
        setProblem({ message, stale: isStale(message) });
        return null;
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    },
    [csrfToken, router],
  );

  const reset = useCallback(() => setProblem(null), []);
  return { pending, problem, run, reset };
}
