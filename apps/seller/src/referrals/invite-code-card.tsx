'use client';

import { Card, FieldStatus, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import {
  forgetInvite,
  inviteCodeOf,
  openInvite,
  recallInviteFor,
  type InviteOffer,
} from './invite-code.ts';
import { InvitedTerms } from './invite-offer.tsx';
import { OWN_REFERRAL_PATH, type OwnMembership, type ReferralTerms } from './types.ts';

/** The program as the server read it: the terms the shop joined under, null while it is in none. */
export interface InviteProgram {
  readonly joined: ReferralTerms | null;
}

type Problem = 'format' | 'not-found' | 'not-eligible' | 'unavailable';
type Answer =
  | { readonly code: string; readonly offer: InviteOffer }
  | { readonly code: string; readonly problem: Problem };

const NOTHING_REFUSED: Readonly<Record<string, string>> = {};

/**
 * The invite code of step 1 (seller sign-up journey PR 4.3). A whole code is looked up as soon as it
 * is there, because the shop joins under the terms it was shown: `join` sends the version on show,
 * and when none is, or it changed, it shows the terms and answers false, so the seller reads them
 * first. The field is optional: emptying it lets the step go on, and so does another press while codes
 * cannot be checked. A link's code then stays in this tab.
 */
export function useInviteCode(
  program: InviteProgram | null,
  csrfToken: string,
  signInEmail: string,
) {
  const [joined, setJoined] = useState<ReferralTerms | null>(program?.joined ?? null);
  const [code, setCode] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [checking, setChecking] = useState(false);
  const [joining, setJoining] = useState(false);
  const [readFirst, setReadFirst] = useState(false);
  // Typed here, not brought by a link, which this tab still has after the page is left.
  const [typed, setTyped] = useState(false);
  const [refused, setRefused] = useState<Problem | null>(null);
  // Counted, so that every refused save moves the focus to the field again.
  const [refusals, setRefusals] = useState(0);
  const wanted = useRef<string | null>(null);
  const open = program !== null && joined === null;
  const problem = refused ?? (answer !== null && 'problem' in answer ? answer.problem : null);

  async function check(wantedCode: string): Promise<Answer | null> {
    wanted.current = wantedCode;
    setChecking(true);
    const opened = await openInvite(wantedCode);
    // Another code was typed meanwhile: its own answer counts.
    if (wanted.current !== wantedCode) return null;
    setChecking(false);
    const found: Answer =
      opened.kind === 'offer'
        ? { code: wantedCode, offer: opened.offer }
        : { code: wantedCode, problem: opened.kind };
    setAnswer(found);
    return found;
  }

  useEffect(() => {
    const brought = open ? recallInviteFor(signInEmail) : null;
    if (brought === null) return;
    setCode(brought);
    void check(brought);
    // Once, on arrival.
  }, []);

  function change(text: string) {
    const whole = inviteCodeOf(text);
    // A pasted link leaves its code in the field.
    setCode(whole !== null && text.includes('#') ? whole : text);
    setTyped(true);
    setRefused(null);
    setReadFirst(false);
    if (whole !== null && whole === wanted.current) return;
    wanted.current = null;
    setAnswer(null);
    setChecking(false);
    if (whole !== null) void check(whole);
  }

  function refuse(problem: Problem): false {
    setRefused(problem);
    setRefusals((count) => count + 1);
    return false;
  }

  /** The first press says that codes cannot be checked now; the next one tries again and goes on either way. */
  const outage = (): boolean => problem === 'unavailable' || refuse('unavailable');

  /** Whether the step can go on: the shop joined, or there is no code. */
  async function join(): Promise<boolean> {
    if (!open) return true;
    if (code.trim() === '') {
      forgetInvite();
      return true;
    }
    const whole = inviteCodeOf(code);
    if (whole === null) return refuse('format');
    setJoining(true);
    try {
      return await joinWith(whole);
    } finally {
      setJoining(false);
    }
  }

  async function joinWith(whole: string): Promise<boolean> {
    if (answer?.code !== whole || !('offer' in answer)) return showFirst(whole);
    const result = await callApi<OwnMembership>(
      'POST',
      OWN_REFERRAL_PATH,
      { code: whole, termsVersion: answer.offer.terms.version },
      csrfToken,
    );
    if (result.ok) {
      forgetInvite();
      setJoined(result.body.terms);
      return true;
    }
    const { failure } = result;
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return false;
    }
    switch (failure.code) {
      case 'marketing.changed':
        return showFirst(whole);
      case 'marketing.referral-code-not-found':
        return refuse('not-found');
      case 'marketing.referral-not-eligible':
        return refuse('not-eligible');
      default:
        return (await joinedUnseen()) || outage();
    }
  }

  /** The answer to the join was lost on the way, but it was saved. */
  async function joinedUnseen(): Promise<boolean> {
    const own = await callApi<{ referral: OwnMembership | null }>('GET', OWN_REFERRAL_PATH);
    if (!own.ok || own.body.referral === null) return false;
    forgetInvite();
    setJoined(own.body.referral.terms);
    return true;
  }

  async function showFirst(whole: string): Promise<boolean> {
    const found = await check(whole);
    if (found !== null && 'problem' in found) {
      return found.problem === 'unavailable' ? outage() : refuse(found.problem);
    }
    setRefused(null);
    setReadFirst(found !== null);
    return false;
  }

  const focusKeys = useMemo(
    (): Readonly<Record<string, string>> =>
      refusals === 0 ? NOTHING_REFUSED : { inviteCode: String(refusals) },
    [refusals],
  );
  return {
    shown: program !== null,
    joined,
    code,
    offer:
      (refused === null || refused === 'unavailable') && answer !== null && 'offer' in answer
        ? answer.offer
        : null,
    problem,
    checking,
    joining,
    readFirst,
    unsaved: open && typed && code.trim() !== '',
    /** Changes with every refused save. */
    focusKeys,
    change,
    join,
  };
}

/** "Who told you about us?": the code of the shop that invited this one, or what it already joined. */
export function InviteCodeCard({
  invite,
  pending,
}: {
  readonly invite: ReturnType<typeof useInviteCode>;
  /** The step is being saved: the code on show is the one it sends. */
  readonly pending: boolean;
}) {
  const t = useTranslations('referrals.join');
  if (!invite.shown) return null;
  if (invite.joined !== null) {
    return (
      <Card title={t('title')}>
        <p className="text-sm text-fg-secondary">{t('joined')}</p>
        <InvitedTerms terms={invite.joined} />
      </Card>
    );
  }
  const { offer, problem, checking, readFirst } = invite;
  return (
    <Card title={t('title')}>
      <TextField
        name="inviteCode"
        label={t('code')}
        optionalLabel={t('optional')}
        help={t('help')}
        error={problem === null ? undefined : t(`error.${problem}`)}
        status={
          checking ? (
            <FieldStatus tone="checking">{t('checking')}</FieldStatus>
          ) : offer !== null ? (
            <FieldStatus tone={readFirst ? 'attention' : 'success'}>
              {t('invited-by', { store: offer.store.name })}{' '}
              {t(readFirst ? 'read-first' : 'on-save')}
            </FieldStatus>
          ) : undefined
        }
        announceError
        readOnly={pending}
        value={invite.code}
        onChange={(event) => invite.change(event.target.value)}
        autoComplete="off"
        dir="ltr"
      />
      {offer === null ? null : <InvitedTerms terms={offer.terms} />}
    </Card>
  );
}
