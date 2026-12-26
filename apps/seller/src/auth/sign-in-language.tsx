'use client';

import { LanguageSelect, rememberLanguage } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

/** The choice of language on the pages before sign-in: kept in this browser only. */
export function SignInLanguage({
  label,
  now,
  languages,
  value,
}: {
  readonly label: string;
  /** Which language the page is in now, said after a change. */
  readonly now: string;
  readonly languages: readonly string[];
  readonly value: string;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState(value);
  const [changed, setChanged] = useState(false);
  // The page may come back in another language than the one chosen (it is not offered any more).
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setChosen(value);
  }
  const [refreshing, startRefresh] = useTransition();
  return (
    <LanguageSelect
      hideLabel
      label={label}
      languages={languages}
      value={chosen}
      busy={refreshing}
      status={changed ? now : undefined}
      onChoose={(next) => {
        setChosen(next);
        setChanged(true);
        rememberLanguage(next);
        // What is typed in the form stays: only the words around it change.
        startRefresh(() => router.refresh());
      }}
    />
  );
}
