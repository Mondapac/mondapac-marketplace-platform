'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../../api/client.ts';
import { commandPath, type PopupCommand, type PopupDetail } from './popup-types.ts';

// How the panel reads a refused popup command (submit, approve, pause, resume, archive,
// duplicate, restore): one
// message id per answer of the API (apps/api storefront `http-answers.ts`). The panel never
// guesses from the text of an error; it reads the code.

export type CommandMessage =
  | 'network'
  | 'denied'
  | 'not-found'
  | 'archived'
  | 'version-limit'
  | 'version-not-found'
  | 'version-unreadable'
  | 'no-draft'
  | 'draft-changed'
  | 'not-submitted'
  | 'own-draft'
  | 'ended'
  | 'not-live'
  | 'not-paused'
  | 'target-invalid'
  | 'area-invalid'
  | 'target-not-served'
  | 'sign-up-not-served'
  | 'sign-up-off'
  | 'offer-invalid'
  | 'offer-ended'
  | 'offer-unverifiable'
  | 'offer-changed'
  | 'offer-held'
  | 'offer-tax-ruling'
  | 'offer-budget-small'
  | 'invalid'
  | 'generic';

const BY_CODE: Readonly<Record<string, CommandMessage>> = {
  'storefront.popup-not-found': 'not-found',
  'storefront.popup-archived': 'archived',
  'storefront.popup-version-limit': 'version-limit',
  'storefront.popup-version-not-found': 'version-not-found',
  'storefront.popup-version-unreadable': 'version-unreadable',
  'storefront.popup-no-draft': 'no-draft',
  'storefront.popup-draft-changed': 'draft-changed',
  'storefront.popup-not-submitted': 'not-submitted',
  'storefront.popup-own-draft': 'own-draft',
  'storefront.popup-ended': 'ended',
  'storefront.popup-not-live': 'not-live',
  'storefront.popup-not-paused': 'not-paused',
  'storefront.popup-target-invalid': 'target-invalid',
  'storefront.popup-target-not-served': 'target-not-served',
  'validation.failed': 'invalid',
};

/** Why the approval refuses the offer; all but the first two are of a sign-up form's discount alone. */
const OFFER_REFUSAL: Readonly<Record<string, CommandMessage>> = {
  ended: 'offer-ended',
  unverifiable: 'offer-unverifiable',
  changed: 'offer-changed',
  'tax-ruling': 'offer-tax-ruling',
  'first-order-off': 'offer-held',
  'promotions-off': 'offer-held',
  'budget-too-small': 'offer-budget-small',
  'not-running': 'offer-held',
};

export function messageOf(failure: ApiFailure): CommandMessage {
  if (failure.code === 'network') return 'network';
  // The approval refuses a page, an area or the offer with one code; the refused field says which.
  const refused =
    failure.code === 'storefront.popup-target-invalid' ? (failure.details?.fields ?? []) : [];
  const offer = refused.find((field) => field.path === 'content.offer');
  if (offer !== undefined) return OFFER_REFUSAL[offer.code] ?? 'offer-invalid';
  // Only areas: a refused page as well keeps the text about pages.
  if (refused.length > 0 && refused.every((field) => field.path.startsWith('targeting.areas['))) {
    return 'area-invalid';
  }
  // A sign-up form, whatever else it is aimed at: nothing about its pages would let it through.
  const layout =
    failure.code === 'storefront.popup-target-not-served'
      ? failure.details?.fields?.find((field) => field.path === 'content.layout')
      : undefined;
  if (layout !== undefined) {
    return layout.code === 'switched-off' ? 'sign-up-off' : 'sign-up-not-served';
  }
  const known = BY_CODE[failure.code];
  if (known !== undefined) return known;
  if (failure.status === 403) return 'denied';
  return 'generic';
}

/**
 * The popup changed while the admin looked at it (someone else sent, approved, paused or
 * archived it): the dialog says so and the page is read again.
 */
const STALE: ReadonlySet<CommandMessage> = new Set([
  'not-found',
  'archived',
  'no-draft',
  'draft-changed',
  'not-submitted',
  'ended',
  'not-live',
  'not-paused',
]);
export const isStale = (message: CommandMessage): boolean => STALE.has(message);

export interface CommandProblem {
  readonly message: CommandMessage;
  /** The popup changed meanwhile: the dialog says so and the page is read again on close. */
  readonly stale: boolean;
}

/** Runs one command of a popup (a POST) at a time, even when a button is pressed twice. */
export function usePopupCommand(csrfToken: string) {
  const router = useRouter();
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<CommandProblem | null>(null);

  const run = useCallback(
    async (
      popupId: string,
      command: PopupCommand,
      body: Record<string, unknown> = {},
    ): Promise<PopupDetail | null> => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setPending(true);
      setProblem(null);
      try {
        const result = await callApi<PopupDetail>(
          'POST',
          commandPath(popupId, command),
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
