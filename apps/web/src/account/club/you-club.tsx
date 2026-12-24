'use client';

import { useState } from 'react';
import { useAccount } from '../account-state.tsx';
import { useClub } from './club-api.ts';
import { ClubBenefits, ClubCard, ClubMore, ClubUnknown } from './club-card.tsx';

/** Whether an order of the account ever arrived. */
export function useOrdered(): boolean {
  const { orders } = useAccount();
  return orders.some(({ parts }) => parts.some(({ status }) => status === 'delivered'));
}

/**
 * The club card of the account home, above the orders. Nothing at all while the club is off, still
 * loading, or when not even that could be read.
 */
export function YouClub() {
  const { state, retry, retrying } = useClub();
  const [asked, setAsked] = useState(false);
  const ordered = useOrdered();
  if (state.kind === 'unknown') {
    const again = () => {
      setAsked(true);
      retry();
    };
    return <ClubUnknown retry={again} retrying={retrying} />;
  }
  if (state.kind !== 'ok') return null;
  const { club } = state;
  return (
    <ClubCard club={club} ordered={ordered} focus={asked}>
      {club.benefits === null || club.benefits.length === 0 ? null : (
        <ClubBenefits benefits={club.benefits} />
      )}
      <ClubMore />
    </ClubCard>
  );
}
